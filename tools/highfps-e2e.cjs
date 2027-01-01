// The viewer page with a phone that sends 60 pictures per second (frame rate setting "Maximum"),
// against `./gradlew :core:devServer` started with fps 60: all pictures are shown, and a recording
// keeps all of them at the right pace, with the sound in sync.
// Usage: node tools/highfps-e2e.cjs <port> <info.json written by devServer>
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const { execFileSync, spawnSync } = require('child_process');

const [port, infoPath] = process.argv.slice(2);
const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
let failed = 0;

function check(name, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  // Requests for a new keyframe mean pictures were skipped.
  await page.addInitScript(() => {
    window.__awcKeyframeRequests = 0;
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === 'string' && data.includes('"keyframe"')) window.__awcKeyframeRequests++;
      return send.call(this, data);
    };
  });
  await page.goto(`https://127.0.0.1:${port}/`);
  await page.waitForSelector('#login:not([hidden])');
  await page.fill('#code', info.code);
  await page.click('#btn-connect');
  await page.waitForFunction(() => / fps · .*H\.264/.test(document.getElementById('stats').textContent), null, { timeout: 20000 });
  await page.waitForTimeout(3000);
  await page.evaluate(() => { window.__awcKeyframeRequests = 0; });

  const rates = [];
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(1000);
    rates.push(Number(/· (\d+) fps/.exec(await page.textContent('#stats'))[1]));
  }
  rates.sort((a, b) => a - b);
  check('60 fps: the viewer shows about 60 pictures per second', rates[2] >= 54 && rates[2] <= 66, `per second: ${rates.join(' ')}`);

  await page.click('#btn-record');
  await page.waitForTimeout(4000);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-record')]);
  const file = await download.path();
  const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_type,nb_read_frames,duration,start_time', '-of', 'json', file], { encoding: 'utf8' })).streams;
  const video = streams.find((s) => s.codec_type === 'video');
  const sound = streams.find((s) => s.codec_type === 'audio');
  const rate = Number(video.nb_read_frames) / Number(video.duration);
  check('60 fps: the recording has all 60 pictures per second', Number(video.duration) > 2.5 && Math.abs(rate - 60) < 2,
    `${video.nb_read_frames} pictures in ${video.duration} s`);
  check('60 fps: the recording\'s sound is as long as its picture',
    !!sound && Math.abs(Number(sound.start_time) + Number(sound.duration) - Number(video.duration)) < 0.3, sound && `${sound.duration} s`);
  const decoded = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  check('60 fps: the recording decodes without errors', decoded.status === 0 && !decoded.stderr.trim(), decoded.stderr.trim());
  // The recording asks for one keyframe itself: a file starts with one.
  const requests = await page.evaluate(() => window.__awcKeyframeRequests);
  check('60 fps: no pictures skipped', requests === 1, `${requests} keyframe requests`);
  check('60 fps: no script errors', problems.length === 0, problems.join(' | '));
  await browser.close();
  if (failed) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
