// End-to-end test of the viewer inside LinkDock (the owner's multi-app page), against
// `./gradlew :core:devServer`, which lets https://dock.test embed it.
// Usage: node tools/embedded-e2e.cjs <port> <info.json written by devServer> <screenshot dir>
// Requires Playwright with Chromium (not part of the Gradle build).
//
// The pages of dock.test and evil.test are served by Playwright itself (no server needed). As in
// Safari, the viewer's session cookie never reaches an embedded viewer (cross-site frame), so it
// must log in with the token it keeps itself.
'use strict';
const { chromium } = require('playwright');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const [port, infoPath, outDir] = process.argv.slice(2);
const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
const base = `https://127.0.0.1:${port}`;
const results = [];

function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

/**
 * A page of [site] that embeds the viewer and records the messages it receives. [saves]: like
 * LinkDock 1.2.4 and newer, it answers that it saves files, and keeps what the viewer hands it
 * (window.saves: name, type, size and first bytes of each file). [records]: like LinkDock 1.3.0 and
 * newer, it also takes recordings piece by piece (window.recordings: id → { pieces, head, parts }).
 */
function dockPage(src, saves, records) {
  return `<!doctype html><meta charset="utf-8"><title>dock</title>
<style>body{margin:0;background:#111}iframe{border:0;width:960px;height:600px}</style>
<iframe id="app" src="${src}" allow="fullscreen; autoplay" referrerpolicy="origin"></iframe>
<script>
  window.messages = [];
  window.saves = [];
  window.recordings = {};
  const SAVES = ${saves ? 'true' : 'false'};
  const RECORDS = ${records ? 'true' : 'false'};
  /** The file so far, in base64: the head that came with piece [count] and all parts up to it. */
  window.recordingFile = async (id, count) => {
    const { pieces } = window.recordings[id];
    const upTo = pieces.slice(0, count || pieces.length);
    const file = new Blob([upTo[upTo.length - 1].head || '', ...upTo.map((p) => p.blob)]);
    return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.readAsDataURL(file); });
  };
  addEventListener('message', async (e) => {
    const data = e.data;
    window.messages.push({ origin: e.origin, data: data && data.type !== 'linkdock-app' ? { type: data.type } : data });
    if (SAVES && data && data.type === 'linkdock-app') e.source.postMessage({ type: 'linkdock-host', saves: true, ...(RECORDS ? { records: 1 } : {}) }, e.origin);
    if (data && data.type === 'linkdock-recording') {
      const r = (window.recordings[data.id] = window.recordings[data.id] || { origin: e.origin, app: data.app, name: data.name, mime: data.mime, pieces: [] });
      r.pieces.push({ seq: data.seq, last: data.last, seconds: data.seconds, head: data.head, blob: data.blob, at: Date.now() });
    }
    if (data && data.type === 'linkdock-save' && data.blob instanceof Blob) {
      const head = Array.from(new Uint8Array(await data.blob.slice(0, 12).arrayBuffer()));
      window.saves.push({ origin: e.origin, app: data.app, name: data.name, type: data.blob.type, size: data.blob.size, head });
    }
  });
</script>`;
}

async function newContext(browser, options = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1000, height: 640 }, ...options });
  // Chrome asks before a public site may reach the local network (Safari does not): allow it here.
  await context.grantPermissions(['local-network-access']).catch(() => {});
  const problems = [];
  for (const site of ['https://dock.test', 'https://evil.test']) {
    await context.route(site + '/**', (route) => route.fulfill({
      contentType: 'text/html',
      body: dockPage(base + '/', /^\/(saves|records)$/.test(new URL(route.request().url()).pathname), new URL(route.request().url()).pathname === '/records'),
    }));
  }
  context.on('page', (page) => {
    page.on('console', (m) => { if (/Content Security Policy|Refused to|Uncaught/i.test(m.text())) problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  });
  return { context, problems };
}

async function appFrame(page) {
  const handle = await page.waitForSelector('#app');
  for (let i = 0; i < 100; i++) {
    const frame = await handle.contentFrame();
    if (frame && frame.url().startsWith(base)) return frame;
    await page.waitForTimeout(100);
  }
  return null;
}

async function waitForPicture(frame) {
  const handle = await frame.waitForFunction(() => {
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

async function messages(page) {
  return page.evaluate(() => window.messages.filter((m) => m.data && m.data.type === 'linkdock-app'));
}

/** Logs in inside the dock page [page] and waits for the H.264 picture; returns the viewer's frame. */
async function loginInDock(page) {
  const frame = await appFrame(page);
  await frame.waitForSelector('#login:not([hidden])', { timeout: 10000 });
  await frame.fill('#code', info.code);
  await frame.click('#btn-connect');
  await frame.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
  return (await waitForPicture(frame)) === 'h264' ? frame : null;
}

/** What the dock page got of its recordings: id → name, type and pieces (sizes instead of data). */
async function recordings(page) {
  return page.evaluate(() => Object.entries(window.recordings).map(([id, r]) => ({
    id, ...r, pieces: r.pieces.map((p) => ({ seq: p.seq, last: p.last, seconds: p.seconds, at: p.at, bytes: p.blob.size, head: p.head ? p.head.size : 0 })),
  })));
}

/** Writes the recording [id] as the dock page has it after [count] pieces and decodes all of it. */
async function inspectRecording(page, id, count, file) {
  fs.writeFileSync(file, Buffer.from(await page.evaluate(([i, n]) => window.recordingFile(i, n), [id, count]), 'base64'));
  const frames = (stream) => {
    const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', stream, '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return { times: r.stdout.split('\n').map((line) => parseFloat(line)).filter((n) => !Number.isNaN(n)), errors: r.stderr.trim() || (r.status ? 'exit ' + r.status : '') };
  };
  const video = frames('v:0');
  const sound = frames('a:0');
  const gap = Math.max(0, ...video.times.slice(1).map((time, i) => time - video.times[i]));
  return {
    bytes: fs.statSync(file).size, frames: video.times.length, seconds: video.times.at(-1) || 0, gap,
    soundSeconds: sound.times.at(-1) || 0, errors: video.errors || sound.errors,
    format: execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim(),
  };
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const isFtyp = (head) => String.fromCharCode(...head.slice(4, 8)) === 'ftyp';

(async () => {
  const browser = await chromium.launch();
  try {
    // 1. Log in inside the dock page with the access code; the picture plays.
    {
      const { context, problems } = await newContext(browser);
      const page = await context.newPage();
      await page.goto('https://dock.test/');
      const frame = await appFrame(page);
      check('dock.test may embed the viewer', !!frame);
      await frame.waitForSelector('#login:not([hidden])', { timeout: 10000 });
      await page.waitForFunction(() => window.messages.some((m) => m.data && m.data.state === 'login'), null, { timeout: 5000 });
      const login = (await messages(page)).find((m) => m.data.state === 'login');
      check('the viewer tells the dock it waits for the access code', login && login.origin === base && login.data.app === 'androidwebcam',
        JSON.stringify(login));

      // The premise: the normal cookie login does not survive in a cross-site frame.
      const cookieLogin = await frame.evaluate(async (code) => {
        const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), credentials: 'same-origin' });
        const s = await fetch('/api/status', { credentials: 'same-origin' });
        return [r.status, s.status];
      }, info.code);
      check('a session cookie is useless inside the dock page', cookieLogin[0] === 204 && cookieLogin[1] === 401, JSON.stringify(cookieLogin));

      await frame.fill('#code', info.code);
      await frame.click('#btn-connect');
      await frame.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      const mode = await waitForPicture(frame);
      check('embedded viewer shows the H.264 picture', mode === 'h264', mode);
      // The flashlight button works with the page's own token too (no cookie inside the dock page).
      await frame.waitForSelector('#btn-torch:not([hidden])', { timeout: 10000 }).catch(() => {});
      await frame.click('#btn-torch');
      const lit = await frame.waitForFunction(() => document.getElementById('btn-torch').getAttribute('aria-pressed') === 'true', null, { timeout: 5000 })
        .then(() => true, () => false);
      await frame.click('#btn-torch');
      const dark = await frame.waitForFunction(() => document.getElementById('btn-torch').getAttribute('aria-pressed') === 'false' &&
        !document.getElementById('btn-torch').disabled, null, { timeout: 5000 }).then(() => true, () => false);
      check('embedded viewer switches the phone\'s flashlight on and off', lit && dark);
      // The zoom too.
      const label = (want) => frame.waitForFunction((w) => document.getElementById('btn-zoom').textContent === w &&
        !document.getElementById('zoom').hidden, want, { timeout: 5000 }).then(() => true, () => false);
      const zoomShown = await label('1\u00D7');
      await frame.click('#btn-zoom');
      await frame.click('#zoom-in');
      const zoomedIn = await label('1.5\u00D7');
      let phoneZoom = null;
      for (const end = Date.now() + 5000; phoneZoom !== 1.5 && Date.now() < end; await page.waitForTimeout(200)) {
        phoneZoom = await frame.evaluate(async () => (await (await fetch('/api/status', { headers: { 'X-AWC-Session': sessionStorage.getItem('awc-session') } })).json()).zoom.ratio);
      }
      await frame.click('#zoom-out');
      check('embedded viewer zooms the phone\'s camera', zoomShown && zoomedIn && phoneZoom === 1.5 && (await label('1\u00D7')), String(phoneZoom));
      await page.waitForFunction(() => window.messages.some((m) => m.data && m.data.state === 'live'), null, { timeout: 5000 });
      check('the viewer tells the dock it is live', true);
      const stored = await frame.evaluate(() => sessionStorage.getItem('awc-session'));
      check('the token stays in this tab only (sessionStorage)', typeof stored === 'string' && stored.length === 43);
      // A dock page that does not say it saves files (LinkDock before 1.2.4): the snapshot is a
      // download, as in a browser tab. A message from anywhere but the dock page changes nothing.
      await frame.evaluate(() => window.postMessage({ type: 'linkdock-host', saves: true }, '*'));
      const snap = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), frame.click('#btn-snapshot')])
        .then(([d]) => d.suggestedFilename(), () => '');
      check('without LinkDock\'s answer the snapshot is downloaded as before', /^androidwebcam-.+\.png$/.test(snap) &&
        (await page.evaluate(() => window.saves.length)) === 0, snap);
      const cookies = await context.cookies(base);
      check('no cookie was kept for the embedded viewer', cookies.length === 0, JSON.stringify(cookies.map((c) => c.name)));
      if (outDir) await page.screenshot({ path: path.join(outDir, 'embedded-viewer.png') });

      // The dock reloads the app (as LinkDock's "retry" does): still logged in, picture again.
      await page.evaluate(() => { const f = document.getElementById('app'); f.src = f.src; });
      await page.waitForTimeout(500);
      const again = await appFrame(page);
      await again.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      check('after a reload the embedded viewer is still logged in', (await waitForPicture(again)) === 'h264');

      // Logging out ends the token.
      await again.click('#btn-logout');
      await again.waitForSelector('#login:not([hidden])', { timeout: 10000 });
      const afterLogout = await again.evaluate(async (token) => (await fetch('/api/status', { headers: { 'X-AWC-Session': token } })).status, stored);
      check('logout ends the embedded session', afterLogout === 401, String(afterLogout));
      check('no CSP violations or script errors in the dock page', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 2. Compatibility mode (no WebSocket): MJPEG with the token in the query string.
    {
      const { context } = await newContext(browser);
      await context.addInitScript(() => { window.WebSocket = function () { throw new Error('blocked for the test'); }; });
      const page = await context.newPage();
      await page.goto('https://dock.test/');
      const frame = await appFrame(page);
      await frame.waitForSelector('#login:not([hidden])', { timeout: 10000 });
      await frame.fill('#code', info.code);
      await frame.click('#btn-connect');
      await frame.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      check('embedded viewer falls back to MJPEG', (await waitForPicture(frame)) === 'mjpeg');
      await context.close();
    }

    // 3. Any other site is refused (frame-ancestors).
    {
      const { context } = await newContext(browser);
      const page = await context.newPage();
      const blocked = [];
      page.on('console', (m) => { if (/frame-ancestors|Refused to frame/i.test(m.text())) blocked.push(m.text()); });
      await page.goto('https://evil.test/');
      await page.waitForTimeout(2500);
      const frameHandle = await page.$('#app');
      const frame = await frameHandle.contentFrame();
      const loaded = frame ? await frame.evaluate(() => !!document.getElementById('login')).catch(() => false) : false;
      check('another site cannot embed the viewer', !loaded && (await messages(page)).length === 0, blocked[0] || '');
      await context.close();
    }

    // 4. A dock page that saves files (LinkDock 1.2.4 and newer): snapshots and recordings go to it
    //    (iPhone/iPad home-screen apps cannot download from an embedded page), not to downloads.
    {
      const { context, problems } = await newContext(browser);
      const page = await context.newPage();
      const downloads = [];
      page.on('download', (d) => downloads.push(d.suggestedFilename()));
      await page.goto('https://dock.test/saves');
      const frame = await loginInDock(page);
      check('in a dock that saves files: H.264 picture', !!frame);
      await frame.click('#btn-snapshot');
      await page.waitForFunction(() => window.saves.length >= 1, null, { timeout: 10000 }).catch(() => {});
      const [shot] = await page.evaluate(() => window.saves);
      check('the snapshot is handed to the dock as a PNG file', shot && shot.origin === base && shot.app === 'androidwebcam' &&
        /^androidwebcam-.+\.png$/.test(shot.name) && shot.type === 'image/png' && shot.size > 10000 &&
        PNG_SIGNATURE.every((b, i) => shot.head[i] === b), JSON.stringify(shot));

      await frame.click('#btn-record');
      await frame.waitForSelector('#rec-status:not([hidden])');
      await page.waitForTimeout(2500);
      await frame.click('#btn-record');
      await page.waitForFunction(() => window.saves.length >= 2, null, { timeout: 10000 }).catch(() => {});
      const video = (await page.evaluate(() => window.saves))[1];
      check('the recording is handed to the dock as an MP4 file', video && video.origin === base &&
        /^androidwebcam-.+\.mp4$/.test(video.name) && video.type === 'video/mp4' && video.size > 100000 && isFtyp(video.head),
        JSON.stringify(video));
      const toastText = await frame.textContent('.toast').catch(() => '');
      check('the viewer says LinkDock saves the recording', toastText.includes('LinkDock'), toastText);
      check('nothing was downloaded inside the dock that saves files', downloads.length === 0, downloads.join(' '));
      check('no CSP violations or script errors (dock that saves files)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 5. A dock page that keeps recordings (LinkDock 1.3.0 and newer): the recording goes to it piece
    //    by piece while it is made, so nothing is lost when the viewer ends without warning. After
    //    every piece the dock has a complete, playable file.
    {
      const { context, problems } = await newContext(browser);
      const page = await context.newPage();
      const downloads = [];
      page.on('download', (d) => downloads.push(d.suggestedFilename()));
      await page.goto('https://dock.test/records');
      const frame = await loginInDock(page);
      check('in a dock that keeps recordings: H.264 picture', !!frame);
      await frame.click('#btn-record');
      await page.waitForFunction(() => Object.values(window.recordings)[0]?.pieces.length >= 2, null, { timeout: 30000 }).catch(() => {});
      // The page goes to the background (device locked, other app): what there is goes to the dock at once.
      const before = (await recordings(page))[0].pieces.length;
      await page.waitForTimeout(1500);
      await frame.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.visibilityState;
      });
      await page.waitForTimeout(300);
      const hidden = (await recordings(page))[0].pieces;
      check('page in the background: the dock gets what was recorded so far at once', hidden.length === before + 1 && hidden.at(-1).last === '', JSON.stringify(hidden));
      await page.waitForTimeout(1500);
      await frame.click('#btn-record');
      await page.waitForFunction(() => Object.values(window.recordings)[0].pieces.at(-1).last === 'end', null, { timeout: 10000 }).catch(() => {});
      const [first] = await recordings(page);
      check('the dock gets the recording in pieces while it is made', first && first.origin === base && first.app === 'androidwebcam' &&
        /^androidwebcam-.+\.mp4$/.test(first.name) && first.mime === 'video/mp4' && first.pieces.length >= 4 &&
        first.pieces.every((p, i) => p.seq === i && p.head > 0 && p.last === (i === first.pieces.length - 1 ? 'end' : '')), JSON.stringify(first && first.pieces));
      check('about every 3 seconds', first.pieces[1].at - first.pieces[0].at >= 2900 && first.pieces[1].at - first.pieces[0].at < 6000,
        `${first.pieces[1].at - first.pieces[0].at} ms`);
      for (let count = 1; count <= first.pieces.length; count++) {
        const video = await inspectRecording(page, first.id, count, path.join(outDir, `kept-${count}.mp4`));
        const lasts = count === first.pieces.length;
        check(`the dock's file after piece ${count}${lasts ? ' (complete)' : ''} plays without gaps or errors`, !video.errors && /mp4/.test(video.format) &&
          video.frames > 30 * count && video.gap < 0.1 && Math.abs(video.soundSeconds - video.seconds) < 0.4, JSON.stringify(video));
      }
      const toastText = await frame.textContent('.toast').catch(() => '');
      check('the viewer says LinkDock saves the recording (kept in pieces)', toastText.includes('录像已交给 LinkDock 保存') || /LinkDock/.test(toastText), toastText);
      check('no second copy and no download', downloads.length === 0 && (await page.evaluate(() => window.saves.length)) === 0, downloads.join(' '));

      // Closed while recording: the dock keeps everything up to a few seconds before.
      await frame.click('#btn-record');
      await page.waitForFunction(() => Object.values(window.recordings)[1]?.pieces.length >= 1, null, { timeout: 15000 }).catch(() => {});
      await page.evaluate(() => document.getElementById('app').remove());
      const second = (await recordings(page))[1];
      const cut = second && await inspectRecording(page, second.id, 0, path.join(outDir, 'kept-closed.mp4'));
      check('viewer closed while recording: the dock has a playable file', cut && !cut.errors && cut.frames > 60, JSON.stringify(cut));
      check('no CSP violations or script errors (dock that keeps recordings)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 6. The same in compatibility mode (MJPEG, recorded by the browser): pieces of one file.
    {
      const { context, problems } = await newContext(browser);
      await context.addInitScript(() => { delete window.VideoDecoder; });
      const page = await context.newPage();
      await page.goto('https://dock.test/records');
      const frame = await appFrame(page);
      await frame.waitForSelector('#login:not([hidden])', { timeout: 10000 });
      await frame.fill('#code', info.code);
      await frame.click('#btn-connect');
      await frame.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      check('in a dock that keeps recordings: MJPEG picture', (await waitForPicture(frame)) === 'mjpeg');
      if (await frame.isVisible('#btn-record')) {
        await frame.click('#btn-record');
        await page.waitForFunction(() => Object.values(window.recordings)[0]?.pieces.length >= 1, null, { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(1200);
        await frame.click('#btn-record');
        await page.waitForFunction(() => Object.values(window.recordings)[0]?.pieces.at(-1).last === 'end', null, { timeout: 10000 }).catch(() => {});
        const [r] = await recordings(page);
        const video = r && await inspectRecording(page, r.id, 0, path.join(outDir, 'kept-mjpeg'));
        check('MJPEG: the dock gets the recording in pieces that make one playable file', r && r.pieces.length >= 2 && !video.errors && video.frames > 30,
          JSON.stringify({ name: r && r.name, pieces: r && r.pieces, video }));
      }
      check('no CSP violations or script errors (MJPEG, dock that keeps recordings)', problems.length === 0, problems.join(' | '));
      await context.close();
    }

    // 7. LinkDock's Android app opens the viewer directly and puts linkdockRecorder into the page.
    {
      const { context, problems } = await newContext(browser);
      await context.addInitScript(() => {
        window.recordings = {};
        window.recordingFile = async (id) => {
          const { pieces } = window.recordings[id];
          const file = new Blob([pieces.at(-1).head, ...pieces.map((p) => p.blob)]);
          return new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.readAsDataURL(file); });
        };
        window.linkdockRecorder = { keep: (m) => { (window.recordings[m.id] = window.recordings[m.id] || { name: m.name, pieces: [] }).pieces.push({ ...m, at: Date.now() }); } };
      });
      const page = await context.newPage();
      const downloads = [];
      page.on('download', (d) => downloads.push(d.suggestedFilename()));
      await page.goto(base + '/');
      await page.waitForSelector('#login:not([hidden])', { timeout: 10000 });
      await page.fill('#code', info.code);
      await page.click('#btn-connect');
      await page.waitForSelector('#viewer:not([hidden])', { timeout: 10000 });
      check('in LinkDock\'s Android app: H.264 picture', (await waitForPicture(page)) === 'h264');
      await page.click('#btn-record');
      await page.waitForFunction(() => Object.values(window.recordings)[0]?.pieces.length >= 1, null, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1000);
      await page.click('#btn-record');
      const [r] = await recordings(page);
      const video = r && await inspectRecording(page, r.id, 0, path.join(outDir, 'kept-app.mp4'));
      check('the app gets the recording in pieces while it is made', r && r.pieces.length >= 2 && r.pieces.at(-1).last === 'end' && !video.errors && video.frames > 90 &&
        downloads.length === 0, JSON.stringify({ pieces: r && r.pieces, video, downloads }));
      check('no CSP violations or script errors (Android app)', problems.length === 0, problems.join(' | '));
      await context.close();
    }
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} embedded checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
