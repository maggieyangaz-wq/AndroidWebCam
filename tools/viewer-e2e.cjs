// End-to-end test of the browser viewer against `./gradlew :core:devServer`.
// Usage: node tools/viewer-e2e.cjs <port> <info.json written by devServer> <screenshot dir>
// Requires Playwright with Chromium (not part of the Gradle build).
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const { execFileSync, spawnSync } = require('child_process');

const [port, infoPath, outDir] = process.argv.slice(2);
const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
const base = `https://127.0.0.1:${port}`;
const results = [];

function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

async function newPage(browser, options = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, ...options });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (/Content Security Policy|Refused to|Uncaught/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  return { context, page, problems };
}

async function loginWithCode(page, code) {
  await page.goto(base + '/');
  await page.waitForSelector('#login:not([hidden])');
  await page.fill('#code', code);
  await page.click('#btn-connect');
  await page.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
}

async function waitForPicture(page) {
  const handle = await page.waitForFunction(() => {
    const canvas = document.getElementById('canvas');
    const img = document.getElementById('mjpeg');
    if (!img.hidden && img.naturalWidth > 0) return 'mjpeg';
    if (!canvas.hidden && canvas.width > 300) {
      const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4000) sum += d[i] + d[i + 1] + d[i + 2];
      if (sum > 0) return 'h264';
    }
    return false;
  }, null, { timeout: 20000 });
  return handle.jsonValue();
}

/** True when no picture is left on the canvas (it is cleared when the signal is lost). */
async function canvasBlank(page) {
  return page.evaluate(() => {
    const canvas = document.getElementById('canvas');
    if (!canvas.width || !canvas.height) return true;
    const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < d.length; i += 4000) if (d[i] + d[i + 1] + d[i + 2] > 0) return false;
    return true;
  });
}

/**
 * Lets a test silence the phone the way a lost Wi-Fi does: the connection stays open but nothing
 * arrives any more (window.__awcDrop = 'all'), or only the pictures stop ('binary').
 * window.__awcInject(text) delivers a message as if the phone had sent it; window.__awcConfig is
 * the phone's last decoder configuration message.
 */
function silenceHook() {
  window.__awcDrop = '';
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    set onmessage(handler) {
      super.onmessage = (event) => {
        const drop = window.__awcDrop;
        if (drop === 'all' || (drop === 'binary' && typeof event.data !== 'string')) return;
        if (typeof event.data === 'string' && event.data.includes('"config"')) window.__awcConfig = event.data;
        handler(event);
      };
      window.__awcInject = (data) => handler({ data });
    }

    get onmessage() {
      return super.onmessage;
    }
  };
}

/**
 * Records the drawing attributes the page asks for on the live picture's canvas (its first
 * getContext call) in window.__awcCanvasAttributes.
 */
function watchCanvasContext() {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attributes) {
    if (this.id === 'canvas' && !window.__awcCanvasAttributes) window.__awcCanvasAttributes = { type, ...(attributes || {}) };
    return getContext.call(this, type, attributes);
  };
}

/** What ffprobe finds in a recorded video file; every frame is decoded (errors are reported on stderr). */
function inspectVideo(file) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=codec_name,width,height:format=format_name,duration', '-of', 'json', file], { encoding: 'utf8' }));
  const stream = info.streams[0] || {};
  const decoded = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=key_frame,pict_type',
    '-of', 'csv=p=0', file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const frames = decoded.stdout.split('\n').filter((line) => line.trim());
  return {
    format: info.format.format_name,
    codec: stream.codec_name,
    width: stream.width,
    height: stream.height,
    frames: frames.length,
    duration: Number(info.format.duration),
    firstKey: /^1,I/.test(frames[0] || ''),
    decodeErrors: decoded.stderr.trim() || (decoded.status === 0 ? '' : 'exit ' + decoded.status),
  };
}

/** The sound track of a recorded file: format, timing, decoding errors and loudness. */
function inspectAudio(file) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries',
    'stream=codec_name,profile,sample_rate,channels,start_time,duration', '-of', 'json', file], { encoding: 'utf8' }));
  const stream = info.streams[0];
  if (!stream) return { codec: null };
  const decoded = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'frame=pts', '-of', 'csv=p=0', file],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const loudness = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const mean = /mean_volume: (-?[0-9.]+) dB/.exec(loudness.stderr);
  return {
    codec: stream.codec_name,
    profile: stream.profile,
    sampleRate: Number(stream.sample_rate),
    channels: stream.channels,
    start: Number(stream.start_time),
    duration: Number(stream.duration),
    frames: decoded.stdout.split('\n').filter((line) => line.trim()).length,
    meanVolume: mean ? Number(mean[1]) : -999,
    decodeErrors: decoded.stderr.trim() || (decoded.status === 0 ? '' : 'exit ' + decoded.status),
  };
}

/** Counts the blocks of sound the page plays (scheduled into its AudioContext). */
function countSound() {
  window.__awcSoundBlocks = 0;
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    window.__awcSoundBlocks++;
    return start.apply(this, args);
  };
}

/** What the viewer shows of the phone's battery. */
async function batteryShown(page) {
  return page.evaluate(() => {
    const el = document.getElementById('battery');
    return {
      visible: !el.hidden && el.getBoundingClientRect().width > 0,
      text: document.getElementById('battery-text').textContent,
      fill: document.getElementById('battery-fill').style.width,
      title: el.title,
      low: el.classList.contains('low'),
      charging: el.classList.contains('charging'),
      inStage: document.getElementById('stage').contains(el),
    };
  });
}

/** What the viewer's flashlight button shows. */
async function torchShown(page) {
  return page.evaluate(() => {
    const b = document.getElementById('btn-torch');
    return {
      visible: !b.hidden && b.getBoundingClientRect().width > 0,
      pressed: b.getAttribute('aria-pressed'),
      lit: b.classList.contains('on'),
      title: b.title,
      disabled: b.disabled,
    };
  });
}

/** Waits until the flashlight button shows the phone's flashlight on (true) or off (false). */
async function waitForTorch(page, on, ms = 8000) {
  return page.waitForFunction((want) => {
    const b = document.getElementById('btn-torch');
    return !b.hidden && !b.disabled && b.getAttribute('aria-pressed') === String(want) && b.classList.contains('on') === want;
  }, on, { timeout: ms }).then(() => true, () => false);
}

/** The flashlight as the phone reports it to logged-in viewers: true, false, or null (none). */
async function phoneTorch(page) {
  return page.evaluate(async () => {
    const info = await (await fetch('/api/status', { cache: 'no-store' })).json();
    return info.torch ? info.torch.on : null;
  });
}

/** What the viewer's focus chips show. */
async function focusShown(page) {
  return page.evaluate(() => {
    const f = document.getElementById('focus');
    const b = document.getElementById('btn-focus');
    const auto = document.getElementById('btn-focus-auto');
    const stage = document.getElementById('stage').getBoundingClientRect();
    const box = b.getBoundingClientRect();
    const zoom = document.getElementById('zoom').getBoundingClientRect();
    return {
      visible: !f.hidden && box.width > 0,
      label: b.textContent,
      title: b.title,
      pressed: b.getAttribute('aria-pressed'),
      held: b.classList.contains('locked'),
      disabled: b.disabled,
      autoVisible: !auto.hidden && auto.getBoundingClientRect().width > 0,
      autoLabel: auto.textContent,
      inStage: document.getElementById('stage').contains(f),
      leftHalf: box.right <= stage.left + stage.width / 2,
      // Never on top of the zoom chip (bottom right).
      clearOfZoom: document.getElementById('zoom').hidden || f.getBoundingClientRect().right <= zoom.left,
    };
  });
}

/** Waits until the viewer shows the camera's focus as mode ('auto', 'focusing', 'locked'). */
async function waitForFocus(page, mode, ms = 8000) {
  const labels = { auto: ['对焦', 'Focus'], focusing: ['对焦中…', 'Focusing…'], locked: ['已锁定对焦', 'Focus held'] };
  return page.waitForFunction((want) => {
    const f = document.getElementById('focus');
    const b = document.getElementById('btn-focus');
    return !f.hidden && want.includes(b.textContent);
  }, labels[mode], { timeout: ms }).then(() => true, () => false);
}

/** The focus as the phone reports it to logged-in viewers: 'auto', 'focusing', 'locked', or null (none). */
async function phoneFocus(page) {
  return page.evaluate(async () => {
    const info = await (await fetch('/api/status', { cache: 'no-store' })).json();
    return info.focus ? info.focus.mode : null;
  });
}

const X = '\u00D7'; // the "×" of zoom labels

/** What the viewer's zoom control shows. */
async function zoomShown(page) {
  return page.evaluate(() => {
    const z = document.getElementById('zoom');
    const chip = document.getElementById('btn-zoom');
    return {
      visible: !z.hidden && chip.getBoundingClientRect().width > 0,
      label: chip.textContent,
      title: chip.title,
      open: !document.getElementById('zoom-controls').hidden,
      expanded: chip.getAttribute('aria-expanded'),
      zoomed: chip.classList.contains('zoomed'),
      inStage: document.getElementById('stage').contains(z),
      outDisabled: document.getElementById('zoom-out').disabled,
    };
  });
}

/** Waits until the zoom chip shows label (e.g. "2×"). */
async function waitForZoom(page, label, ms = 8000) {
  return page.waitForFunction((want) => !document.getElementById('zoom').hidden && document.getElementById('btn-zoom').textContent === want,
    label, { timeout: ms }).then(() => true, () => false);
}

/** The zoom ratio as the phone reports it to logged-in viewers (null: none). */
async function phoneZoomRatio(page) {
  return page.evaluate(async () => {
    const info = await (await fetch('/api/status', { cache: 'no-store' })).json();
    return info.zoom ? info.zoom.ratio : null;
  });
}

/** Waits until the phone reports the zoom ratio (the chip shows a change at once, the phone a moment later). */
async function waitForPhoneZoom(page, ratio, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(200)) {
    if ((await phoneZoomRatio(page)) === ratio) return true;
  }
  return false;
}

/** Moves the zoom slider to ratio, like a finger or the mouse (the dev server zooms 1×–8×). */
async function slideZoom(page, ratio) {
  await page.evaluate((r) => {
    const slider = document.getElementById('zoom-slider');
    slider.value = String(Math.round(1000 * Math.log(r) / Math.log(8)));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }, ratio);
}

/** Starts a recording, records for ms, and returns the saved file (the stop button saves it). */
async function record(page, ms) {
  await page.click('#btn-record');
  await page.waitForSelector('#rec-status:not([hidden])');
  await page.waitForTimeout(ms);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-record')]);
  return download;
}

(async () => {
  const browser = await chromium.launch();
  try {
    // 1) Access code login (Chinese UI), preferred H.264/WebCodecs path.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN' });
      await context.addInitScript(watchCanvasContext);
      await page.goto(base + '/');
      await page.waitForSelector('#login:not([hidden])');
      check('login form shown before authentication', true);
      check('Chinese UI when browser language is zh', (await page.textContent('#btn-connect')).includes('连接'));
      await page.fill('#code', '00000000');
      await page.click('#btn-connect');
      await page.waitForFunction(() => document.getElementById('login-error').textContent.length > 0);
      check('wrong code rejected with remaining attempts', true, await page.textContent('#login-error'));
      await page.fill('#code', info.code.toLowerCase());
      await page.click('#btn-connect');
      await page.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      const env = await page.evaluate(async () => ({
        secureContext: isSecureContext,
        webCodecs: typeof VideoDecoder === 'function',
        h264: typeof VideoDecoder === 'function'
          ? (await VideoDecoder.isConfigSupported({ codec: 'avc1.64001f', codedWidth: 1280, codedHeight: 720 })).supported
          : false,
      }));
      console.log('      browser:', JSON.stringify(env));
      const mode = await waitForPicture(page);
      check('live picture rendered', !!mode, 'mode=' + mode);
      if (env.h264) check('H.264 decoded via WebCodecs when supported', mode === 'h264', mode);
      // Low-latency ("desynchronized") canvases draw into the buffer on screen (Chrome on Android):
      // pictures still being drawn flashed up as bands of specks. Only finished pictures are shown.
      const drawing = await page.evaluate(() => ({
        requested: window.__awcCanvasAttributes || null,
        actual: document.getElementById('canvas').getContext('2d').getContextAttributes(),
      }));
      if (mode === 'h264') {
        check('live picture: only finished pictures shown (no low-latency front-buffer canvas)',
          drawing.requested && drawing.requested.type === '2d' && !drawing.requested.desynchronized && !drawing.actual.desynchronized,
          JSON.stringify(drawing));
      }
      await page.waitForSelector('#battery:not([hidden])', { timeout: 10000 }).catch(() => {});
      const battery = await batteryShown(page);
      check("the phone's battery shown on the picture (stays in fullscreen)",
        battery.visible && battery.text === '手机电量 76%' && battery.fill === '76%' && battery.title === '推流手机的电量：76%' &&
        !battery.low && !battery.charging && battery.inStage, JSON.stringify(battery));
      // The phone's flashlight: a button next to the sound, off at the start; it switches the phone's own flashlight.
      await page.waitForSelector('#btn-torch:not([hidden])', { timeout: 10000 }).catch(() => {});
      let torch = await torchShown(page);
      check('flashlight button shown, off, in Chinese', torch.visible && torch.pressed === 'false' && !torch.lit && torch.title === '打开手机闪光灯' &&
        (await page.evaluate(() => document.getElementById('btn-sound').nextElementSibling.id)) === 'btn-torch', JSON.stringify(torch));
      await page.click('#btn-torch');
      check('flashlight button turns the phone\'s flashlight on', (await waitForTorch(page, true)) && (await phoneTorch(page)) === true &&
        (await torchShown(page)).title === '闪光灯已打开（点一下关闭）', JSON.stringify(await torchShown(page)));
      await page.screenshot({ path: `${outDir}/viewer-flashlight-on.png` });
      await page.click('#btn-torch');
      check('flashlight button turns it off again', (await waitForTorch(page, false)) && (await phoneTorch(page)) === false);
      // The camera's zoom: a "1×" chip on the picture (stays in fullscreen); a tap opens − / slider / +.
      await page.waitForSelector('#zoom:not([hidden])', { timeout: 10000 }).catch(() => {});
      let zoom = await zoomShown(page);
      check('zoom chip "1×" on the picture, in Chinese', zoom.visible && zoom.label === '1' + X && zoom.title === '缩放 1×（点一下调整）' &&
        zoom.inStage && !zoom.open && !zoom.zoomed, JSON.stringify(zoom));
      await page.click('#btn-zoom');
      zoom = await zoomShown(page);
      check('a tap on the chip opens the zoom controls', zoom.open && zoom.expanded === 'true' && zoom.outDisabled, JSON.stringify(zoom));
      await page.click('#zoom-in');
      check('+ zooms the phone\'s camera to 1.5×', (await waitForZoom(page, '1.5' + X)) && (await waitForPhoneZoom(page, 1.5)));
      await page.click('#zoom-in');
      check('+ again: 2×', (await waitForZoom(page, '2' + X)) && (await waitForPhoneZoom(page, 2)));
      await slideZoom(page, 4);
      check('the slider zooms to 4×', (await waitForZoom(page, '4' + X)) && (await waitForPhoneZoom(page, 4)) && (await zoomShown(page)).zoomed);
      await page.screenshot({ path: `${outDir}/viewer-zoom.png` });
      await page.click('#zoom-out');
      check('− zooms out to 3×', (await waitForZoom(page, '3' + X)) && (await waitForPhoneZoom(page, 3)));
      await slideZoom(page, 1);
      check('back to 1×', (await waitForZoom(page, '1' + X)) && (await waitForPhoneZoom(page, 1)) && (await zoomShown(page)).outDisabled);
      await page.click('#btn-zoom');
      check('a second tap closes the zoom controls', !(await zoomShown(page)).open);
      // The camera's focus: "对焦" bottom left on the picture; a tap focuses once on the middle and holds it.
      await page.waitForSelector('#focus:not([hidden])', { timeout: 10000 }).catch(() => {});
      let focus = await focusShown(page);
      check('focus chip "对焦" bottom left on the picture, in Chinese, in autofocus', focus.visible && focus.label === '对焦' &&
        focus.pressed === 'false' && !focus.held && !focus.autoVisible && focus.inStage && focus.leftHalf && focus.clearOfZoom &&
        focus.title.startsWith('摄像头正在自动对焦'), JSON.stringify(focus));
      const focusPosts = [];
      const onFocusPost = (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/focus')) focusPosts.push(r.postData()); };
      page.on('request', onFocusPost);
      await page.click('#btn-focus');
      check('a tap makes the phone focus and hold it', (await waitForFocus(page, 'locked')) && (await phoneFocus(page)) === 'locked',
        JSON.stringify(await focusShown(page)));
      focus = await focusShown(page);
      check('focus held: shown highlighted, with "自动" next to it', focus.held && focus.pressed === 'true' && focus.autoVisible &&
        focus.autoLabel === '自动' && focus.clearOfZoom, JSON.stringify(focus));
      await page.screenshot({ path: `${outDir}/viewer-focus-held.png` });
      await page.click('#btn-focus');
      check('a second tap focuses again (held again)', await waitForFocus(page, 'locked'));
      await page.click('#btn-focus-auto');
      check('"自动" goes back to the camera\'s autofocus', (await waitForFocus(page, 'auto')) && (await phoneFocus(page)) === 'auto' &&
        !(await focusShown(page)).autoVisible);
      page.off('request', onFocusPost);
      check('focus requests go only to the phone: {"lock":true} twice, then {"lock":false}',
        focusPosts.join(' ') === '{"lock":true} {"lock":true} {"lock":false}', focusPosts.join(' | '));
      if (mode === 'h264') {
        // Pictures are held briefly and drawn at the pace the phone took them: steady, about 30 per second.
        // Measured once playback has settled: in the first second a slow decoder may still skip ahead
        // to the next keyframe (by design). Within the 3 s window every gap counts, including the one
        // before the first picture and after the last, so a stall anywhere in it still fails.
        await page.waitForTimeout(2000);
        const cadence = await page.evaluate(async () => {
          const draw = CanvasRenderingContext2D.prototype.drawImage;
          const times = [];
          CanvasRenderingContext2D.prototype.drawImage = function (...args) {
            if (this.canvas && this.canvas.id === 'canvas') times.push(performance.now());
            return draw.apply(this, args);
          };
          const start = performance.now();
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const end = performance.now();
          CanvasRenderingContext2D.prototype.drawImage = draw;
          const marks = [start, ...times, end];
          let maxGap = 0;
          for (let i = 1; i < marks.length; i++) maxGap = Math.max(maxGap, marks[i] - marks[i - 1]);
          return { drawn: times.length, maxGap: Math.round(maxGap) };
        });
        check('live picture: drawn steadily at the phone\'s pace (about 30 per second)',
          cadence.drawn >= 75 && cadence.drawn <= 105 && cadence.maxGap < 200, JSON.stringify(cadence));
      } else {
        await page.waitForTimeout(2000);
      }
      await page.screenshot({ path: `${outDir}/viewer-${mode}.png` });
      check('stats visible', (await page.textContent('#stats')).length > 0, await page.textContent('#stats'));
      check('no CSP violations or script errors', problems.length === 0, problems.join(' | '));
      await page.click('#btn-logout');
      await page.waitForSelector('#login:not([hidden])');
      const after = await page.evaluate(async () => (await fetch('/api/status')).status);
      check('logout invalidates the session', after === 401, 'status=' + after);
      await context.close();
    }

    // 2) One-time QR pairing link.
    {
      const { context, page } = await newPage(browser, { locale: 'en-US' });
      await page.goto(`${base}/#pair=${info.pair}`);
      await page.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      check('QR pairing link logs in without typing the code', true);
      check('pairing token removed from the address bar', !page.url().includes('pair='), page.url());
      await context.close();
      const second = await newPage(browser, { locale: 'en-US' });
      await second.page.goto(`${base}/#pair=${info.pair}`);
      await second.page.waitForSelector('#login:not([hidden])');
      const message = await second.page.textContent('#login-error');
      check('pairing link cannot be reused', /QR/.test(message), message);
      await second.context.close();
    }

    // 3) Compatibility mode: browser without WebCodecs falls back to MJPEG.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'en-US' });
      await context.addInitScript(() => { delete window.VideoDecoder; delete window.EncodedVideoChunk; });
      await loginWithCode(page, info.code);
      const mode = await waitForPicture(page);
      check('MJPEG fallback renders', mode === 'mjpeg', 'mode=' + mode);
      check('MJPEG: no sound (no sound button)', await page.isHidden('#btn-sound'));
      await page.waitForSelector('#battery:not([hidden])', { timeout: 10000 }).catch(() => {});
      const battery = await batteryShown(page);
      check("MJPEG: the phone's battery shown (from the status requests)", battery.visible && battery.text === 'Phone battery 76%', JSON.stringify(battery));
      await page.waitForTimeout(1000);
      await page.screenshot({ path: `${outDir}/viewer-mjpeg-fallback.png` });
      check('no CSP violations in MJPEG mode', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 4) WebCodecs available but WebSockets blocked (e.g. wss:// refused for a self-signed
    //    certificate): the viewer must fall back to MJPEG instead of retrying forever.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'en-US' });
      await context.addInitScript(() => {
        window.WebSocket = class {
          constructor() { setTimeout(() => this.onclose && this.onclose({ code: 1006 }), 20); }
          send() {}
          close() {}
        };
      });
      await loginWithCode(page, info.code);
      const mode = await waitForPicture(page);
      check('falls back to MJPEG when WebSockets cannot connect', mode === 'mjpeg', 'mode=' + mode);
      check('no script errors in WebSocket fallback', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 5) "Let an AI see" panel: an AI key for this computer and instructions any agent can follow
    //    (one curl command, pinned to the phone's key), run here with the real curl.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN', acceptDownloads: true });
      await loginWithCode(page, info.code);
      await page.click('#btn-ai');
      await page.waitForSelector('#ai-panel:not([hidden])');
      check('AI panel in Chinese', (await page.textContent('#ai-title')).includes('让 AI'));
      check('copy disabled until a key exists', await page.isDisabled('#ai-panel [data-copy="ai-agent-text"]'));
      await page.click('#ai-create-key');
      await page.waitForFunction(() => document.getElementById('ai-agent-text').textContent.includes('awc_'));
      const text = await page.textContent('#ai-agent-text');
      const command = text.split('\n').find((line) => line.startsWith('curl '));
      const pinBase64 = info.pin.slice('sha256/'.length);
      check('agent instructions: curl pinned to the phone key with an AI key',
        command && command.includes(`--pinnedpubkey "sha256//${pinBase64}"`) && /Bearer awc_[A-Za-z0-9_-]{43}/.test(command) &&
        command.includes(`https://127.0.0.1:${port}/api/snapshot`), command);
      const out = require('path').join(outDir, 'agent-curl.jpg');
      let ran = '';
      try {
        ran = require('child_process').execSync(command.replace('/tmp/awc-camera.jpg', `'${out}'`), { encoding: 'utf8', timeout: 30000, shell: '/bin/bash' });
      } catch (e) {
        ran = String(e.stderr || e.message);
      }
      const jpeg = fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0);
      check('the curl command from the instructions saves a JPEG', jpeg[0] === 0xff && jpeg[1] === 0xd8, ran.trim());
      const server = JSON.parse(await page.textContent('#ai-config-desktop')).mcpServers['android-webcam'];
      check('MCP settings with address, key pin and AI key',
        server.command === 'node' && server.env.AWC_ADDRESS === `127.0.0.1:${port}` && server.env.AWC_PIN === info.pin &&
        /^awc_/.test(server.env.AWC_KEY), JSON.stringify(server.env).replace(/awc_[^"]+/, 'awc_…'));
      check('Node command for Windows 10', (await page.textContent('#ai-node-command')).includes(' snap --address '));
      // The tool is fetched over the page's own connection and saved from memory (blob): browsers
      // may fail direct downloads from a self-signed server although the page works.
      await page.click('#ai-panel summary');
      const [saved] = await Promise.all([page.waitForEvent('download'), page.click('#ai-download')]);
      const savedText = fs.readFileSync(await saved.path(), 'utf8');
      check('AI panel: connection tool saved from memory',
        saved.url().startsWith('blob:') && saved.suggestedFilename() === 'awc-ai.mjs' && savedText.includes('camera_snapshot'), saved.url());
      await page.screenshot({ path: `${outDir}/viewer-ai-panel.png`, fullPage: true });
      await page.click('#ai-close');
      check('AI panel closes', await page.isHidden('#ai-panel'));
      check('no CSP violations in the AI panel', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 6) The phone vanishes (e.g. it lost its Wi-Fi: its connections stay silently open). The viewer
    //    must not keep showing the last picture: within seconds it says that the signal is lost and
    //    asks to reconnect. If only this device's connection dropped and the phone kept the session,
    //    the picture comes back by itself; once the phone has ended the session (it does when it
    //    loses its network), the viewer waits for the new code.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN' });
      await context.addInitScript(silenceHook);
      await loginWithCode(page, info.code);
      check('signal test: live H.264 picture', (await waitForPicture(page)) === 'h264');
      await page.waitForTimeout(3000);
      check('connected phone keeps the viewer live (answers pings)', await page.isVisible('#viewer'));
      // The phone reports changes of its battery: low (red), then charging (green, ⚡).
      await page.evaluate(() => window.__awcInject('{"type":"battery","percent":12,"charging":false}'));
      let battery = await batteryShown(page);
      check('battery low: shown in red', battery.visible && battery.text === '手机电量 12%' && battery.low && !battery.charging, JSON.stringify(battery));
      await page.evaluate(() => window.__awcInject('{"type":"battery","percent":100,"charging":true}'));
      battery = await batteryShown(page);
      check('battery charging: ⚡ and "charging"', battery.visible && battery.text === '手机电量 100% ⚡' && battery.charging && !battery.low &&
        battery.title === '推流手机的电量：100%，正在充电', JSON.stringify(battery));
      await page.evaluate(() => window.__awcInject('{"type":"battery","percent":"x"}'));
      check('invalid battery message: nothing shown', !(await batteryShown(page)).visible);
      // The phone reports its flashlight (also when switched on the phone itself): the button follows.
      await page.waitForSelector('#btn-torch:not([hidden])', { timeout: 10000 }).catch(() => {});
      await page.evaluate(() => window.__awcInject('{"type":"torch","on":true}'));
      check('flashlight switched on the phone: the button shows it on', (await torchShown(page)).pressed === 'true');
      await page.evaluate(() => window.__awcInject('{"type":"torch","on":null}'));
      check('phone without a flashlight: no flashlight button', !(await torchShown(page)).visible);
      await page.evaluate(() => window.__awcInject('{"type":"torch","on":false}'));
      check('flashlight button back, off', (await torchShown(page)).visible && (await torchShown(page)).pressed === 'false');
      // The same for the zoom (moved in the app or by another viewer).
      await page.waitForSelector('#zoom:not([hidden])', { timeout: 10000 }).catch(() => {});
      await page.evaluate(() => window.__awcInject('{"type":"zoom","min":1,"max":8,"ratio":3}'));
      check('zoom moved on the phone: the chip shows it', (await zoomShown(page)).label === '3' + X);
      await page.evaluate(() => window.__awcInject('{"type":"zoom","ratio":null}'));
      check('camera without zoom: no zoom control', !(await zoomShown(page)).visible);
      await page.evaluate(() => window.__awcInject('{"type":"zoom","min":2,"max":1,"ratio":1}'));
      check('invalid zoom message: no zoom control', !(await zoomShown(page)).visible);
      await page.evaluate(() => window.__awcInject('{"type":"zoom","min":1,"max":8,"ratio":1}'));
      check('zoom control back at 1×', (await zoomShown(page)).visible && (await zoomShown(page)).label === '1' + X);

      await page.route('**/api/status', (route) => route.abort());
      await page.evaluate(() => { window.__awcDrop = 'all'; });
      let since = Date.now();
      await page.waitForSelector('#login:not([hidden])', { timeout: 20000 });
      let message = await page.textContent('#login-error');
      check('phone gone: "signal lost, reconnect" within seconds instead of the last picture',
        /信号已断开.*需要重新连接/.test(message) && Date.now() - since < 12000, `${Date.now() - since} ms: ${message}`);
      check('phone gone: the last picture is removed', (await page.isHidden('#viewer')) && (await canvasBlank(page)));
      check('phone gone: no old battery value', await page.isHidden('#battery'));
      check('phone gone: no flashlight button', await page.isHidden('#btn-torch'));
      check('phone gone: no zoom control', await page.isHidden('#zoom'));
      await page.screenshot({ path: `${outDir}/viewer-signal-lost.png` });

      await page.unroute('**/api/status');
      await page.evaluate(() => { window.__awcDrop = ''; });
      await page.waitForSelector('#viewer:not([hidden])', { timeout: 15000 });
      check('session kept by the phone: the picture comes back by itself', (await waitForPicture(page)) === 'h264');
      await page.waitForSelector('#battery:not([hidden])', { timeout: 10000 }).catch(() => {});
      check('picture back: the battery is shown again', (await batteryShown(page)).text === '手机电量 76%');
      check('picture back: the flashlight button again', await waitForTorch(page, false, 10000));
      check('picture back: the zoom control again', await waitForZoom(page, '1' + X, 10000));

      await page.route('**/api/status', (route) => route.abort());
      await page.evaluate(() => { window.__awcDrop = 'all'; });
      await page.waitForSelector('#login:not([hidden])', { timeout: 20000 });
      // The phone ends every session when it loses its network (here: this viewer's session).
      await page.evaluate(() => fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }));
      await page.unroute('**/api/status');
      await page.evaluate(() => { window.__awcDrop = ''; });
      await page.waitForTimeout(8000);
      message = await page.textContent('#login-error');
      check('session ended by the phone: stays on "signal lost" until the new code is entered',
        (await page.isHidden('#viewer')) && /信号已断开/.test(message), message);
      await page.fill('#code', info.code);
      await page.click('#btn-connect');
      await page.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      check('reconnects with the code', (await waitForPicture(page)) === 'h264');

      // The phone answers but sends no pictures (e.g. another app took the camera): no frozen
      // picture either, a notice instead; the picture returns when the phone sends pictures again.
      await page.evaluate(() => { window.__awcDrop = 'binary'; });
      since = Date.now();
      await page.waitForFunction(() => !document.getElementById('overlay').hidden, null, { timeout: 10000 });
      const notice = await page.textContent('#status-text');
      check('no pictures: notice instead of a frozen picture', /暂时没有画面/.test(notice) && (await canvasBlank(page)),
        `${Date.now() - since} ms: ${notice}`);
      await page.waitForTimeout(8000);
      check('no pictures but the phone answers: not "signal lost"', await page.isVisible('#viewer'));
      await page.evaluate(() => { window.__awcDrop = ''; });
      await page.waitForFunction(() => document.getElementById('overlay').hidden, null, { timeout: 15000 });
      check('pictures again: notice gone', (await waitForPicture(page)) === 'h264');
      check('no CSP violations or script errors (signal)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 7) The same in compatibility mode (MJPEG): the status requests show that the phone is gone.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'en-US' });
      await context.addInitScript(() => { delete window.VideoDecoder; delete window.EncodedVideoChunk; });
      await loginWithCode(page, info.code);
      check('signal test: MJPEG picture', (await waitForPicture(page)) === 'mjpeg');
      await page.waitForTimeout(3000);
      await page.route('**/api/status', (route) => route.abort());
      const since = Date.now();
      await page.waitForSelector('#login:not([hidden])', { timeout: 20000 });
      const message = await page.textContent('#login-error');
      check('MJPEG: phone gone shows "signal lost" within seconds', /Signal lost/.test(message) && Date.now() - since < 12000,
        `${Date.now() - since} ms: ${message}`);
      check('MJPEG: the last picture is removed', !(await page.getAttribute('#mjpeg', 'src')));
      check('MJPEG: phone gone, no old battery value', await page.isHidden('#battery'));
      check('MJPEG: phone gone, no flashlight button', await page.isHidden('#btn-torch'));
      check('MJPEG: phone gone, no zoom control', await page.isHidden('#zoom'));
      check('no CSP violations or script errors (MJPEG signal)', problems.length === 0, problems.join(' | '));
      await context.close();
    }
    // 7b) The flashlight is the phone's: two viewers (live H.264 and compatibility mode) see the same
    //     state, whoever switched it. The switch request goes only to the phone itself.
    {
      const a = await newPage(browser, { locale: 'zh-CN' });
      const b = await newPage(browser, { locale: 'en-US' });
      await b.context.addInitScript(() => { delete window.VideoDecoder; delete window.EncodedVideoChunk; });
      await loginWithCode(a.page, info.code);
      await loginWithCode(b.page, info.code);
      check('flashlight test: H.264 and MJPEG viewers', (await waitForPicture(a.page)) === 'h264' && (await waitForPicture(b.page)) === 'mjpeg');
      check('both viewers show the flashlight off', (await waitForTorch(a.page, false)) && (await waitForTorch(b.page, false)));
      const sent = [];
      a.page.on('request', (r) => { if (r.method() === 'POST') sent.push(`${r.url()} ${r.postData()}`); });
      await a.page.click('#btn-torch');
      check('H.264 viewer switches it on', await waitForTorch(a.page, true));
      check('the switch goes only to the phone: POST /api/torch {"on":true}', sent.length === 1 && sent[0] === `${base}/api/torch {"on":true}`, sent.join(' | '));
      check('MJPEG viewer sees it on within seconds', await waitForTorch(b.page, true));
      check('MJPEG: button title in English', (await torchShown(b.page)).title === 'Flashlight on (tap to turn it off)');
      await b.page.click('#btn-torch');
      check('MJPEG viewer switches it off', await waitForTorch(b.page, false));
      check('H.264 viewer sees it off within seconds (pushed by the phone)', await waitForTorch(a.page, false, 4000));
      // The phone refuses the switch (e.g. the session ended): a notice, the button stays as it was.
      await a.page.route('**/api/torch', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' }));
      await a.page.click('#btn-torch');
      await a.page.waitForSelector('.toast', { timeout: 5000 }).catch(() => {});
      check('switch refused: notice, button unchanged', (await a.page.textContent('body')).includes('没能开关手机的闪光灯') && (await waitForTorch(a.page, false, 3000)));
      await a.page.unroute('**/api/torch');

      // The zoom, the same way: H.264 viewer zooms, the MJPEG viewer follows, and back.
      check('both viewers show the zoom at 1×', (await waitForZoom(a.page, '1' + X)) && (await waitForZoom(b.page, '1' + X)));
      const zoomSent = [];
      a.page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/zoom')) zoomSent.push(r.postData()); });
      await a.page.click('#btn-zoom');
      await slideZoom(a.page, 3);
      check('H.264 viewer zooms to 3×', await waitForZoom(a.page, '3' + X));
      check('the zoom goes only to the phone: POST /api/zoom {"ratio":3}', zoomSent.length === 1 && zoomSent[0] === '{"ratio":3}', zoomSent.join(' | '));
      check('MJPEG viewer sees 3× within seconds', await waitForZoom(b.page, '3' + X));
      check('MJPEG: zoom title in English', (await zoomShown(b.page)).title === 'Zoom 3× (tap to adjust)');
      await b.page.click('#btn-zoom');
      await b.page.click('#zoom-out');
      check('MJPEG viewer zooms out to 2×', await waitForZoom(b.page, '2' + X));
      check('H.264 viewer sees 2× within seconds (pushed by the phone)', await waitForZoom(a.page, '2' + X, 4000));
      // Moving the slider quickly: one request at a time, the last position wins.
      zoomSent.length = 0;
      await a.page.evaluate(() => {
        const slider = document.getElementById('zoom-slider');
        for (const position of [100, 200, 300, 400, 500, 600]) {
          slider.value = String(position);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
        slider.value = '0';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
      });
      check('quick slider moves end at the last position (1×) on the phone', (await waitForZoom(a.page, '1' + X)) && (await waitForPhoneZoom(a.page, 1)));
      check('quick slider moves: few requests, the last one 1×', zoomSent.length >= 1 && zoomSent.length <= 3 && zoomSent[zoomSent.length - 1] === '{"ratio":1}',
        zoomSent.join(' | '));
      // The phone refuses (e.g. the session ended): a notice, and the phone's actual zoom is shown again.
      await a.page.route('**/api/zoom', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"unauthorized"}' }));
      await a.page.click('#zoom-in');
      await a.page.waitForTimeout(500);
      check('zoom refused: notice, the phone\'s zoom shown again', (await a.page.textContent('body')).includes('没能调整手机的缩放') && (await waitForZoom(a.page, '1' + X, 4000)));
      await a.page.unroute('**/api/zoom');
      check('MJPEG viewer back at 1×', await waitForZoom(b.page, '1' + X));
      check('no CSP violations or script errors (flashlight)', a.problems.length === 0 && b.problems.length === 0, [...a.problems, ...b.problems].join(' | '));
      await a.context.close();
      await b.context.close();
    }

    // 8) Recording, only on this device (next to the snapshot button): the phone's H.264 stream is
    //    saved as an MP4 file as it arrives (no re-encoding). Nothing is sent anywhere while recording.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN', acceptDownloads: true });
      await loginWithCode(page, info.code);
      check('recording test: live H.264 picture', (await waitForPicture(page)) === 'h264');
      check('record button next to the snapshot button, in Chinese',
        (await page.isVisible('#btn-record')) && (await page.getAttribute('#btn-record', 'title')).includes('录像') &&
        (await page.evaluate(() => document.getElementById('btn-snapshot').nextElementSibling.id)) === 'btn-record');
      const requests = [];
      const onRequest = (r) => requests.push(new URL(r.url()).pathname);
      await page.click('#btn-record');
      page.on('request', onRequest);
      await page.waitForSelector('#rec-status:not([hidden])');
      check('recording: button shows "stop"', (await page.getAttribute('#btn-record', 'title')).includes('停止录像') &&
        (await page.getAttribute('#btn-record', 'class')).includes('recording'));
      check('recording: asks before the page is closed', await page.evaluate(() => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      }));
      await page.waitForTimeout(4000);
      const status = await page.textContent('#rec-status');
      check('recording: elapsed time and size shown', /录像中 0:0[3-5] · [0-9.]+ MB/.test(status) && !/ 0\.0 MB/.test(status), status);
      await page.screenshot({ path: `${outDir}/viewer-recording.png` });
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-record')]);
      page.off('request', onRequest);
      const name = download.suggestedFilename();
      check('stop saves the video on this device (from memory)', download.url().startsWith('blob:') && /^androidwebcam-.+\.mp4$/.test(name), name);
      const video = inspectVideo(await download.path());
      console.log('      recorded:', JSON.stringify(video));
      check('recording: H.264 MP4 at the stream size', /mp4/.test(video.format) && video.codec === 'h264' && video.width === 1280 && video.height === 720);
      check('recording: about as long as recorded, 30 fps', video.duration > 2.5 && video.duration < 5.5 && Math.abs(video.frames / video.duration - 30) < 3,
        `${video.duration} s, ${video.frames} frames`);
      check('recording: starts with a keyframe and decodes without errors', video.firstKey && !video.decodeErrors, video.decodeErrors);
      const sound = inspectAudio(await download.path());
      console.log('      sound:', JSON.stringify(sound));
      check('recording: with the phone\'s sound (AAC-LC, 48 kHz, mono)', sound.codec === 'aac' && sound.profile === 'LC' &&
        sound.sampleRate === 48000 && sound.channels === 1, JSON.stringify(sound));
      check('recording: sound as long as the picture and in sync with it', Math.abs(sound.duration + sound.start - video.duration) < 0.3 &&
        sound.start >= 0 && sound.start < 0.1, `sound ${sound.start}+${sound.duration} s, picture ${video.duration} s`);
      check('recording: sound decodes without errors and is audible', !sound.decodeErrors && sound.frames > 100 && sound.meanVolume > -35,
        `${sound.frames} frames, ${sound.meanVolume} dB ${sound.decodeErrors}`);
      check('recording: nothing sent anywhere while recording', requests.every((path) => path === '/api/status'), requests.join(' '));
      check('after saving: recording ended, toast shown', (await page.isHidden('#rec-status')) && (await page.isVisible('#stats')) &&
        !(await page.getAttribute('#btn-record', 'class')).includes('recording') &&
        (await page.textContent('.toast')).includes('录像已保存'));
      check('after saving: no question before closing the page', await page.evaluate(() => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return !e.defaultPrevented;
      }));
      check('no CSP violations or script errors (recording)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 9) The picture changes its size while recording (the phone was turned): the video so far is
    //    saved and the recording continues in a new file. When the phone is gone, the recording is
    //    stopped and saved too.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN', acceptDownloads: true });
      await context.addInitScript(silenceHook);
      await loginWithCode(page, info.code);
      check('recording files test: live H.264 picture', (await waitForPicture(page)) === 'h264');
      await page.click('#btn-record');
      await page.waitForTimeout(2500);
      const [first] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => {
        const config = JSON.parse(window.__awcConfig);
        config.width = 720;
        config.height = 1280;
        window.__awcInject(JSON.stringify(config));
      })]);
      const firstVideo = inspectVideo(await first.path());
      check('size changed: the video so far is saved', firstVideo.codec === 'h264' && firstVideo.frames > 30 && !firstVideo.decodeErrors,
        JSON.stringify(firstVideo));
      check('size changed: recording continues (notice)', (await page.isVisible('#rec-status')) &&
        (await page.textContent('.toast')).includes('接着录到新文件'));
      await page.waitForTimeout(2500);
      await page.route('**/api/status', (route) => route.abort());
      const [second] = await Promise.all([
        page.waitForEvent('download', { timeout: 20000 }),
        page.evaluate(() => { window.__awcDrop = 'all'; }),
      ]);
      await page.waitForSelector('#login:not([hidden])', { timeout: 20000 });
      const secondVideo = inspectVideo(await second.path());
      check('phone gone: the recording is stopped and saved', secondVideo.codec === 'h264' && secondVideo.frames > 30 &&
        secondVideo.firstKey && !secondVideo.decodeErrors && second.suggestedFilename() !== first.suggestedFilename(), JSON.stringify(secondVideo));
      check('phone gone: told that the recording was saved', (await page.textContent('body')).includes('录像已停止并保存'));
      const firstSound = inspectAudio(await first.path());
      const secondSound = inspectAudio(await second.path());
      check('both files have the sound', firstSound.codec === 'aac' && secondSound.codec === 'aac' && !firstSound.decodeErrors &&
        !secondSound.decodeErrors && secondSound.start < 0.1, JSON.stringify([firstSound, secondSound]));
      check('no CSP violations or script errors (recording files)', problems.length === 0, problems.join(' | '));
      await page.unroute('**/api/status');
      await context.close();
    }

    // 10) Recording in compatibility mode (MJPEG): the browser records the picture.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'en-US', acceptDownloads: true });
      await context.addInitScript(() => { delete window.VideoDecoder; delete window.EncodedVideoChunk; });
      await loginWithCode(page, info.code);
      check('MJPEG recording test: picture', (await waitForPicture(page)) === 'mjpeg');
      const supported = await page.evaluate(() => typeof MediaRecorder === 'function');
      check('MJPEG: record button shown where the browser can record', (await page.isVisible('#btn-record')) === supported);
      if (supported) {
        const download = await record(page, 3000);
        const name = download.suggestedFilename();
        const video = inspectVideo(await download.path());
        console.log('      recorded:', name, JSON.stringify(video));
        check('MJPEG: recording saved as a video at the picture size', /^androidwebcam-.+\.(mp4|webm)$/.test(name) &&
          video.width === 640 && video.height === 360 && video.frames >= 10, name);
        check('MJPEG: recording decodes without errors', !video.decodeErrors, video.decodeErrors);
      }
      check('no CSP violations or script errors (MJPEG recording)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 11) Phone-sized viewer: every toolbar button stays on screen, also while recording.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN', viewport: { width: 360, height: 740 }, acceptDownloads: true });
      await loginWithCode(page, info.code);
      await waitForPicture(page);
      const buttonsOnScreen = () => page.evaluate(() => [...document.querySelectorAll('#toolbar button')]
        .filter((b) => { const r = b.getBoundingClientRect(); return r.width === 0 || r.left < 0 || r.right > innerWidth; }).map((b) => b.id));
      let off = await buttonsOnScreen();
      check('phone screen: all toolbar buttons visible', off.length === 0, off.join(' '));
      await page.waitForSelector('#battery:not([hidden])', { timeout: 10000 }).catch(() => {});
      const fits = await page.evaluate(() => {
        const b = document.getElementById('battery').getBoundingClientRect();
        const s = document.getElementById('stage').getBoundingClientRect();
        return b.width > 0 && b.left >= s.left && b.right <= s.right && b.top >= s.top && b.bottom <= s.bottom;
      });
      check('phone screen: the battery fits on the picture', fits);
      await page.waitForSelector('#zoom:not([hidden])', { timeout: 10000 }).catch(() => {});
      await page.waitForSelector('#focus:not([hidden])', { timeout: 10000 }).catch(() => {});
      const focusFits = () => page.evaluate(() => {
        const s = document.getElementById('stage').getBoundingClientRect();
        const zoom = document.getElementById('btn-zoom').getBoundingClientRect();
        return ['btn-focus', 'btn-focus-auto'].filter((id) => !document.getElementById(id).hidden).every((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return r.width >= 24 && r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom && r.right <= zoom.left;
        });
      });
      check('phone screen: the focus chip fits on the picture, clear of the zoom chip', await focusFits());
      await page.click('#btn-focus');
      check('phone screen: focus held', await waitForFocus(page, 'locked'));
      check('phone screen: "已锁定对焦" and "自动" fit on the picture, clear of the zoom chip', (await focusShown(page)).autoVisible && (await focusFits()));
      await page.screenshot({ path: `${outDir}/viewer-focus-phone.png` });
      await page.click('#btn-zoom');
      check('phone screen: the opened zoom controls do not overlap the focus chips', await page.evaluate(() => {
        const f = document.getElementById('focus');
        const z = document.querySelector('.zoom-controls').getBoundingClientRect();
        return f.getBoundingClientRect().width === 0 || f.getBoundingClientRect().right <= z.left;
      }));
      const zoomFits = await page.evaluate(() => {
        const s = document.getElementById('stage').getBoundingClientRect();
        return ['btn-zoom', 'zoom-out', 'zoom-slider', 'zoom-in'].every((id) => {
          const r = document.getElementById(id).getBoundingClientRect();
          return r.width >= 24 && r.left >= s.left && r.right <= s.right && r.top >= s.top && r.bottom <= s.bottom;
        });
      });
      check('phone screen: the zoom controls fit on the picture', zoomFits);
      await page.screenshot({ path: `${outDir}/viewer-zoom-phone.png` });
      await page.click('#btn-zoom');
      check('phone screen: the focus chips are back once the zoom controls close', (await focusShown(page)).visible);
      await page.click('#btn-focus-auto');
      check('phone screen: back to autofocus', await waitForFocus(page, 'auto'));
      await page.click('#btn-record');
      await page.waitForSelector('#rec-status:not([hidden])');
      off = await buttonsOnScreen();
      check('phone screen: all toolbar buttons visible while recording', off.length === 0, off.join(' '));
      await page.waitForTimeout(2000); // a recording is saved once it has its first keyframe
      await page.screenshot({ path: `${outDir}/viewer-recording-phone.png` });
      await Promise.all([page.waitForEvent('download'), page.click('#btn-record')]);
      check('no CSP violations or script errors (phone screen)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 12) Sound: the phone's microphone is played here (live H.264 viewers only) and can be muted.
    {
      const { context, page, problems } = await newPage(browser, { locale: 'zh-CN' });
      await context.addInitScript(countSound);
      await loginWithCode(page, info.code);
      check('sound test: live H.264 picture', (await waitForPicture(page)) === 'h264');
      await page.waitForSelector('#btn-sound:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => window.__awcSoundBlocks > 40, null, { timeout: 10000 }).catch(() => {});
      const playing = await page.evaluate(() => window.__awcSoundBlocks);
      check('sound plays after logging in', playing > 40, playing + ' blocks');
      check('sound button: on, in Chinese', (await page.getAttribute('#btn-sound', 'title')).includes('声音已打开') &&
        (await page.getAttribute('#btn-sound', 'aria-pressed')) === 'true');
      await page.click('#btn-sound');
      const mutedAt = await page.evaluate(() => window.__awcSoundBlocks);
      await page.waitForTimeout(1500);
      const afterMute = await page.evaluate(() => window.__awcSoundBlocks);
      check('mute: no more sound', afterMute === mutedAt && (await page.getAttribute('#btn-sound', 'title')).includes('声音已关闭'),
        `${afterMute - mutedAt} blocks while muted`);
      await page.click('#btn-sound');
      await page.waitForTimeout(1500);
      const again = (await page.evaluate(() => window.__awcSoundBlocks)) - afterMute;
      check('sound on again', again > 40, again + ' blocks');
      check('no CSP violations or script errors (sound)', problems.length === 0, problems.join(' | '));
      await context.close();
    }
  } finally {
    await browser.close();
  }

  // 13) Browsers play sound only after the viewer touched the page (autoplay policy). Opened without
  //     a click (like the QR link), the page says how to turn the sound on, and the first touch does.
  //     Checked through CDP, whose evaluations do not count as a touch (Playwright's do).
  const strict = await chromium.launch({ args: ['--autoplay-policy=document-user-activation-required'] });
  try {
    const { context, page, problems } = await newPage(strict, { locale: 'zh-CN' });
    await context.addInitScript(countSound);
    const cdp = await context.newCDPSession(page);
    const peek = async (expression) => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    const waitFor = async (expression, ms) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
        if (await peek(expression)) return true;
      }
      return false;
    };
    const login = await context.request.post(base + '/api/login', { headers: { Origin: base }, data: { code: info.code } });
    check('no touch: logged in without touching the page', login.ok(), 'status ' + login.status());
    await page.goto(base + '/');
    const ready = await waitFor("!document.getElementById('btn-sound').hidden && document.getElementById('canvas').width > 300", 20000);
    await new Promise((r) => setTimeout(r, 2500));
    const before = await peek('window.__awcSoundBlocks');
    const hint = await peek("[...document.querySelectorAll('.toast')].map((e) => e.textContent).join(' ')");
    const pressed = await peek("document.getElementById('btn-sound').getAttribute('aria-pressed')");
    check('no touch yet: no sound, the page says how to turn it on', ready && before === 0 && hint.includes('听到手机的声音') && pressed === 'false',
      `ready=${ready}, ${before} blocks, "${hint}", pressed=${pressed}`);
    await page.mouse.click(400, 300); // a touch of the picture
    const playing = await waitFor('window.__awcSoundBlocks > 40', 10000);
    check('the first touch turns the sound on', playing && (await peek("document.getElementById('btn-sound').getAttribute('aria-pressed')")) === 'true',
      (await peek('window.__awcSoundBlocks')) + ' blocks');
    check('no CSP violations or script errors (sound after a touch)', problems.length === 0, problems.join(' | '));
    await context.close();
  } finally {
    await strict.close();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
