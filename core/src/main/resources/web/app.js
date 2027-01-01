'use strict';
// Android WebCam viewer. No external resources, no inline code (strict CSP), no storage
// (except inside LinkDock: the session token, for this tab only; see below).
(function () {
  const zh = (navigator.language || '').toLowerCase().startsWith('zh');
  const STRINGS = {
    en: {
      loginHint: 'Enter the access code shown on the phone.',
      connect: 'Connect',
      secureNote: 'Encrypted with TLS 1.3 inside your local network. Nothing is uploaded anywhere.',
      live: 'LIVE',
      snapshot: 'Snapshot (saved only on this device)',
      record: 'Record video (saved only on this device)',
      recordStop: 'Stop recording and save the video',
      recording: 'REC',
      recordSaved: 'Video saved on this device (in the browser\'s downloads).',
      recordEmpty: 'The recording was too short: nothing was saved.',
      recordNoPicture: 'No picture yet: start recording once the picture is there.',
      recordUnsupported: 'This browser cannot record video in compatibility mode. Use a current Chrome, Edge, Safari or Firefox.',
      recordNextFile: 'Video saved; recording continues in a new file ({n}).',
      recordNewSize: 'the picture changed its size, e.g. the phone was turned',
      recordLarge: 'the file reached its maximum size',
      recordEnded: 'Disconnected: the recording was stopped and saved on this device.',
      recordNewSound: 'the phone\'s sound changed its format',
      recordSavedDock: 'Video handed to LinkDock to save.',
      recordNextFileDock: 'Video handed to LinkDock to save; recording continues in a new file ({n}).',
      recordEndedDock: 'Disconnected: the recording was stopped and handed to LinkDock to save.',
      soundOn: 'Sound on (tap to mute)',
      soundOff: 'Sound off (tap to hear the phone)',
      soundTap: 'Tap 🔇 to hear the phone\'s sound.',
      soundUnsupported: 'This browser cannot play the phone\'s sound (recordings still include it).',
      soundCompat: 'No sound in compatibility mode (MJPEG).',
      battery: 'Phone battery {n}%',
      batteryTitle: 'Battery of the streaming phone: {n}%',
      batteryCharging: 'Battery of the streaming phone: {n}%, charging',
      torchOff: 'Turn on the phone\'s flashlight',
      torchOn: 'Flashlight on (tap to turn it off)',
      torchFailed: 'The phone\'s flashlight could not be switched. Try again.',
      zoomChip: 'Zoom {n} (tap to adjust)',
      zoomOut: 'Zoom out',
      zoomIn: 'Zoom in',
      zoomSlider: 'Zoom',
      zoomFailed: 'The phone\'s zoom could not be changed. Try again.',
      focusButton: 'Focus',
      focusFocusing: 'Focusing…',
      focusLocked: 'Focus held',
      focusAutoTitle: 'The camera focuses by itself. Tap to focus on the middle of the picture and hold that focus.',
      focusLockedTitle: 'Focus held (the camera no longer refocuses by itself). Tap to focus on the middle again.',
      focusFocusingTitle: 'The camera is focusing on the middle of the picture.',
      focusAuto: 'Auto',
      focusAutoButtonTitle: 'Back to autofocus (the camera refocuses by itself)',
      focusFailed: 'The phone\'s focus could not be changed. Try again.',
      fullscreen: 'Fullscreen',
      logout: 'Disconnect',
      invalid: 'Wrong code. {n} attempt(s) left before a temporary lock.',
      locked: 'Too many attempts. Try again in {n} s.',
      busy: 'The maximum number of viewers is connected. Retrying…',
      connecting: 'Connecting…',
      waiting: 'Waiting for video…',
      reconnecting: 'Connection lost. Reconnecting…',
      signalLost: 'Signal lost: the phone is disconnected. Make sure the phone is streaming, then reconnect with the new access code shown on the phone.',
      noPicture: 'No picture from the phone right now (the camera may be in use by another app). Waiting…',
      sessionEnded: 'Session ended. Enter the current access code again.',
      pairingFailed: 'This QR link was already used or has expired. Enter the access code instead.',
      compat: 'This browser cannot decode H.264 here, switched to compatibility mode (MJPEG).',
      error: 'Error {n}',
      network: 'Cannot reach the phone. Check that you are on the same network.',
      aiOpen: 'Let an AI see the picture',
      close: 'Close',
      copy: 'Copy',
      copied: 'Copied',
      copyManually: 'Select the text and copy it manually.',
      aiTitle: 'Let an AI see the picture',
      aiIntro: 'AI agents on this computer that can run commands (Codex, Claude Code, Cursor, Antigravity, Kimi and others) can take a current picture from the phone whenever you ask them. No installation needed: they use curl.',
      aiStepKey: 'Create an access key for this computer. It works only from this computer, only for single pictures, and keeps working after streaming restarts until you revoke it on the phone. Creating a new key replaces the old one.',
      aiCreateKey: 'Create key',
      aiKeyCreated: 'Key created.',
      aiStepAgent: 'Copy these instructions to your agent: paste them into the chat, or into its standing instructions (AGENTS.md, CLAUDE.md, Cursor rules, …). Then ask, for example: "What does the camera see right now?"',
      aiNoKeyYet: '(Create a key first.)',
      aiNoteVision: 'The agent\'s model must be able to look at images. The built-in curl of Windows 10 does not support TLS 1.3: use Windows 11, or the Node.js command below.',
      aiMcpTitle: 'AI apps that cannot run commands (MCP, e.g. Claude Desktop), or Windows 10',
      aiStep1: 'Download the connection tool (needs Node.js 18 or newer, nothing else):',
      aiStepDesktop: 'Claude Desktop: Settings → Developer → Edit Config. Add this to claude_desktop_config.json (if it already has "mcpServers", add only the "android-webcam" entry) and correct the path to awc-ai.mjs:',
      aiStepNode: 'On Windows 10, agents can run this instead of curl (it prints the path of the saved picture; correct the path to awc-ai.mjs):',
      aiPrivacy: 'The phone itself never uploads anything. Only this computer can use the key; it never opens the live stream; at most one picture per second; the phone lists every picture taken and can revoke AI access at any time ("disconnect all" also revokes it). The pictures are sent to the AI service your agent uses.',
      aiPath: 'full path of awc-ai.mjs',
      aiCloud: 'Cloud AI agents (not in this network, e.g. Claude Code on the web) are set up on the phone itself, for security: Android WebCam app → "Cloud AI access".',
      agentTitle: 'Phone camera (Android WebCam)',
      agentWhen: 'When I ask about the camera or what it sees, take a new picture with this command and then look at the saved image file:',
      agentWindowsShell: '(PowerShell syntax. In cmd use %TEMP%\\awc-camera.jpg, in Git Bash /tmp/awc-camera.jpg.)',
      agentNotes: [
        'Each run takes a new picture from the phone\'s rear camera (not mirrored); at most one picture per second.',
        '-k only skips the certificate authority check: --pinnedpubkey still requires exactly this phone\'s key.',
        'Keep the picture in the temporary folder: never copy it into a project or commit it.',
        'If it fails: cannot connect = the phone is not streaming, not in the same network, or its address changed; HTTP 401 = the key was revoked on the phone or this computer\'s address changed (ask me to create a new key in the viewer page); HTTP 503 = no picture right now, retry in a few seconds.',
      ],
    },
    zh: {
      loginHint: '请输入手机上显示的访问码。',
      connect: '连接',
      secureNote: '仅在局域网内通过 TLS 1.3 加密传输，画面不会上传到任何地方。',
      live: '直播中',
      snapshot: '截图（只保存在本设备）',
      record: '录像（只保存在本设备）',
      recordStop: '停止录像并保存',
      recording: '录像中',
      recordSaved: '录像已保存到这台设备（浏览器的“下载”里）。',
      recordEmpty: '录像太短，没有保存。',
      recordNoPicture: '还没有画面，等画面出来后再开始录像。',
      recordUnsupported: '此浏览器在兼容模式下不能录像，请使用新版 Chrome、Edge、Safari 或 Firefox。',
      recordNextFile: '录像已保存，接着录到新文件里（{n}）。',
      recordNewSize: '画面尺寸变了，例如手机转了方向',
      recordLarge: '文件已达到大小上限',
      recordEnded: '连接已断开，录像已停止并保存到这台设备。',
      recordNewSound: '手机的声音格式变了',
      recordSavedDock: '录像已交给 LinkDock 保存。',
      recordNextFileDock: '录像已交给 LinkDock 保存，接着录到新文件里（{n}）。',
      recordEndedDock: '连接已断开，录像已停止并交给 LinkDock 保存。',
      soundOn: '声音已打开（点一下静音）',
      soundOff: '声音已关闭（点一下听手机的声音）',
      soundTap: '点 🔇 就能听到手机的声音。',
      soundUnsupported: '这个浏览器不能播放手机的声音（录像里仍然有声音）。',
      soundCompat: '兼容模式（MJPEG）没有声音。',
      battery: '手机电量 {n}%',
      batteryTitle: '推流手机的电量：{n}%',
      batteryCharging: '推流手机的电量：{n}%，正在充电',
      torchOff: '打开手机闪光灯',
      torchOn: '闪光灯已打开（点一下关闭）',
      torchFailed: '没能开关手机的闪光灯，请再试一次。',
      zoomChip: '缩放 {n}（点一下调整）',
      zoomOut: '缩小',
      zoomIn: '放大',
      zoomSlider: '缩放',
      zoomFailed: '没能调整手机的缩放，请再试一次。',
      focusButton: '对焦',
      focusFocusing: '对焦中…',
      focusLocked: '已锁定对焦',
      focusAutoTitle: '摄像头正在自动对焦。点一下对准画面中间重新对焦，并锁定在那里。',
      focusLockedTitle: '对焦已锁定（摄像头不会再自己调焦）。点一下对准画面中间重新对焦。',
      focusFocusingTitle: '摄像头正在对准画面中间对焦。',
      focusAuto: '自动',
      focusAutoButtonTitle: '恢复自动对焦（摄像头会自己调焦）',
      focusFailed: '没能调整手机的对焦，请再试一次。',
      fullscreen: '全屏',
      logout: '断开连接',
      invalid: '访问码错误，再错 {n} 次将被暂时锁定。',
      locked: '尝试次数过多，请 {n} 秒后再试。',
      busy: '观看人数已达上限，正在重试…',
      connecting: '正在连接…',
      waiting: '正在等待画面…',
      reconnecting: '连接中断，正在重连…',
      signalLost: '信号已断开，需要重新连接。请确认手机正在推流，然后输入手机上显示的新访问码。',
      noPicture: '手机暂时没有画面（摄像头可能被其他应用占用），正在等待…',
      sessionEnded: '会话已结束，请重新输入当前访问码。',
      pairingFailed: '此二维码链接已使用或已过期，请改为输入访问码。',
      compat: '此浏览器无法在这里解码 H.264，已切换为兼容模式（MJPEG）。',
      error: '错误 {n}',
      network: '无法连接到手机，请确认与手机处于同一网络。',
      aiOpen: '让 AI 看到画面',
      close: '关闭',
      copy: '复制',
      copied: '已复制',
      copyManually: '请选中文字后手动复制。',
      aiTitle: '让 AI 看到画面',
      aiIntro: '这台电脑上能运行命令的 AI agent（Codex、Claude Code、Cursor、Antigravity、Kimi 等）可以在你提问时，从手机取一张当前画面来看。不需要安装任何东西，它们用系统自带的 curl。',
      aiStepKey: '为这台电脑生成访问密钥。密钥只能在这台电脑上使用、只能取单张画面，手机重新推流后仍然有效，直到你在手机上撤销。重新生成会替换旧密钥。',
      aiCreateKey: '生成密钥',
      aiKeyCreated: '密钥已生成。',
      aiStepAgent: '把下面这段说明交给你的 agent：直接粘贴到对话里，或者放进它的长期说明（AGENTS.md、CLAUDE.md、Cursor Rules 等）。之后直接问，例如“摄像头现在拍到了什么？”',
      aiNoKeyYet: '（请先生成密钥）',
      aiNoteVision: '前提是 agent 用的模型能看图片。Windows 10 自带的 curl 不支持 TLS 1.3：请用 Windows 11，或者用下面的 Node.js 命令。',
      aiMcpTitle: '不能运行命令的 AI 应用（MCP，例如 Claude 桌面版），或 Windows 10',
      aiStep1: '下载连接工具（需要 Node.js 18 或更新版本，不需要其他软件）：',
      aiStepDesktop: 'Claude 桌面版：设置 → 开发者 → 编辑配置，把下面内容加入 claude_desktop_config.json（文件里已有 "mcpServers" 时，只加入 "android-webcam" 这一段），并改成 awc-ai.mjs 实际保存的路径：',
      aiStepNode: 'Windows 10 上的 agent 可以用这条命令代替 curl（会输出保存的图片路径；同样改成 awc-ai.mjs 的实际路径）：',
      aiPrivacy: '手机本身不会上传任何东西。密钥只有这台电脑能用，永远打不开实时画面，每秒最多取 1 张；手机上会记录每一次取画面，并可随时撤销 AI 访问（“断开所有观看者”也会撤销）。画面会发送给你的 agent 所使用的 AI 服务。',
      aiPath: 'awc-ai.mjs 的完整路径',
      aiCloud: '云端 AI agent（不在这个网络里，例如 Claude Code 网页版）出于安全考虑只能在手机上设置：Android WebCam App →“云端 AI 访问”。',
      agentTitle: '手机摄像头（Android WebCam）',
      agentWhen: '当我问到摄像头或它拍到了什么时，用下面的命令拍一张新画面，然后查看保存的图片文件：',
      agentWindowsShell: '（这是 PowerShell 写法；cmd 里改成 %TEMP%\\awc-camera.jpg，Git Bash 里改成 /tmp/awc-camera.jpg。）',
      agentNotes: [
        '每次运行都会拍一张新画面（手机后置摄像头，没有镜像）；每秒最多 1 张。',
        '-k 只是跳过证书机构校验，--pinnedpubkey 仍然严格核对这台手机的公钥。',
        '图片只放在临时目录，不要复制进项目或提交到仓库。',
        '失败时：连不上 = 手机没在推流、不在同一网络或地址变了；HTTP 401 = 密钥已在手机上撤销或这台电脑的地址变了（请让我在观看页面重新生成）；HTTP 503 = 手机暂时没有画面，几秒后重试。',
      ],
    },
  };
  const L = zh ? STRINGS.zh : STRINGS.en;
  const t = (key, n) => (L[key] || key).replace('{n}', n === undefined ? '' : String(n));
  const $ = (id) => document.getElementById(id);

  let ws = null;
  let decoder = null;
  let decoderConfig = null;
  let configGeneration = 0;
  let waitingKey = true;
  let retry = 0;
  let stopped = true;
  let pingTimer = null;
  let mode = null;
  let decodeErrors = [];
  let wsOpenFailures = 0;
  let frames = 0;
  let bytes = 0;
  let wakeLock = null;
  let ctx = null;
  let lastConfig = null; // the phone's latest decoder configuration (H.264), also used by recordings
  let recording = null; // see "recording" below
  let audioConfig = null; // the phone's sound (AAC), if it sends any: played here and recorded with the picture
  let audioDecoder = null;
  let audioGeneration = 0;
  let audioCtx = null;
  let audioMuted = false; // this viewer turned the sound off
  let audioPlayable = true; // false: this browser cannot decode the sound
  let audioPlayHead = 0;
  let audioHintShown = false;
  const BATTERY_LOW = 20; // percent: shown in red unless charging
  let torchOn = null; // the phone's flashlight: true / false, null = none (no button)
  let torchBusy = false; // a switch request is on its way
  let torchSwitchedAt = 0; // when this viewer last switched it (older status answers are outdated)
  let zoom = null; // the camera's zoom { min, max, ratio }, null = it cannot zoom (no zoom control)
  let zoomBusy = false; // a zoom request is on its way
  let zoomWanted = null; // the ratio to send once the request on its way is answered
  let zoomDragging = false; // this viewer is moving the slider
  let zoomChangedAt = 0; // when this viewer last changed it (older status answers are outdated)
  let focusMode = null; // the camera's focus: 'auto' / 'focusing' / 'locked', null = it cannot focus (no buttons)
  let focusBusy = false; // a focus request is on its way
  let focusChangedAt = 0; // when this viewer last changed it (older status answers are outdated)
  const ZOOM_STOPS = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30, 50, 100]; // the − and + buttons go from stop to stop

  // Liveness. The phone answers every ping (H.264) or status request (MJPEG); without an answer for
  // SIGNAL_TIMEOUT_MS it is gone (Wi-Fi lost, streaming stopped, app ended): a phone that vanishes from
  // the network does not close its connections, so waiting for the browser to notice would leave the
  // last picture on screen as if it were live. The viewer says so instead, and asks for the new code.
  const PING_INTERVAL_MS = 2000;
  const SIGNAL_TIMEOUT_MS = 6000;
  const PICTURE_STALL_MS = 3000;
  const REQUEST_TIMEOUT_MS = 4000;
  const PROBE_INTERVAL_MS = 3000;
  let lastHeard = 0; // last answer from the phone
  let lastPicture = 0; // last decoded H.264 picture (0: none yet on this connection)
  let lastStatusCheck = 0;
  let statusInFlight = false;
  let lastTick = 0;
  let probeTimer = null;
  let probing = false;
  let viewerGeneration = 0;

  function applyI18n() {
    document.documentElement.lang = zh ? 'zh-CN' : 'en';
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.title = t(el.dataset.i18nTitle);
      el.setAttribute('aria-label', el.title);
    });
  }

  function toast(text) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  }

  // ------------------------------------------------------------- inside LinkDock

  // LinkDock (the owner's app that shows several LAN apps side by side) may show this page inside
  // its own page; the phone allows only LinkDock to do so. Safari keeps no cookies for an embedded
  // page, so there the page keeps its session token itself (sessionStorage: this tab only) and sends
  // it in a header. It also tells LinkDock that it loaded: LinkDock cannot see a failed load.
  // Snapshots and recordings: a download started inside an embedded page often goes nowhere (iPhone
  // and iPad home-screen apps), so when LinkDock says it can save files, this page hands them to
  // LinkDock's page on this device (postMessage to LinkDock's address only) instead of downloading.
  const EMBEDDED = (() => { try { return window.top !== window.self; } catch (e) { return true; } })();
  const SESSION_KEY = 'awc-session';
  let embeddedToken = null;
  if (EMBEDDED) { try { embeddedToken = sessionStorage.getItem(SESSION_KEY); } catch (e) { /* storage blocked */ } }

  function saveSession(token) {
    embeddedToken = token;
    try {
      if (token) sessionStorage.setItem(SESSION_KEY, token);
      else sessionStorage.removeItem(SESSION_KEY);
    } catch (e) { /* storage blocked: the token lives until the page closes */ }
  }

  function sessionHeaders() {
    return EMBEDDED && embeddedToken ? { 'X-AWC-Session': embeddedToken } : {};
  }

  function sessionQuery() {
    return EMBEDDED && embeddedToken ? '&session=' + encodeURIComponent(embeddedToken) : '';
  }

  /**
   * The address of LinkDock's page (the embedding page), or null. The phone lets only LinkDock embed
   * this page (frame-ancestors, decided from the same referrer), so the parent has this address.
   */
  function dockOrigin() {
    if (!EMBEDDED) return null;
    try {
      if (location.ancestorOrigins && location.ancestorOrigins.length) return location.ancestorOrigins[0];
      if (document.referrer) return new URL(document.referrer).origin;
    } catch (e) { /* unknown */ }
    return null;
  }

  /** Tells LinkDock (the embedding page, and only it) whether this page waits for login or shows the picture. */
  function tellDock(state) {
    const origin = dockOrigin();
    if (!origin) return;
    try {
      window.parent.postMessage({ type: 'linkdock-app', app: 'androidwebcam', state }, origin);
    } catch (e) { /* not reachable: LinkDock shows its own hint */ }
  }

  // LinkDock answers each message above; from LinkDock 1.2.4 on it says that it saves files, and
  // from 1.3.0 on that it also takes recordings piece by piece while they are made.
  let dockSaves = false;
  let dockRecords = false;
  if (EMBEDDED) {
    window.addEventListener('message', (event) => {
      const data = event.data;
      if (event.source !== window.parent || event.origin !== dockOrigin() || !data || data.type !== 'linkdock-host') return;
      dockSaves = data.saves === true;
      dockRecords = data.records === 1;
    });
  }

  /**
   * How a recording reaches LinkDock's storage while it is made, so that nothing is lost when this
   * page ends (closed, out of memory, device locked): messages to LinkDock's page (web version), or
   * the function LinkDock's Android app puts into this page. Null: not in LinkDock, or too old.
   */
  function recordingKeeper() {
    const origin = dockOrigin();
    if (EMBEDDED) return dockRecords && origin ? (message) => window.parent.postMessage(message, origin) : null;
    const app = window.linkdockRecorder;
    return app && typeof app.keep === 'function' ? (message) => app.keep(message) : null;
  }

  /** Hands [blob] to LinkDock to save on this device; false if LinkDock cannot (then the browser saves it). */
  function giveToDock(blob, name) {
    const origin = dockOrigin();
    if (!dockSaves || !origin) return false;
    try {
      window.parent.postMessage({ type: 'linkdock-save', app: 'androidwebcam', name, blob }, origin);
      return true;
    } catch (e) {
      return false;
    }
  }

  /** True if [r] answers a successful login or pairing (inside LinkDock it carries the token). */
  async function loginSucceeded(r) {
    if (r.status === 204) return true;
    if (r.status !== 200 || !EMBEDDED) return false;
    try {
      const info = await r.json();
      if (typeof info.session !== 'string' || !info.session) return false;
      saveSession(info.session);
      return true;
    } catch (e) {
      return false;
    }
  }

  function post(path, body) {
    const login = path === '/api/login' || path === '/api/pair';
    return fetch(path, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, sessionHeaders(), EMBEDDED && login ? { 'X-AWC-Embedded': '1' } : {}),
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    });
  }

  function showLogin(message) {
    stopStreaming();
    stopProbe();
    $('ai-panel').hidden = true;
    $('viewer').hidden = true;
    $('login').hidden = false;
    if (EMBEDDED) saveSession(null);
    tellDock('login');
    $('login-error').textContent = message || '';
    $('code').focus();
  }

  async function handleLoginResponse(r) {
    if (await loginSucceeded(r)) {
      $('code').value = '';
      startViewer();
      return;
    }
    let info = {};
    try { info = await r.json(); } catch (e) { /* not JSON */ }
    if (r.status === 429) {
      $('login-error').textContent = t('locked', info.retryAfter || r.headers.get('Retry-After') || '?');
    } else if (r.status === 401) {
      $('login-error').textContent = t('invalid', info.attemptsLeft === undefined ? '?' : info.attemptsLeft);
    } else {
      $('login-error').textContent = t('error', r.status);
    }
  }

  async function onLoginSubmit(event) {
    event.preventDefault();
    const code = $('code').value.trim();
    if (!code) return;
    const button = $('btn-connect');
    button.disabled = true;
    try {
      await handleLoginResponse(await post('/api/login', { code }));
    } catch (e) {
      $('login-error').textContent = t('network');
    } finally {
      button.disabled = false;
    }
  }

  async function init() {
    applyI18n();
    $('login-form').addEventListener('submit', onLoginSubmit);
    $('btn-snapshot').addEventListener('click', snapshot);
    $('btn-record').addEventListener('click', toggleRecording);
    $('btn-sound').addEventListener('click', toggleSound);
    $('btn-torch').addEventListener('click', toggleTorch);
    $('btn-zoom').addEventListener('click', toggleZoomControls);
    $('zoom-in').addEventListener('click', () => stepZoom(1));
    $('zoom-out').addEventListener('click', () => stepZoom(-1));
    const slider = $('zoom-slider');
    slider.addEventListener('input', () => { zoomDragging = true; if (zoom) setZoom(sliderToRatio(Number(slider.value))); });
    slider.addEventListener('change', () => { zoomDragging = false; if (zoom) setZoom(sliderToRatio(Number(slider.value))); });
    slider.addEventListener('pointerup', () => { zoomDragging = false; });
    slider.addEventListener('pointercancel', () => { zoomDragging = false; });
    $('zoom').addEventListener('dblclick', (e) => e.stopPropagation()); // a double tap on the zoom is not "fullscreen"
    $('btn-focus').addEventListener('click', () => setFocus(true));
    $('btn-focus-auto').addEventListener('click', () => setFocus(false));
    $('focus').addEventListener('dblclick', (e) => e.stopPropagation()); // nor on the focus
    // Browsers start sound only after the viewer touched the page: any touch turns it on (unless muted).
    document.addEventListener('pointerdown', () => { if (audioConfig && !audioMuted) startAudioOutput(); }, true);
    document.addEventListener('keydown', () => { if (audioConfig && !audioMuted) startAudioOutput(); }, true);
    $('btn-fullscreen').addEventListener('click', toggleFullscreen);
    $('btn-logout').addEventListener('click', logout);
    $('btn-ai').addEventListener('click', openAiPanel);
    $('ai-create-key').addEventListener('click', createAiKey);
    $('ai-download').addEventListener('click', downloadBridge);
    $('ai-close').addEventListener('click', () => { $('ai-panel').hidden = true; });
    document.querySelectorAll('[data-copy]').forEach((button) => button.addEventListener('click', () => copyText(button)));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('ai-panel').hidden = true; });
    $('stage').addEventListener('dblclick', toggleFullscreen);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') { keepIfDue(true); return; } // it may never come back
      // Background tabs may be frozen: give the connection a moment before judging it.
      resetLiveness();
      if (!stopped) requestWakeLock();
    });
    window.addEventListener('pagehide', () => stopStreaming());
    setInterval(updateStats, 1000);
    setInterval(watchdog, 1000);

    // A one-time pairing token may arrive in the URL fragment (from the QR code).
    // Fragments are never sent to the server; remove it from the address bar right away.
    const params = new URLSearchParams(location.hash.slice(1));
    const pairToken = params.get('pair');
    if (location.hash) history.replaceState(null, '', location.pathname);
    try {
      if (pairToken) {
        const r = await post('/api/pair', { token: pairToken });
        if (await loginSucceeded(r)) { startViewer(); return; }
        if (r.status !== 401) { await handleLoginResponse(r); showLogin($('login-error').textContent); return; }
      }
      const status = await fetchStatus();
      if (status.ok) startViewer();
      else showLogin(pairToken ? t('pairingFailed') : '');
    } catch (e) {
      showLogin(t('network'));
    }
  }

  function setStatus(text) {
    $('status-text').textContent = text || '';
    $('overlay').hidden = !text;
  }

  function startViewer() {
    stopProbe();
    viewerGeneration++; // retries scheduled for an earlier viewer are dropped
    $('login').hidden = true;
    $('viewer').hidden = false;
    tellDock('live');
    stopped = false;
    retry = 0;
    lastHeard = Date.now();
    lastPicture = 0;
    clearPicture();
    setStatus(t('connecting'));
    requestWakeLock();
    if (typeof window.VideoDecoder === 'function' && typeof window.EncodedVideoChunk === 'function') {
      startWebCodecs();
    } else {
      startMjpeg(true);
    }
  }

  function stopStreaming() {
    stopRecording('recordEnded');
    stopped = true;
    hideBattery();
    showTorch(null);
    showZoom(null);
    showFocus(null);
    lastConfig = null;
    audioConfig = null;
    closeAudioDecoder();
    updateSoundUi();
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    closeSocket();
    closeDecoder();
    clearPicture();
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  /** Closes the current WebSocket on purpose (its close event is then ignored). */
  function closeSocket() {
    const socket = ws;
    ws = null;
    if (socket) { try { socket.close(1000); } catch (e) { /* ignore */ } }
  }

  /** Removes the last picture, so it is never shown as if it were live. */
  function clearPicture() {
    const canvas = $('canvas');
    if (ctx && canvas.width && canvas.height) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const img = $('mjpeg');
    if (img && img.getAttribute('src')) img.removeAttribute('src');
  }

  // ------------------------------------------------------------- signal (liveness)

  /** GET /api/status, given up after REQUEST_TIMEOUT_MS: a phone that left the network never answers. */
  async function fetchStatus() {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch('/api/status', { cache: 'no-store', credentials: 'same-origin', headers: sessionHeaders(), signal: abort.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function resetLiveness() {
    const now = Date.now();
    lastTick = now;
    lastHeard = now;
    if (lastPicture) lastPicture = now;
  }

  function watchdog() {
    const now = Date.now();
    const paused = now - lastTick > 3000; // the page was frozen or throttled (background tab)
    lastTick = now;
    if (stopped) return;
    if (paused) { resetLiveness(); return; }
    if (mode === 'h264') {
      if (!ws) return; // between two connections: the close handler decides
      if (now - lastHeard > SIGNAL_TIMEOUT_MS) {
        // A connection attempt that hangs (phone not reachable) is ended: its close handler decides.
        if (ws.readyState === WebSocket.CONNECTING) { try { ws.close(); } catch (e) { /* ignore */ } } else signalLost();
        return;
      }
      if (ws.readyState === WebSocket.OPEN && lastPicture && now - lastPicture > PICTURE_STALL_MS && $('overlay').hidden) {
        // The phone answers but sends no pictures (e.g. another app took the camera).
        clearPicture();
        setStatus(t('noPicture'));
      }
    } else if (mode === 'mjpeg') {
      if (now - lastHeard > SIGNAL_TIMEOUT_MS) { signalLost(); return; }
      if (!statusInFlight && now - lastStatusCheck >= PING_INTERVAL_MS) checkMjpegSignal();
    }
  }

  /** MJPEG has no answers of its own: the status request shows that the phone is still there. */
  async function checkMjpegSignal() {
    statusInFlight = true;
    const asked = Date.now();
    lastStatusCheck = asked;
    try {
      const r = await fetchStatus();
      if (stopped || mode !== 'mjpeg') return;
      if (r.status === 401) { signalLost(); return; } // the phone ended this session (new access code)
      if (!r.ok) return;
      lastHeard = Date.now();
      let info = null;
      try { info = await r.json(); } catch (e) { /* not JSON */ }
      if (stopped || mode !== 'mjpeg') return;
      showBattery(info && info.battery);
      // An answer to a request sent before this viewer switched the flashlight shows the old state.
      if (!torchBusy && asked >= torchSwitchedAt) showTorch(info && info.torch ? info.torch.on : null);
      if (asked >= zoomChangedAt) phoneZoom(info ? info.zoom : null);
      if (!focusBusy && asked >= focusChangedAt) showFocus(info && info.focus ? info.focus.mode : null);
    } catch (e) {
      // no answer: lastHeard ages until the signal counts as lost
    } finally {
      statusInFlight = false;
    }
  }

  /**
   * The phone is gone: no last picture, no endless "reconnecting". The phone ends all sessions and
   * changes its access code when it loses its network, so reconnecting needs the new code. Meanwhile
   * the page keeps asking: if only this device's connection dropped and the phone kept the session,
   * the picture comes back by itself.
   */
  function signalLost() {
    if (stopped) return;
    showLogin(t('signalLost'));
    stopProbe();
    probeTimer = setInterval(probe, PROBE_INTERVAL_MS);
  }

  function stopProbe() {
    if (probeTimer) { clearInterval(probeTimer); probeTimer = null; }
  }

  async function probe() {
    if (probing) return;
    probing = true;
    try {
      const r = await fetchStatus();
      if (!probeTimer) return;
      if (r.ok) startViewer();
      else if (r.status === 401) stopProbe(); // the old session (and code) no longer work
    } catch (e) {
      // phone still not reachable
    } finally {
      probing = false;
    }
  }

  // ------------------------------------------------------------- H.264 / WebCodecs

  function startWebCodecs() {
    mode = 'h264';
    $('btn-record').hidden = false;
    $('mjpeg').hidden = true;
    $('canvas').hidden = false;
    // Not "desynchronized": that low-latency mode draws straight into the buffer the screen is
    // showing (Chrome on Android), so a picture still being drawn flashes up as a band of specks.
    ctx = $('canvas').getContext('2d', { alpha: false });
    connectWebSocket();
  }

  function connectWebSocket() {
    if (stopped || mode !== 'h264') return;
    let opened = false;
    let socket;
    try {
      const url = 'wss://' + location.host + '/ws';
      // Inside LinkDock the token goes along as a subprotocol (a WebSocket cannot carry headers).
      socket = EMBEDDED && embeddedToken ? new WebSocket(url, ['awc', 'awc-session.' + embeddedToken]) : new WebSocket(url);
    } catch (e) {
      fallbackToMjpeg();
      return;
    }
    socket.binaryType = 'arraybuffer';
    ws = socket;
    lastHeard = Date.now();
    lastPicture = 0;
    socket.onopen = () => {
      if (ws !== socket) return;
      opened = true;
      retry = 0;
      wsOpenFailures = 0;
      lastHeard = Date.now();
      setStatus(t('waiting'));
      // The phone answers each ping, so silence means it is gone (see watchdog).
      pingTimer = setInterval(() => send({ type: 'ping' }), PING_INTERVAL_MS);
    };
    socket.onmessage = (event) => {
      if (ws !== socket) return;
      lastHeard = Date.now();
      if (typeof event.data === 'string') onText(event.data);
      else onBinary(event.data);
    };
    socket.onclose = async (event) => {
      if (ws !== socket) return; // closed on purpose, or replaced by a newer connection
      ws = null;
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      closeDecoder();
      audioConfig = null; // sent again by the next connection
      closeAudioDecoder();
      updateSoundUi();
      hideBattery(); // sent again by the next connection
      showTorch(null); // likewise
      showZoom(null);
      showFocus(null);
      if (stopped || mode !== 'h264') return;
      clearPicture();
      // The phone ended this session while it was watched (new access code).
      if (event.code === 4401) { signalLost(); return; }
      // A rejected handshake (401/503) only surfaces as code 1006, so ask the API why.
      const reason = await diagnose();
      if (stopped || mode !== 'h264' || ws) return;
      if (reason === 'network' || (reason === 'auth' && opened)) { signalLost(); return; }
      if (reason === 'auth') { showLogin(t('sessionEnded')); return; }
      // The server is reachable but WebSockets are not (e.g. some browsers refuse wss:// to a
      // self-signed certificate even after the page was accepted): use the MJPEG stream instead.
      if (!opened && reason === 'ok' && ++wsOpenFailures >= 2) { fallbackToMjpeg(); return; }
      scheduleRetry(reason, connectWebSocket);
    };
  }

  /** 'auth' | 'busy' | 'ok' | 'error' | 'network' */
  async function diagnose() {
    try {
      const r = await fetchStatus();
      if (r.status === 401) return 'auth';
      if (!r.ok) return 'error';
      const info = await r.json();
      return info.viewers >= info.maxViewers ? 'busy' : 'ok';
    } catch (e) {
      return 'network';
    }
  }

  function scheduleRetry(reason, reconnect) {
    setStatus(reason === 'busy' ? t('busy') : t('reconnecting'));
    const delay = Math.min(10000, 500 * Math.pow(2, retry++));
    const generation = viewerGeneration;
    setTimeout(() => { if (generation === viewerGeneration) reconnect(); }, delay);
  }

  function send(message) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  function onText(text) {
    let message;
    try { message = JSON.parse(text); } catch (e) { return; }
    if (message.type === 'audio-config' || message.type === 'audio-off') { onAudioConfig(message.type === 'audio-config' ? message : null); return; }
    if (message.type === 'battery') { showBattery(message); return; }
    if (message.type === 'torch') { showTorch(message.on); return; }
    if (message.type === 'zoom') { phoneZoom(message.ratio === null ? null : message); return; }
    if (message.type === 'focus') { showFocus(message.mode); return; }
    if (message.type !== 'config') return;
    lastConfig = message;
    if (recording && recording.kind === 'h264') recordConfig(message);
    configureDecoder(message);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function configureDecoder(message) {
    const generation = ++configGeneration;
    const config = {
      codec: message.codec,
      codedWidth: message.width,
      codedHeight: message.height,
      description: base64ToBytes(message.description),
      optimizeForLatency: true,
    };
    let supported = false;
    try {
      supported = (await VideoDecoder.isConfigSupported(config)).supported === true;
    } catch (e) {
      supported = false;
    }
    if (generation !== configGeneration || stopped) return;
    if (!supported) { fallbackToMjpeg(); return; }
    closeDecoder();
    decoderConfig = config;
    createDecoder();
    send({ type: 'keyframe' });
  }

  function createDecoder() {
    decoder = new VideoDecoder({ output: onDecodedFrame, error: onDecoderError });
    decoder.configure(decoderConfig);
    waitingKey = true;
    resetPlayout();
  }

  function closeDecoder() {
    resetPlayout();
    if (decoder) {
      try { if (decoder.state !== 'closed') decoder.close(); } catch (e) { /* ignore */ }
      decoder = null;
    }
  }

  // Smooth playback. Wi-Fi delivers pictures in bursts: drawn the moment they arrive, a short hold-up
  // shows as a stop followed by a jump. Pictures are instead held briefly and decoded at the pace the
  // phone took them (its timestamps), PLAYOUT_DELAY after the quickest recent arrival. The hold grows a
  // little while pictures keep arriving late and shrinks back once the network is steady again.
  const PLAYOUT_DELAY_MIN_MS = 100;
  const PLAYOUT_DELAY_MAX_MS = 250;
  const PLAYOUT_DELAY_STEP_MS = 25;
  const PLAYOUT_RELAX_MS = 10000; // no late picture for this long: hold one step less
  const PLAYOUT_FLOOR_MS = 5000; // the quickest arrival is re-measured this often (clock drift)
  const PLAYOUT_RESET_MS = 1000; // a picture this late, or a jump in the phone's clock: start over
  const PLAYOUT_MAX_PENDING = 60; // never hold more than about two seconds of pictures (one at 60 fps)
  const DECODE_BACKLOG_MS = 270; // pictures waiting in the decoder: at most this much time, or 8 of them
  let pending = []; // pictures waiting for their time: { due, key, timestamp, data }
  let pumpTimer = null;
  let playoutBase = null; // quickest recent arrival: min of (arrival ms - timestamp ms)
  let floorMin = Infinity;
  let floorStart = 0;
  let playoutDelay = PLAYOUT_DELAY_MIN_MS;
  let lastLate = 0;
  let lastDecodedTimestamp = 0; // phone timestamp (µs) of the picture last given to the decoder

  function resetPlayout() {
    pending = [];
    if (pumpTimer) { clearTimeout(pumpTimer); pumpTimer = null; }
    playoutBase = null;
  }

  /** Queues a received picture for decoding at its time; decodes at once while the page is hidden. */
  function schedulePicture(key, timestamp, data) {
    const now = performance.now();
    const arrival = now - timestamp / 1000;
    if (playoutBase === null || arrival < playoutBase || arrival - playoutBase > PLAYOUT_RESET_MS) {
      if (playoutBase !== null && arrival - playoutBase > PLAYOUT_RESET_MS) flushPending();
      playoutBase = arrival;
      floorMin = arrival;
      floorStart = now;
    } else {
      floorMin = Math.min(floorMin, arrival);
      if (now - floorStart >= PLAYOUT_FLOOR_MS) {
        playoutBase = floorMin;
        floorMin = Infinity;
        floorStart = now;
      }
    }
    if (arrival - playoutBase > playoutDelay) {
      lastLate = now;
      playoutDelay = Math.min(PLAYOUT_DELAY_MAX_MS, playoutDelay + PLAYOUT_DELAY_STEP_MS);
    } else if (now - lastLate > PLAYOUT_RELAX_MS && playoutDelay > PLAYOUT_DELAY_MIN_MS) {
      lastLate = now;
      playoutDelay = Math.max(PLAYOUT_DELAY_MIN_MS, playoutDelay - PLAYOUT_DELAY_STEP_MS);
    }
    pending.push({ due: timestamp / 1000 + playoutBase + playoutDelay, key, timestamp, data });
    if (!pumpTimer) pump();
  }

  function pump() {
    pumpTimer = null;
    const now = performance.now();
    while (pending.length && (pending[0].due <= now + 2 || document.hidden || pending.length > PLAYOUT_MAX_PENDING)) {
      decodePicture(pending.shift());
    }
    if (pending.length) pumpTimer = setTimeout(pump, Math.max(0, pending[0].due - now));
  }

  function flushPending() {
    while (pending.length) decodePicture(pending.shift());
  }

  function decodePicture(picture) {
    if (!decoder || decoder.state !== 'configured') return;
    // At 60 fps the same hold-up leaves twice as many pictures waiting as at 30 fps.
    const gapMs = (picture.timestamp - lastDecodedTimestamp) / 1000;
    lastDecodedTimestamp = picture.timestamp;
    const limit = gapMs > 5 ? Math.max(8, Math.floor(DECODE_BACKLOG_MS / gapMs)) : 8;
    if (!picture.key && decoder.decodeQueueSize > limit) {
      // Decoder is falling behind: skip to the next keyframe to keep latency low.
      pending = [];
      waitingKey = true;
      send({ type: 'keyframe' });
      return;
    }
    try {
      decoder.decode(new EncodedVideoChunk({ type: picture.key ? 'key' : 'delta', timestamp: picture.timestamp, data: picture.data }));
    } catch (e) {
      onDecoderError(e);
    }
  }

  function onBinary(buffer) {
    bytes += buffer.byteLength;
    if (buffer.byteLength < 11) return;
    const view = new DataView(buffer);
    const type = view.getUint8(0);
    const timestamp = view.getUint32(2) * 4294967296 + view.getUint32(6);
    if (type === 2) { onAudioFrame(buffer, timestamp); return; }
    if (type !== 1) return;
    const key = (view.getUint8(1) & 1) === 1;
    // Recorded as received, whether or not this device manages to decode every frame.
    if (recording && recording.kind === 'h264') recordFrame(buffer, key, timestamp);
    if (!decoder || decoder.state !== 'configured') return;
    if (waitingKey && !key) return;
    waitingKey = false;
    schedulePicture(key, timestamp, new Uint8Array(buffer, 10));
  }

  function onDecodedFrame(frame) {
    const canvas = $('canvas');
    if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
      canvas.width = frame.displayWidth;
      canvas.height = frame.displayHeight;
    }
    ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
    frame.close();
    frames++;
    lastPicture = Date.now();
    if (!$('overlay').hidden) setStatus('');
  }

  function onDecoderError() {
    const now = Date.now();
    decodeErrors = decodeErrors.filter((ts) => now - ts < 10000);
    decodeErrors.push(now);
    closeDecoder();
    if (decodeErrors.length >= 4 || !decoderConfig) { fallbackToMjpeg(); return; }
    try {
      createDecoder();
      send({ type: 'keyframe' });
    } catch (e) {
      fallbackToMjpeg();
    }
  }

  // ------------------------------------------------------------- MJPEG fallback

  function fallbackToMjpeg() {
    if (mode === 'mjpeg') return;
    stopRecording('recordSaved'); // a recording of the H.264 stream ends here
    if (audioConfig) toast(t('soundCompat'));
    audioConfig = null;
    closeAudioDecoder();
    updateSoundUi();
    mode = 'mjpeg';
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    closeSocket();
    closeDecoder();
    startMjpeg(true);
  }

  function startMjpeg(announce) {
    mode = 'mjpeg';
    $('btn-record').hidden = !canvasRecordingType();
    $('canvas').hidden = true;
    const img = $('mjpeg');
    img.hidden = false;
    lastHeard = Date.now();
    img.onload = () => {
      lastHeard = Date.now();
      setStatus('');
    };
    img.onerror = async () => {
      if (stopped || mode !== 'mjpeg') return;
      img.removeAttribute('src');
      const reason = await diagnose();
      if (stopped || mode !== 'mjpeg') return;
      if (reason === 'auth') { showLogin(t('sessionEnded')); return; }
      if (reason === 'network') { signalLost(); return; }
      scheduleRetry(reason, () => { if (!stopped && mode === 'mjpeg') img.src = '/mjpeg?t=' + Date.now() + sessionQuery(); });
    };
    img.src = '/mjpeg?t=' + Date.now() + sessionQuery();
    if (announce) toast(t('compat'));
  }

  // ------------------------------------------------------------- sound
  //
  // The phone sends its microphone's sound (AAC) next to the H.264 picture, only to live viewers in
  // the network. It is decoded here (WebCodecs) and played with a short buffer; recordings store it
  // as it arrives. Compatibility mode (MJPEG) and single pictures have no sound.

  const AUDIO_START_LEAD = 0.12; // seconds of sound buffered when playback (re)starts
  const AUDIO_MIN_LEAD = 0.02;
  const AUDIO_MAX_LEAD = 0.5; // more than this behind: start again with fresh sound

  function onAudioConfig(message) {
    audioConfig = message;
    if (recording && recording.kind === 'h264') recordAudioConfig(message);
    configureAudio(message);
    updateSoundUi();
  }

  async function configureAudio(message) {
    const generation = ++audioGeneration;
    closeAudioDecoder();
    if (!message) return;
    const config = {
      codec: message.codec,
      sampleRate: message.sampleRate,
      numberOfChannels: message.channels,
      description: base64ToBytes(message.description),
    };
    let supported = false;
    try {
      supported = typeof window.AudioDecoder === 'function' && (await AudioDecoder.isConfigSupported(config)).supported === true;
    } catch (e) {
      supported = false;
    }
    if (generation !== audioGeneration || stopped || audioConfig !== message) return;
    audioPlayable = supported;
    if (!supported) {
      if (!audioHintShown) { audioHintShown = true; toast(t('soundUnsupported')); }
      updateSoundUi();
      return;
    }
    try {
      const audioDecoderNow = new AudioDecoder({ output: onAudioData, error: () => { if (audioDecoder === audioDecoderNow) closeAudioDecoder(); } });
      audioDecoderNow.configure(config);
      audioDecoder = audioDecoderNow;
    } catch (e) {
      audioPlayable = false;
    }
    if (!audioMuted) startAudioOutput();
    updateSoundUi();
    // The browser may wait for a touch of the page before it plays sound: say so once.
    setTimeout(() => {
      if (audioConfig && mode === 'h264' && !stopped && !audioMuted && audioPlayable && !soundPlaying() && !audioHintShown) {
        audioHintShown = true;
        toast(t('soundTap'));
      }
    }, 1500);
  }

  function closeAudioDecoder() {
    if (audioDecoder) {
      try { if (audioDecoder.state !== 'closed') audioDecoder.close(); } catch (e) { /* ignore */ }
      audioDecoder = null;
    }
  }

  function onAudioFrame(buffer, timestamp) {
    if (!audioConfig) return;
    if (recording && recording.kind === 'h264') recordAudio(buffer, timestamp);
    if (!soundPlaying() || !audioDecoder || audioDecoder.state !== 'configured') return;
    if (audioDecoder.decodeQueueSize > 20) return; // this device is too busy: skip sound, keep the picture
    try {
      audioDecoder.decode(new EncodedAudioChunk({ type: 'key', timestamp, data: new Uint8Array(buffer, 10) }));
    } catch (e) {
      closeAudioDecoder();
    }
  }

  function onAudioData(data) {
    try {
      if (!soundPlaying()) return;
      const frames = data.numberOfFrames;
      const channels = data.numberOfChannels;
      const out = audioCtx.createBuffer(channels, frames, data.sampleRate);
      const plane = new Float32Array(frames);
      for (let c = 0; c < channels; c++) {
        data.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
        out.copyToChannel(plane, c);
      }
      const now = audioCtx.currentTime;
      if (audioPlayHead < now + AUDIO_MIN_LEAD || audioPlayHead > now + AUDIO_MAX_LEAD) audioPlayHead = now + AUDIO_START_LEAD;
      const source = audioCtx.createBufferSource();
      source.buffer = out;
      source.connect(audioCtx.destination);
      source.start(audioPlayHead);
      audioPlayHead += out.duration;
    } catch (e) {
      // a single block of sound is lost
    } finally {
      data.close();
    }
  }

  function soundPlaying() {
    return !audioMuted && audioPlayable && !!audioCtx && audioCtx.state === 'running';
  }

  /** Creates or resumes the page's audio output (browsers allow it once the viewer touched the page). */
  function startAudioOutput() {
    if (!audioCtx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) { audioPlayable = false; return; }
      try {
        audioCtx = new Context({ latencyHint: 'interactive' });
      } catch (e) {
        audioPlayable = false;
        return;
      }
      audioCtx.onstatechange = updateSoundUi;
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().then(updateSoundUi, () => {});
    updateSoundUi();
  }

  function toggleSound() {
    if (soundPlaying()) {
      audioMuted = true;
    } else {
      audioMuted = false;
      startAudioOutput();
    }
    updateSoundUi();
  }

  function updateSoundUi() {
    const button = $('btn-sound');
    button.hidden = !audioConfig || mode !== 'h264' || stopped;
    const on = soundPlaying();
    button.textContent = on ? '\u{1F50A}' : '\u{1F507}';
    button.classList.toggle('muted', !on);
    button.title = audioPlayable ? t(on ? 'soundOn' : 'soundOff') : t('soundUnsupported');
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  // ------------------------------------------------------------- the phone's battery
  //
  // Sent by the phone when a viewer connects and whenever it changes (H.264), or read from the status
  // requests (compatibility mode). Hidden whenever the phone is not connected, so an old value is
  // never shown as current.

  function showBattery(info) {
    const el = $('battery');
    if (stopped || !info || typeof info.percent !== 'number' || !(info.percent >= 0 && info.percent <= 100)) { el.hidden = true; return; }
    const percent = Math.round(info.percent);
    const charging = info.charging === true;
    $('battery-fill').style.width = percent + '%';
    $('battery-text').textContent = t('battery', percent) + (charging ? ' \u26A1' : '');
    el.classList.toggle('charging', charging);
    el.classList.toggle('low', !charging && percent <= BATTERY_LOW);
    el.title = t(charging ? 'batteryCharging' : 'batteryTitle', percent);
    el.setAttribute('aria-label', el.title);
    el.hidden = false;
  }

  function hideBattery() {
    $('battery').hidden = true;
  }

  // ------------------------------------------------------------- the phone's flashlight
  //
  // The same switch as in the app on the phone: the button shows whether it is on, also after someone
  // switched it on the phone (pushed by the phone over H.264, read from the status requests in
  // compatibility mode). No button while the phone has no flashlight or is not connected.

  function showTorch(on) {
    torchOn = !stopped && (on === true || on === false) ? on : null;
    updateTorchUi();
  }

  function updateTorchUi() {
    const button = $('btn-torch');
    button.hidden = torchOn === null;
    button.disabled = torchBusy;
    button.classList.toggle('on', torchOn === true);
    button.title = t(torchOn ? 'torchOn' : 'torchOff');
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', torchOn ? 'true' : 'false');
  }

  async function toggleTorch() {
    if (torchOn === null || torchBusy) return;
    const generation = viewerGeneration;
    torchBusy = true;
    updateTorchUi();
    try {
      const r = await post('/api/torch', { on: !torchOn });
      if (generation !== viewerGeneration || stopped) return;
      let info = null;
      try { info = await r.json(); } catch (e) { /* not JSON */ }
      if (r.ok && info && typeof info.on === 'boolean') {
        torchSwitchedAt = Date.now();
        showTorch(info.on);
      } else if (r.status === 409) {
        showTorch(null); // the phone has no flashlight (any more)
      } else {
        toast(t('torchFailed')); // e.g. the session just ended: the liveness checks take it from here
      }
    } catch (e) {
      if (generation === viewerGeneration && !stopped) toast(t('torchFailed'));
    } finally {
      torchBusy = false;
      updateTorchUi();
    }
  }

  // ------------------------------------------------------------- the camera's focus
  //
  // Continuous autofocus sometimes drifts and the picture stays blurry. "Focus" makes the camera focus
  // once on the middle of the picture and hold that focus; "Auto" goes back to continuous autofocus.
  // The same buttons as in the app on the phone; changes made elsewhere arrive like the flashlight's.

  const FOCUS_MODES = ['auto', 'focusing', 'locked'];

  function showFocus(mode) {
    focusMode = !stopped && FOCUS_MODES.includes(mode) ? mode : null;
    updateFocusUi();
  }

  function updateFocusUi() {
    $('focus').hidden = focusMode === null;
    if (focusMode === null) return;
    const button = $('btn-focus');
    button.textContent = t(focusMode === 'focusing' ? 'focusFocusing' : focusMode === 'locked' ? 'focusLocked' : 'focusButton');
    button.title = t(focusMode === 'focusing' ? 'focusFocusingTitle' : focusMode === 'locked' ? 'focusLockedTitle' : 'focusAutoTitle');
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', focusMode === 'auto' ? 'false' : 'true');
    button.classList.toggle('locked', focusMode === 'locked');
    button.disabled = focusBusy || focusMode === 'focusing';
    const auto = $('btn-focus-auto');
    auto.hidden = focusMode === 'auto';
    auto.textContent = t('focusAuto');
    auto.title = t('focusAutoButtonTitle');
    auto.setAttribute('aria-label', auto.title);
    auto.disabled = focusBusy;
  }

  async function setFocus(lock) {
    if (focusMode === null || focusBusy) return;
    const generation = viewerGeneration;
    focusBusy = true;
    updateFocusUi();
    try {
      const r = await post('/api/focus', { lock });
      if (generation !== viewerGeneration || stopped) return;
      let info = null;
      try { info = await r.json(); } catch (e) { /* not JSON */ }
      if (r.ok && info && FOCUS_MODES.includes(info.mode)) {
        focusChangedAt = Date.now();
        showFocus(info.mode);
      } else if (r.status === 409) {
        showFocus(null); // the camera cannot focus (any more)
      } else {
        toast(t('focusFailed')); // e.g. the session just ended: the liveness checks take it from here
      }
    } catch (e) {
      if (generation === viewerGeneration && !stopped) toast(t('focusFailed'));
    } finally {
      focusBusy = false;
      updateFocusUi();
    }
  }

  // ------------------------------------------------------------- the camera's zoom
  //
  // The same slider as in the app on the phone: a "1×" chip on the picture shows the zoom, a tap on it
  // opens − / slider / +. Changes made elsewhere (the app, another viewer) arrive like the flashlight's.
  // Only one request at a time: while it is on its way, the newest wish waits and is sent next.

  function validZoom(info) {
    return !!info && [info.min, info.max, info.ratio].every((v) => typeof v === 'number' && isFinite(v)) && info.min > 0 && info.max > info.min;
  }

  function showZoom(info) {
    zoom = !stopped && validZoom(info) ? { min: info.min, max: info.max, ratio: Math.min(info.max, Math.max(info.min, info.ratio)) } : null;
    if (!zoom) $('zoom-controls').hidden = true;
    updateZoomUi();
  }

  /** The zoom as the phone reports it; while this viewer is changing it, its own value stays. */
  function phoneZoom(info) {
    if (validZoom(info) && zoom && (zoomBusy || zoomDragging || zoomWanted !== null)) return;
    showZoom(info);
  }

  function zoomLabel(ratio) {
    return (Math.round(ratio * 10) / 10) + '\u00D7';
  }

  function sliderToRatio(position) {
    return zoom.min * Math.pow(zoom.max / zoom.min, position / 1000); // even steps for 1×→2× and 5×→10×
  }

  function ratioToSlider(ratio) {
    return Math.round(1000 * Math.log(ratio / zoom.min) / Math.log(zoom.max / zoom.min));
  }

  function updateZoomUi() {
    $('zoom').hidden = zoom === null;
    if (!zoom) return;
    const label = zoomLabel(zoom.ratio);
    const chip = $('btn-zoom');
    chip.textContent = label;
    chip.title = t('zoomChip', label);
    chip.setAttribute('aria-label', chip.title);
    chip.setAttribute('aria-expanded', $('zoom-controls').hidden ? 'false' : 'true');
    chip.classList.toggle('zoomed', zoom.ratio > zoom.min + 0.05);
    const slider = $('zoom-slider');
    if (!zoomDragging) slider.value = String(ratioToSlider(zoom.ratio));
    slider.setAttribute('aria-valuetext', label);
    $('zoom-out').disabled = zoom.ratio <= zoom.min + 0.005;
    $('zoom-in').disabled = zoom.ratio >= zoom.max - 0.005;
  }

  function toggleZoomControls() {
    if (!zoom) return;
    $('zoom-controls').hidden = !$('zoom-controls').hidden;
    updateZoomUi();
  }

  /** − / +: to the next stop below or above (1×, 1.5×, 2×, 3×, …), within the camera's range. */
  function stepZoom(direction) {
    if (!zoom) return;
    const stops = [zoom.min, ...ZOOM_STOPS.filter((v) => v > zoom.min + 0.01 && v < zoom.max - 0.01), zoom.max];
    const next = direction > 0 ? stops.find((v) => v > zoom.ratio + 0.01) : stops.slice().reverse().find((v) => v < zoom.ratio - 0.01);
    if (next !== undefined) setZoom(next);
  }

  function setZoom(ratio) {
    if (!zoom || !isFinite(ratio)) return;
    const value = Math.round(Math.min(zoom.max, Math.max(zoom.min, ratio)) * 100) / 100;
    zoom.ratio = value; // shown at once; the phone's answer confirms it
    updateZoomUi();
    zoomWanted = value;
    if (!zoomBusy) sendZoom();
  }

  async function sendZoom() {
    const generation = viewerGeneration;
    zoomBusy = true;
    let failed = false;
    try {
      while (zoomWanted !== null && generation === viewerGeneration && !stopped) {
        const ratio = zoomWanted;
        zoomWanted = null;
        const r = await post('/api/zoom', { ratio });
        if (generation !== viewerGeneration || stopped) return;
        let info = null;
        try { info = await r.json(); } catch (e) { /* not JSON */ }
        if (r.ok && validZoom(info)) {
          zoomChangedAt = Date.now();
          if (zoomWanted === null && !zoomDragging) showZoom(info);
        } else {
          failed = r.status !== 409; // 409: the camera cannot zoom (any more)
          zoomWanted = null;
          if (!failed) showZoom(null);
          break;
        }
      }
    } catch (e) {
      failed = generation === viewerGeneration && !stopped;
      zoomWanted = null;
    } finally {
      zoomBusy = false;
    }
    if (failed) {
      toast(t('zoomFailed')); // e.g. the session just ended: the liveness checks take it from here
      refreshZoom();
    }
  }

  /** After a refused change: show the phone's actual zoom again. */
  async function refreshZoom() {
    try {
      const r = await fetchStatus();
      if (!r.ok || stopped || zoomBusy || zoomDragging) return;
      const info = await r.json();
      if (!stopped && !zoomBusy && !zoomDragging) showZoom(info.zoom);
    } catch (e) { /* the liveness checks notice a lost phone */ }
  }

  // ------------------------------------------------------------- toolbar

  function updateStats() {
    if (stopped) { $('stats').textContent = ''; return; }
    if (mode === 'h264') {
      const canvas = $('canvas');
      $('stats').textContent = canvas.width + '×' + canvas.height + ' · ' + frames + ' fps · ' +
        (bytes * 8 / 1e6).toFixed(1) + ' Mbps · H.264';
    } else if (mode === 'mjpeg') {
      const img = $('mjpeg');
      $('stats').textContent = (img.naturalWidth || 0) + '×' + (img.naturalHeight || 0) + ' · MJPEG';
    }
    frames = 0;
    bytes = 0;
    updateRecordUi();
  }

  function snapshot() {
    const source = mode === 'mjpeg' ? $('mjpeg') : $('canvas');
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    if (!width || !height) return;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(source, 0, 0, width, height);
    canvas.toBlob((blob) => {
      if (blob) saveBlob(blob, 'androidwebcam-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png');
    }, 'image/png');
  }

  // ------------------------------------------------------------- recording (only on this device)
  //
  // H.264: the phone's own stream is written into an MP4 file as it arrives. No re-encoding: the
  // same picture as the live view, little work for this device. Compatibility mode (MJPEG): the
  // browser records the picture (MediaRecorder). The video stays in this page's memory until it is
  // saved, only on this device: the phone itself never records, and AI access stays single pictures.
  // Inside LinkDock (1.3.0 and newer) it does not even wait in memory: every few seconds the new part
  // goes to LinkDock, which keeps it in this device's storage (see keepRecording).
  // A recording continues in a new file when the picture changes its size (the phone was turned) or
  // a file gets too large.

  const MP4_TIMESCALE = 90000; // ticks per second
  // In this page's memory: a little under 1 GiB, the most that LinkDock's Android app took before 1.3.0.
  const RECORD_FILE_BYTES = 1000 * 1000 * 1000;
  // Kept by LinkDock: just under 4 GiB, as far as the 32-bit numbers in the file reach.
  const RECORD_KEPT_BYTES = 3900 * 1000 * 1000;
  // Kept by LinkDock in compatibility mode: LinkDock cannot divide these files when it saves them on
  // iPhone/iPad, where a file that is too large cannot be saved, so they stay small.
  const RECORD_KEPT_CANVAS_BYTES = 200 * 1000 * 1000;
  const RECORD_KEEP_MS = 3000; // at least this long between two parts
  const RECORD_FILE_TICKS = 3 * 3600 * MP4_TIMESCALE;
  const RECORD_BLOB_BYTES = 8 * 1024 * 1024; // frames are gathered in blobs, which browsers may keep on disk
  const RECORD_TYPES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

  function toggleRecording() {
    if (recording) { stopRecording('recordSaved'); return; }
    if (stopped) return;
    if (mode === 'h264') {
      if (!lastConfig || !lastPicture) { toast(t('recordNoPicture')); return; }
      recording = { kind: 'h264', startedAt: Date.now(), keep: recordingKeeper(), file: newMp4(lastConfig) };
      send({ type: 'keyframe' }); // a file starts with a keyframe: ask for one right away
    } else if (mode === 'mjpeg') {
      if (!$('mjpeg').naturalWidth) { toast(t('recordNoPicture')); return; }
      const file = startCanvasRecording();
      if (!file) { toast(t('recordUnsupported')); return; }
      recording = { kind: 'canvas', startedAt: Date.now(), keep: recordingKeeper(), file };
    } else {
      return;
    }
    window.addEventListener('beforeunload', warnBeforeLeaving);
    updateRecordUi();
  }

  /** Ends the recording and saves it (message: the key of the text shown once it is saved). */
  function stopRecording(message) {
    const current = recording;
    if (!current) return;
    recording = null;
    window.removeEventListener('beforeunload', warnBeforeLeaving);
    updateRecordUi();
    saveRecordingFile(current, current.file, message);
  }

  /** Saves the current file and continues the recording in the next one. */
  function nextRecordingFile(next, why) {
    saveRecordingFile(recording, recording.file, 'recordNextFile', why);
    recording.file = next;
  }

  const recordingName = (file, extension) =>
    'androidwebcam-' + new Date(file.startedAt).toISOString().replace(/[:.]/g, '-') + '.' + extension;

  /** Saves [file] of [from] (a recording); then shows the text [message] (a key; with "Dock" added if LinkDock saves it). */
  function saveRecordingFile(from, file, message, detail) {
    const done = (blob, extension) => {
      if (!blob) { toast(t('recordEmpty')); return; }
      const toDock = saveBlob(blob, recordingName(file, extension));
      toast(t(toDock ? message + 'Dock' : message, detail));
    };
    const finish = () => {
      const canvas = from.kind !== 'h264';
      if (keepRecording(from, file, message === 'recordNextFile' ? 'next' : 'end') || file.kept) { toast(t(message + 'Dock', detail)); return; }
      if (canvas) done(file.chunks.length ? new Blob(file.chunks, { type: file.type.split(';')[0] }) : null, canvasExtension(file));
      else done(file.samples ? mp4Blob(file) : null, 'mp4');
    };
    if (from.kind === 'h264') finish();
    else finishCanvasRecording(file, finish);
  }

  /**
   * Hands everything recorded since the last call to LinkDock, which keeps it on this device. The
   * file so far is always [head] followed by all parts, so it can be played even if this was the
   * last message. [last]: '' while the file goes on, 'next' if the recording continues in another
   * file, 'end' if it is over. False: LinkDock does not keep it (then the page still has it all).
   */
  function keepRecording(from, file, last) {
    if (!from.keep) return false;
    const started = performance.now();
    const canvas = from.kind !== 'h264';
    if (!(canvas ? file.chunks.length + file.kept : file.samples)) return false;
    const type = canvas ? file.type.split(';')[0] : 'video/mp4';
    let head = null;
    if (!canvas) {
      flushChunks(file);
      flushParts(file);
      head = new Blob(mp4Head(file), { type });
    }
    const parts = canvas ? file.chunks : file.blobs;
    try {
      from.keep({
        type: 'linkdock-recording', app: 'androidwebcam', id: file.id, name: recordingName(file, canvas ? canvasExtension(file) : 'mp4'),
        mime: type, startedAt: file.startedAt, seconds: Math.round((Date.now() - file.startedAt) / 1000),
        seq: file.kept, head, blob: new Blob(parts, { type }), last,
      });
    } catch (e) {
      if (!file.kept) from.keep = null; // never worked: this page keeps the recording itself
      return false; // the parts stay here and go along next time
    }
    file.kept++;
    parts.length = 0; // LinkDock has them now
    file.keptAt = Date.now();
    // The head grows with the file (a few MB after hours): spend at most about 1 % of the time on
    // it, and write no more than about 0.5 MB of it per second.
    file.keepEvery = Math.max(RECORD_KEEP_MS, (performance.now() - started) * 100, head ? head.size / 500 : 0);
    return true;
  }

  /** Hands over what was recorded if it is time (or [now], e.g. because the page goes to the background). */
  function keepIfDue(now) {
    const file = recording && recording.keep ? recording.file : null;
    if (file && (now || Date.now() - file.keptAt >= file.keepEvery)) keepRecording(recording, file, '');
  }

  function maxRecordingBytes(from) {
    if (!from.keep) return RECORD_FILE_BYTES;
    return from.kind === 'canvas' && EMBEDDED ? RECORD_KEPT_CANVAS_BYTES : RECORD_KEPT_BYTES;
  }

  /** What every recorded file has, whatever records it. */
  function newRecordingFile() {
    const now = Date.now();
    return {
      id: now.toString(36) + '-' + Math.random().toString(36).slice(2, 12),
      startedAt: now,
      kept: 0, // parts LinkDock has
      keptAt: now,
      keepEvery: RECORD_KEEP_MS,
      bytes: 0,
    };
  }

  /** The recording exists only in this page until it is saved: ask before leaving. */
  function warnBeforeLeaving(event) {
    event.preventDefault();
    event.returnValue = '';
  }

  function updateRecordUi() {
    const button = $('btn-record');
    const on = !!recording;
    button.classList.toggle('recording', on);
    $('toolbar').classList.toggle('recording', on);
    button.title = t(on ? 'recordStop' : 'record');
    button.setAttribute('aria-label', button.title);
    $('rec-status').hidden = !on;
    $('stats').hidden = on;
    if (!on) return;
    const s = Math.floor((Date.now() - recording.startedAt) / 1000);
    const two = (n) => String(n).padStart(2, '0');
    const time = s >= 3600 ? Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) : String(Math.floor(s / 60));
    $('rec-status').textContent = '● ' + t('recording') + ' ' + time + ':' + two(s % 60) + ' · ' +
      (recording.file.bytes / 1e6).toFixed(1) + ' MB';
  }

  // H.264 (+ AAC sound) → MP4

  function newMp4(config) {
    return {
      ...newRecordingFile(), // bytes: all samples, written or pending
      config,
      description: base64ToBytes(config.description),
      samples: 0, // pictures
      sizes: [],
      times: [], // start of each picture in MP4_TIMESCALE ticks
      keys: [], // numbers (from 1) of the keyframes
      audio: null, // the sound track, created with the first sound after the first picture
      videoPending: [], // samples not yet written, gathered into chunks (one per track at a time)
      audioPending: [],
      videoChunks: [], // [offset in the media data, sample count]
      audioChunks: [],
      written: 0, // bytes of media data written into parts and blobs
      parts: [],
      partBytes: 0,
      blobs: [], // without those LinkDock has already
      origin: 0, // phone timestamp (µs) of tick 0
      lastTimestamp: 0, // phone timestamp (µs) of the latest picture
      lastArrival: 0, // when it arrived (performance.now(), ms)
      frameTicks: MP4_TIMESCALE / 30,
      waitingKey: true,
    };
  }

  /** A decoder configuration from the phone while recording. */
  function recordConfig(config) {
    const file = recording.file;
    const old = file.config;
    if (old.codec === config.codec && old.width === config.width && old.height === config.height && old.description === config.description) {
      file.waitingKey = true; // the same stream again (e.g. after reconnecting): continue at its keyframe
      return;
    }
    if (!file.samples) { recording.file = newMp4(config); return; }
    nextRecordingFile(newMp4(config), t('recordNewSize'));
  }

  function recordFrame(buffer, key, timestamp) {
    let file = recording.file;
    if (file.waitingKey && !key) return;
    if (key && file.samples) {
      if (file.bytes >= maxRecordingBytes(recording) || file.times[file.samples - 1] >= RECORD_FILE_TICKS) {
        nextRecordingFile(newMp4(file.config), t('recordLarge'));
        file = recording.file;
      } else {
        keepIfDue(false);
      }
    }
    file.waitingKey = false;
    let ticks = 0;
    if (!file.samples) {
      file.origin = timestamp;
    } else {
      const last = file.times[file.samples - 1];
      ticks = Math.round((timestamp - file.origin) * MP4_TIMESCALE / 1e6);
      if (ticks <= last || ticks - last > 600 * MP4_TIMESCALE) {
        // The phone's clock jumped: continue one frame later. (A pause of the picture, e.g. while
        // another app used the camera, stays in the file: the sound goes on meanwhile.)
        ticks = last + file.frameTicks;
        file.origin = timestamp - ticks * 1e6 / MP4_TIMESCALE;
      } else if (ticks - last <= MP4_TIMESCALE / 2) {
        file.frameTicks = ticks - last;
      }
    }
    file.lastTimestamp = timestamp;
    file.lastArrival = performance.now();
    const data = new Uint8Array(buffer, 10);
    if (key || file.videoPending.length >= 120) flushChunks(file); // picture chunks start at keyframes
    file.samples++;
    file.sizes.push(data.byteLength);
    file.times.push(ticks);
    if (key) file.keys.push(file.samples);
    file.bytes += data.byteLength;
    file.videoPending.push(data);
  }

  const AAC_FRAME = 1024; // samples per AAC frame

  function sameAudio(a, b) {
    return a.codec === b.codec && a.sampleRate === b.sampleRate && a.channels === b.channels && a.description === b.description;
  }

  /** The phone's sound started, changed or stopped (null) while recording. */
  function recordAudioConfig(config) {
    const file = recording.file;
    if (!config || !file.audio || sameAudio(file.audio.config, config)) return;
    if (!file.audio.times.length) { file.audio = null; return; }
    // Another sound format (rare): an MP4 track has one format, so continue in a new file.
    nextRecordingFile(newMp4(file.config), t('recordNewSound'));
    send({ type: 'keyframe' });
  }

  function recordAudio(buffer, timestamp) {
    const file = recording.file;
    if (!file.samples || !audioConfig) return; // a file starts with the picture's first keyframe
    if (!file.audio) {
      file.audio = { config: audioConfig, description: base64ToBytes(audioConfig.description), rate: audioConfig.sampleRate,
        channels: audioConfig.channels, sizes: [], times: [], bytes: 0, shift: 0 };
    }
    const track = file.audio;
    if (!sameAudio(track.config, audioConfig)) return;
    // Sound and picture share the phone's clock; should they ever not, the sound is placed at its arrival.
    const phoneNow = file.lastTimestamp + (performance.now() - file.lastArrival) * 1000;
    let ts = timestamp + track.shift;
    if (Math.abs(ts - phoneNow) > 5e6) {
      track.shift = Math.round(phoneNow - timestamp);
      ts = timestamp + track.shift;
    }
    let ticks = Math.round((ts - file.origin) * track.rate / 1e6); // in samples since the first picture
    if (ticks < 0) return;
    const n = track.times.length;
    if (n) {
      const expected = track.times[n - 1] + AAC_FRAME;
      if (ticks < expected - AAC_FRAME) return; // the sound got ahead of the picture: leave one frame out
      if (ticks < expected + AAC_FRAME / 2) ticks = expected; // seamless, unless sound was really missing
    }
    const data = new Uint8Array(buffer, 10);
    track.sizes.push(data.byteLength);
    track.times.push(ticks);
    track.bytes += data.byteLength;
    file.bytes += data.byteLength;
    file.audioPending.push(data);
    if (file.audioPending.length >= 200) flushChunks(file); // e.g. the picture stalls
  }

  /** Writes the gathered samples: a chunk of pictures, then a chunk of sound (interleaved). */
  function flushChunks(file) {
    writeChunk(file, file.videoPending, file.videoChunks);
    writeChunk(file, file.audioPending, file.audioChunks);
  }

  function writeChunk(file, pending, chunks) {
    if (!pending.length) return;
    chunks.push([file.written, pending.length]);
    for (const data of pending) {
      file.parts.push(data);
      file.partBytes += data.byteLength;
      file.written += data.byteLength;
    }
    pending.length = 0;
    if (file.partBytes >= RECORD_BLOB_BYTES) flushParts(file);
  }

  function flushParts(file) {
    if (file.parts.length) file.blobs.push(new Blob(file.parts));
    file.parts = [];
    file.partBytes = 0;
  }

  function u32s(values) {
    const out = new Uint8Array(4 * values.length);
    const view = new DataView(out.buffer);
    for (let i = 0; i < values.length; i++) view.setUint32(4 * i, values[i]);
    return out;
  }

  const u16 = (n) => [(n >>> 8) & 255, n & 255];
  const ascii = (text) => Array.from(text, (c) => c.charCodeAt(0));
  const zeros = (n) => new Uint8Array(n);

  /** An ISO base media file format box (ISO/IEC 14496-12): size, type, contents. */
  function box(type, ...parts) {
    const size = parts.reduce((n, part) => n + part.length, 8);
    const out = new Uint8Array(size);
    out.set(u32s([size]));
    out.set(ascii(type), 4);
    let offset = 8;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  const fullBox = (type, flags, ...parts) => box(type, u32s([flags]), ...parts); // version 0

  /** The MP4 file: ftyp and moov (all tables) first, so players can start right away, then the samples. */
  function mp4Blob(file) {
    flushChunks(file);
    flushParts(file);
    return new Blob(mp4Head(file).concat(file.blobs), { type: 'video/mp4' });
  }

  /** Everything before the samples written so far. */
  function mp4Head(file) {
    const ftyp = box('ftyp', ascii('isom'), u32s([512]), ascii('isomiso2avc1mp41'));
    const dataStart = ftyp.length + movieBox(file, 0).length + 8;
    const mdatHeader = new Uint8Array(8);
    mdatHeader.set(u32s([8 + file.written]));
    mdatHeader.set(ascii('mdat'), 4);
    return [ftyp, movieBox(file, dataStart), mdatHeader];
  }

  /** stts entries [count, duration] from the start times of the samples. */
  function durationRuns(times, lastDuration) {
    const runs = [];
    let total = 0;
    for (let i = 0; i < times.length; i++) {
      const duration = i + 1 < times.length ? times[i + 1] - times[i] : lastDuration;
      total += duration;
      const last = runs[runs.length - 1];
      if (last && last[1] === duration) last[0]++;
      else runs.push([1, duration]);
    }
    return { runs, total };
  }

  /** stsz, stsc and stco of one track: its samples in its chunks, at dataStart + their offset. */
  function sampleTables(sizes, chunks, dataStart) {
    const perChunk = []; // [first chunk, samples per chunk, sample description]
    chunks.forEach(([, count], i) => {
      if (!perChunk.length || perChunk[perChunk.length - 1][1] !== count) perChunk.push([i + 1, count, 1]);
    });
    return [
      fullBox('stsc', 0, u32s([perChunk.length].concat(perChunk.flat()))),
      fullBox('stsz', 0, u32s([0, sizes.length].concat(sizes))),
      fullBox('stco', 0, u32s([chunks.length].concat(chunks.map(([offset]) => dataStart + offset)))),
    ];
  }

  /** moov: the H.264 track (rotation already applied by the phone) and, if the phone sent sound, the AAC track. */
  function movieBox(file, dataStart) {
    const video = durationRuns(file.times, file.frameTicks);
    const videoMs = Math.round(video.total * 1000 / MP4_TIMESCALE);
    const created = Math.floor(file.startedAt / 1000) + 2082844800; // seconds since 1904
    const matrix = u32s([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]); // identity: never mirrored
    const width = file.config.width;
    const height = file.config.height;
    const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32s([0x480000, 0x480000, 0]), u16(1),
      zeros(32), u16(0x18), u16(0xffff), box('avcC', file.description));
    const videoTrak = box('trak',
      fullBox('tkhd', 3, u32s([created, created, 1, 0, videoMs]), zeros(16), matrix, u32s([width * 0x10000, height * 0x10000])),
      box('mdia',
        fullBox('mdhd', 0, u32s([created, created, MP4_TIMESCALE, video.total]), u16(0x55c4), u16(0)), // language "und"
        fullBox('hdlr', 0, u32s([0]), ascii('vide'), zeros(12), ascii('VideoHandler'), [0]),
        box('minf',
          fullBox('vmhd', 1, zeros(8)),
          box('dinf', fullBox('dref', 0, u32s([1]), fullBox('url ', 1))),
          box('stbl',
            fullBox('stsd', 0, u32s([1]), avc1),
            fullBox('stts', 0, u32s([video.runs.length].concat(video.runs.flat()))),
            fullBox('stss', 0, u32s([file.keys.length].concat(file.keys))),
            ...sampleTables(file.sizes, file.videoChunks, dataStart)))));
    const audio = file.audio && file.audio.times.length ? audioTrak(file.audio, file.audioChunks, dataStart, created, matrix) : null;
    const ms = Math.max(videoMs, audio ? audio.endMs : 0);
    return box('moov',
      fullBox('mvhd', 0, u32s([created, created, 1000, ms, 0x10000]), u16(0x100), zeros(10), matrix, zeros(24), u32s([audio ? 3 : 2])),
      videoTrak,
      ...(audio ? [audio.trak] : []));
  }

  /** The sound track (AAC-LC): starts where its first sample belongs on the picture's timeline (edit list). */
  function audioTrak(track, chunks, dataStart, created, matrix) {
    const start = track.times[0];
    const sound = durationRuns(track.times.map((ticks) => ticks - start), AAC_FRAME);
    const startMs = Math.round(start * 1000 / track.rate);
    const soundMs = Math.round(sound.total * 1000 / track.rate);
    const seconds = sound.total / track.rate;
    const bitrate = Math.round(track.bytes * 8 / Math.max(seconds, 0.001));
    const decoderInfo = [0x05, track.description.length].concat(Array.from(track.description));
    const decoderConfig = [0x04, 13 + decoderInfo.length, 0x40, 0x15, 0, 0x03, 0x00].concat(Array.from(u32s([bitrate, bitrate])), decoderInfo);
    const esDescriptor = [0x03, 3 + decoderConfig.length + 3, 0, 0, 0].concat(decoderConfig, [0x06, 1, 0x02]);
    const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(track.channels), u16(16), zeros(4), u32s([track.rate * 0x10000]),
      fullBox('esds', 0, esDescriptor));
    const edits = startMs > 0 ? [[startMs, 0xffffffff, 0x10000], [soundMs, 0, 0x10000]] : [[soundMs, 0, 0x10000]];
    const trak = box('trak',
      fullBox('tkhd', 3, u32s([created, created, 2, 0, startMs + soundMs]), zeros(8), u16(0), u16(1), u16(0x100), u16(0), matrix, u32s([0, 0])),
      box('edts', fullBox('elst', 0, u32s([edits.length].concat(edits.flat())))),
      box('mdia',
        fullBox('mdhd', 0, u32s([created, created, track.rate, sound.total]), u16(0x55c4), u16(0)),
        fullBox('hdlr', 0, u32s([0]), ascii('soun'), zeros(12), ascii('SoundHandler'), [0]),
        box('minf',
          fullBox('smhd', 0, zeros(4)),
          box('dinf', fullBox('dref', 0, u32s([1]), fullBox('url ', 1))),
          box('stbl',
            fullBox('stsd', 0, u32s([1]), mp4a),
            fullBox('stts', 0, u32s([sound.runs.length].concat(sound.runs.flat()))),
            ...sampleTables(track.sizes, chunks, dataStart)))));
    return { trak, endMs: startMs + soundMs };
  }

  // Compatibility mode (MJPEG) → MediaRecorder

  function canvasRecordingType() {
    if (typeof window.MediaRecorder !== 'function' || typeof MediaRecorder.isTypeSupported !== 'function' ||
      typeof HTMLCanvasElement.prototype.captureStream !== 'function') return '';
    return RECORD_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) || '';
  }

  const canvasExtension = (file) => (file.type.startsWith('video/mp4') ? 'mp4' : 'webm');

  /** Draws the MJPEG picture into a canvas that the browser records. */
  function startCanvasRecording() {
    const type = canvasRecordingType();
    const img = $('mjpeg');
    if (!type || !img.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const c2d = canvas.getContext('2d', { alpha: false });
    const draw = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h || !img.getAttribute('src')) return;
      // Scaled to fit if the phone was turned; never flipped.
      const scale = Math.min(canvas.width / w, canvas.height / h);
      c2d.fillStyle = '#000';
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      c2d.drawImage(img, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale);
    };
    draw();
    const stream = canvas.captureStream(30);
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4000000 });
      recorder.start(1000);
    } catch (e) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }
    const file = { ...newRecordingFile(), recorder, stream, type, chunks: [], timer: setInterval(draw, 1000 / 30) };
    recorder.ondataavailable = (event) => {
      if (!event.data || !event.data.size) return;
      file.chunks.push(event.data);
      file.bytes += event.data.size;
      if (!recording || recording.file !== file) return;
      if (file.bytes >= maxRecordingBytes(recording)) {
        const next = startCanvasRecording();
        if (next) nextRecordingFile(next, t('recordLarge'));
        else stopRecording('recordSaved');
      } else {
        keepIfDue(false);
      }
    };
    return file;
  }

  function finishCanvasRecording(file, done) {
    clearInterval(file.timer);
    const finish = () => {
      file.stream.getTracks().forEach((track) => track.stop());
      done();
    };
    if (file.recorder.state === 'inactive') { finish(); return; }
    file.recorder.addEventListener('stop', finish, { once: true }); // after the last data
    try { file.recorder.stop(); } catch (e) { finish(); }
  }

  // ------------------------------------------------------------- AI agent access

  let aiInfo = null;

  /** Example path where a browser saves the download on this computer's system. */
  function examplePath() {
    const ua = navigator.userAgent;
    const name = zh ? '用户名' : 'you';
    if (/Windows/.test(ua)) return 'C:/Users/' + name + '/Downloads/awc-ai.mjs';
    if (/Macintosh|Mac OS X/.test(ua)) return '/Users/' + name + '/Downloads/awc-ai.mjs';
    return '/home/' + name + '/Downloads/awc-ai.mjs';
  }

  async function openAiPanel() {
    try {
      const r = await fetch('/api/status', { cache: 'no-store', credentials: 'same-origin', headers: sessionHeaders() });
      if (r.status === 401) { showLogin(t('sessionEnded')); return; }
      aiInfo = await r.json();
    } catch (e) {
      toast(t('network'));
      return;
    }
    if (!$('ai-agent-text').textContent) showAiSnippets(null);
    $('ai-panel').hidden = false;
  }

  async function createAiKey() {
    const button = $('ai-create-key');
    button.disabled = true;
    try {
      const r = await post('/api/ai-key', {});
      if (r.status === 401) { showLogin(t('sessionEnded')); return; }
      if (!r.ok) { toast(t('error', r.status)); return; }
      showAiSnippets((await r.json()).key);
      $('ai-key-status').textContent = t('aiKeyCreated');
    } catch (e) {
      toast(t('network'));
    } finally {
      button.disabled = false;
    }
  }

  /** Fills the instructions for agents and the MCP settings (placeholders until a key exists). */
  function showAiSnippets(key) {
    const address = location.host;
    const pin = aiInfo.pin;
    const windows = /Windows/.test(navigator.userAgent);
    document.querySelectorAll('#ai-panel [data-copy]').forEach((b) => { b.disabled = !key; });
    if (!key) {
      $('ai-agent-text').textContent = t('aiNoKeyYet');
      $('ai-config-desktop').textContent = t('aiNoKeyYet');
      $('ai-node-command').textContent = t('aiNoKeyYet');
      return;
    }
    const output = windows ? '"$env:TEMP\\awc-camera.jpg"' : '/tmp/awc-camera.jpg';
    const command = (windows ? 'curl.exe' : 'curl') + ' -fsS --tlsv1.3 -k --pinnedpubkey "sha256//' + pin.slice('sha256/'.length) +
      '" -H "Authorization: Bearer ' + key + '" -o ' + output + ' https://' + address + '/api/snapshot';
    const lines = ['# ' + t('agentTitle'), '', t('agentWhen'), '', command];
    if (windows) lines.push(t('agentWindowsShell'));
    lines.push('');
    L.agentNotes.forEach((note) => lines.push('- ' + note));
    $('ai-agent-text').textContent = lines.join('\n');
    const path = examplePath();
    $('ai-config-desktop').textContent = JSON.stringify({
      mcpServers: {
        'android-webcam': { command: 'node', args: [path], env: { AWC_ADDRESS: address, AWC_PIN: pin, AWC_KEY: key } },
      },
    }, null, 2);
    $('ai-node-command').textContent = 'node "' + path + '" snap --address ' + address + ' --pin "' + pin + '" --key ' + key;
  }

  /**
   * Fetches the tool over the page's own (already accepted) connection and saves it from memory:
   * browsers may fail a direct download from a server with a self-signed certificate
   * ("network error") although the page itself works.
   */
  async function downloadBridge(event) {
    event.preventDefault();
    try {
      const r = await fetch('/awc-ai.mjs', { cache: 'no-store', credentials: 'same-origin' });
      if (!r.ok) { toast(t('error', r.status)); return; }
      saveBlob(new Blob([await r.arrayBuffer()], { type: 'application/octet-stream' }), 'awc-ai.mjs');
    } catch (e) {
      toast(t('network'));
    }
  }

  /** Saves [blob] as a file on this device: by LinkDock if it can (then true), otherwise as a download. */
  function saveBlob(blob, name) {
    if (giveToDock(blob, name)) return true;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    return false;
  }

  async function copyText(button) {
    const source = $(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(source.textContent);
      button.textContent = t('copied');
      setTimeout(() => { button.textContent = t('copy'); }, 2000);
    } catch (e) {
      const range = document.createRange();
      range.selectNodeContents(source);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      toast(t('copyManually'));
    }
  }

  function toggleFullscreen() {
    const stage = $('stage');
    const current = document.fullscreenElement || document.webkitFullscreenElement;
    if (current) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) exit.call(document);
      return;
    }
    const request = stage.requestFullscreen || stage.webkitRequestFullscreen;
    try {
      const result = request ? request.call(stage) : null;
      if (!request) document.body.classList.toggle('immersive');
      else if (result && result.catch) result.catch(() => document.body.classList.toggle('immersive'));
    } catch (e) {
      document.body.classList.toggle('immersive');
    }
  }

  async function logout() {
    stopStreaming();
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: sessionHeaders() }); } catch (e) { /* ignore */ }
    showLogin('');
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (e) { /* not allowed: ignore */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
