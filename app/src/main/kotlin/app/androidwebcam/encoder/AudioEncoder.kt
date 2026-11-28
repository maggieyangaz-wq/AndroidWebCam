package app.androidwebcam.encoder

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaRecorder
import android.os.Process
import app.androidwebcam.core.Logger
import app.androidwebcam.core.stream.AudioConfig
import app.androidwebcam.core.stream.AudioFrame
import app.androidwebcam.core.stream.StreamHub
import java.io.IOException
import kotlin.math.abs

/**
 * Microphone -> AAC-LC (mono) for the live viewers, published to the [StreamHub] with timestamps on
 * the camera's clock ([MediaClock]). Runs only while someone watches the live video; nothing is
 * stored. Sound never goes to single pictures, AI agents or the cloud relay.
 */
class AudioEncoder(
    private val hub: StreamHub,
    private val generation: Int,
    private val clock: MediaClock,
    private val logger: Logger,
    private val onFailure: (AudioEncoder) -> Unit,
) {
    @Volatile private var running = false
    private var record: AudioRecord? = null
    private var codec: MediaCodec? = null
    private var thread: Thread? = null
    private var configPublished = false

    /** Sample rate in use (after [start]). */
    var sampleRate = 0
        private set

    /** Starts capturing; the caller has checked the RECORD_AUDIO permission. */
    @SuppressLint("MissingPermission")
    @Throws(IOException::class)
    fun start() {
        val (rec, rate) = openRecord() ?: throw IOException("microphone unavailable")
        val c = try {
            openCodec(rate)
        } catch (e: Exception) {
            rec.release()
            throw IOException("AAC encoder unavailable", e)
        }
        try {
            rec.startRecording()
            if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw IOException("microphone did not start")
        } catch (e: Exception) {
            rec.release()
            try { c.stop() } catch (_: Exception) {}
            c.release()
            throw e as? IOException ?: IOException("microphone did not start", e)
        }
        record = rec
        codec = c
        sampleRate = rate
        running = true
        thread = Thread({ loop(rec, c, rate) }, "awc-audio").apply {
            isDaemon = true
            start()
        }
        logger.i("sound: AAC-LC mono $rate Hz ${BITRATE / 1000} kbps")
    }

    fun stop() {
        running = false
        try { record?.stop() } catch (_: Exception) {} // ends a blocking read
        thread?.join(2000)
        thread = null
        try { codec?.stop() } catch (_: Exception) {}
        try { codec?.release() } catch (_: Exception) {}
        codec = null
        try { record?.release() } catch (_: Exception) {}
        record = null
    }

    @SuppressLint("MissingPermission")
    private fun openRecord(): Pair<AudioRecord, Int>? {
        for (source in SOURCES) {
            for (rate in RATES) {
                val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                if (min <= 0) continue
                val rec = try {
                    AudioRecord.Builder()
                        .setAudioSource(source)
                        .setAudioFormat(
                            AudioFormat.Builder()
                                .setSampleRate(rate)
                                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                                .build(),
                        )
                        .setBufferSizeInBytes(maxOf(min * 4, FRAME_BYTES * 8))
                        .build()
                } catch (e: Exception) {
                    logger.w("microphone source $source at $rate Hz unavailable", e)
                    null
                } ?: continue
                if (rec.state == AudioRecord.STATE_INITIALIZED) return rec to rate
                rec.release()
            }
        }
        return null
    }

    private fun openCodec(rate: Int): MediaCodec {
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rate, 1).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, BITRATE)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, FRAME_BYTES * 4)
        }
        val c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        try {
            c.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            c.start()
        } catch (e: Exception) {
            c.release()
            throw e
        }
        return c
    }

    private fun loop(rec: AudioRecord, c: MediaCodec, rate: Int) {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) } catch (_: Exception) {}
        val pcm = ByteArray(FRAME_BYTES)
        val info = MediaCodec.BufferInfo()
        val stamp = AudioTimestamp()
        val frameUs = SAMPLES_PER_FRAME * 1_000_000L / rate
        val bufferFrames = rec.bufferSizeInFrames.toLong()
        var framesRead = 0L
        var lost = 0L // frames the system dropped while this thread was behind (not in framesRead)
        var lastPtsUs = 0L
        var first = true
        try {
            while (running) {
                var n = 0
                while (n < pcm.size && running) {
                    val r = rec.read(pcm, n, pcm.size - n)
                    if (r < 0) throw IOException("microphone read error $r")
                    n += r
                }
                if (!running) break
                val startFrame = framesRead
                framesRead += SAMPLES_PER_FRAME
                // First sample of this block on the camera's clock. Smooth (one frame after the other)
                // unless the measured time drifts away, e.g. after the clock changed or samples were lost.
                val measured = if (rec.getTimestamp(stamp, clock.audioTimebase) == AudioRecord.SUCCESS) {
                    // The block just read is at most one buffer behind the microphone: anything older means
                    // samples were dropped while this thread was behind (a busy or slow phone).
                    val oldest = stamp.framePosition - bufferFrames - SAMPLES_PER_FRAME
                    if (startFrame + lost < oldest) lost = oldest - startFrame
                    (stamp.nanoTime + (startFrame + lost - stamp.framePosition) * 1_000_000_000L / rate) / 1000
                } else {
                    clock.nowNs() / 1000 - frameUs // the block has just been completed
                }
                val pts = when {
                    first -> measured
                    abs(measured - (lastPtsUs + frameUs)) > RESYNC_US -> maxOf(measured, lastPtsUs + 1)
                    else -> lastPtsUs + frameUs
                }
                first = false
                lastPtsUs = pts
                feed(c, pcm, pts)
                drain(c, info, rate)
            }
        } catch (e: Exception) {
            if (running) {
                logger.w("sound capture stopped", e)
                running = false
                onFailure(this)
            }
        }
    }

    private fun feed(c: MediaCodec, pcm: ByteArray, ptsUs: Long) {
        val index = c.dequeueInputBuffer(INPUT_TIMEOUT_US)
        if (index < 0) return // encoder busy: this block is skipped
        val buffer = c.getInputBuffer(index) ?: return
        buffer.clear()
        val size = minOf(buffer.remaining(), pcm.size)
        buffer.put(pcm, 0, size)
        c.queueInputBuffer(index, 0, size, ptsUs, 0)
    }

    private fun drain(c: MediaCodec, info: MediaCodec.BufferInfo, rate: Int) {
        while (true) {
            val index = c.dequeueOutputBuffer(info, 0)
            if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                c.outputFormat.getByteBuffer("csd-0")?.let { publishConfig(bytesOf(it), rate) }
                continue
            }
            if (index < 0) return
            val buffer = c.getOutputBuffer(index)
            if (buffer != null && info.size > 0) {
                buffer.position(info.offset)
                buffer.limit(info.offset + info.size)
                val data = ByteArray(info.size)
                buffer.get(data)
                if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                    publishConfig(data, rate)
                } else {
                    if (!configPublished) publishConfig(audioSpecificConfig(rate), rate)
                    hub.publishAudio(AudioFrame(data, info.presentationTimeUs, generation))
                }
            }
            c.releaseOutputBuffer(index, false)
        }
    }

    private fun publishConfig(asc: ByteArray, rate: Int) {
        if (configPublished || asc.size < 2) return
        configPublished = true
        hub.publishAudioConfig(AudioConfig(CODEC, rate, 1, asc, generation))
    }

    private fun bytesOf(buffer: java.nio.ByteBuffer): ByteArray {
        val copy = buffer.duplicate()
        val out = ByteArray(copy.remaining())
        copy.get(out)
        return out
    }

    companion object {
        const val CODEC = "mp4a.40.2" // AAC-LC
        const val SAMPLES_PER_FRAME = 1024 // one AAC frame
        const val FRAME_BYTES = SAMPLES_PER_FRAME * 2 // mono, 16 bit
        const val BITRATE = 64_000
        private const val INPUT_TIMEOUT_US = 20_000L
        private const val RESYNC_US = 40_000L
        private val RATES = intArrayOf(48_000, 44_100)
        // CAMCORDER: tuned for video (the microphone facing the same way as the camera, if the phone has one).
        private val SOURCES = intArrayOf(MediaRecorder.AudioSource.CAMCORDER, MediaRecorder.AudioSource.MIC)

        /** AudioSpecificConfig for AAC-LC mono (used if the encoder does not report its own). */
        fun audioSpecificConfig(rate: Int): ByteArray {
            val index = intArrayOf(96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000).indexOf(rate)
            require(index >= 0) { "unsupported sample rate $rate" }
            val bits = (2 shl 11) or (index shl 7) or (1 shl 3) // object type 2, frequency index, 1 channel
            return byteArrayOf((bits shr 8).toByte(), bits.toByte())
        }
    }
}
