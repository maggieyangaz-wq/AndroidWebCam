# 开发与发版

构建、发版流程、版本号规范、测试和图标。

## 构建与发版（GitHub Actions）

发版流程：**签名 → 出安装包 → 生成 Release 草稿 → 全部测试通过 → 正式发布**。测试也在 GitHub Actions 里跑：每次推送到 `main` 和每个 Pull Request 都会跑。

1. `main` 分支上有会进入 APK 的改动（`app/src/main`、`core/src/main`、Gradle 配置、`VERSION`、工作流本身）时，自动运行 [`release.yml`](../.github/workflows/release.yml)：检查版本号规范 → 构建 release APK → 用仓库 Secrets 里的密钥签名 → 校验签名证书指纹和版本号 → 创建 **Release 草稿**（附 APK 和 `SHA256SUMS.txt`，更新内容取自 `CHANGELOG.md`；草稿不公开，旧的未发布草稿会被删除）。只改测试或文档不会触发；也可以在 Actions 页面手动运行。
2. 同一次推送会自动运行 [`test-release.yml`](../.github/workflows/test-release.yml)（“Test release candidate”）：在 GitHub 的 Linux 机器上（带 KVM 加速）对这个提交（也就是草稿的提交）执行全部测试，即 `tools/verify-release.sh`：单元测试、Lint、浏览器端到端测试、云端中转站测试，以及 **Android 11 模拟器端到端测试和覆盖升级测试**（见下方“测试”）。每个 Pull Request 也会跑；也可以在 Actions 页面手动运行（输入要测的完整提交 SHA）。
3. 测试全部通过后，运行 [`publish-release.yml`](../.github/workflows/publish-release.yml)（“Publish tested release”，输入版本号，如 `v1.2.0`）：它先确认 “Test release candidate” 在草稿的那个提交上通过了，否则拒绝发布；再重新下载草稿里的 APK，核对 SHA‑256 和签名证书指纹，然后把草稿转为正式 Release（此时才创建 tag、对外可见）。测试不通过的草稿不会发布，修复后的新草稿会替换它。

- 版本号：见下方“版本号规范”。
- 下载 Gradle、依赖、Android SDK 和浏览器时，服务器偶尔会拒绝（请求太多或 502）。测试流程会先把需要的东西下载好，遇到这种情况等一会儿再试（最多 5 次，间隔 30 秒起逐次加倍，见 [`tools/retry-download.sh`](../tools/retry-download.sh)）；编译错误、测试失败不会重试。
- **不占用 Actions 存储额度**：不使用 Actions 缓存、不上传构建产物（artifact），APK 只发布到 Releases（Release 附件不计入 Actions 存储额度）。仓库是公开的，GitHub 托管运行器的分钟数也不收费。
- 需要的仓库 Secrets：`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`（PKCS12，别名 `androidwebcam`）。密钥只保存在 GitHub Secrets 中，请勿提交到仓库（`.gitignore` 已屏蔽常见密钥文件）。
- 依赖尽量少：AndroidX/Compose（Google）+ ZXing core（本地生成二维码）；HTTP/TLS/WebSocket 服务器是自己实现的，没有引入第三方网络库。Gradle Wrapper 和 Actions 均做了校验/固定版本。

## 版本号规范

版本号采用[语义化版本](https://semver.org/lang/zh-CN/)：`主版本.次版本.修订号`（例如 `1.2.0`），写在仓库根目录的 [`VERSION`](../VERSION) 文件里，发布的 tag 是 `v1.2.0`。每次发布按改动的性质升级其中一位：

| 改动 | 升级 | 例子 |
| --- | --- | --- |
| 只修 bug、提升稳定性或性能、小的文案/翻译修正 | 修订号：1.2.0 → 1.2.1 | 修复某些手机上的黑屏 |
| 新功能或明显的行为变化，并且兼容旧版本：旧设置、观看页面、AI 连接工具的配置、覆盖升级都照常可用 | 次版本：1.2.1 → 1.3.0（修订号归零） | 新增“让 AI 看到画面” |
| 不兼容的变化：提高最低 Android 版本、升级后需要重新设置（设置被重置、要重新配置 AI 连接工具）、旧版连接工具不能再用、移除功能 | 主版本：1.3.0 → 2.0.0（其余归零） | 最低要求改为 Android 12 |
| 只改测试、工具或文档，APK 不变 | 不发版 | |

- 一次发布包含多种改动时，按最高的那一级升级。
- 例外：只是收回之前临时放宽的支持范围、没有在用的设备受影响时，按修订号升级。
- 实际例子：1.4.0 增加对 Android 6 的支持（降低最低版本，旧手机也能装，兼容）→ 次版本；1.5.1 收回这项临时支持、改为只支持 Android 11 及以上（在用的一加是 Android 11，不受影响）→ 修订号。
- 正式发布后，这个版本号不再使用。草稿测试没通过时，修复后仍用同一个版本号，新草稿会替换旧草稿。
- 每个版本都要在 [`CHANGELOG.md`](../CHANGELOG.md) 写一段面向用户的中文更新说明，Release 页面的“更新内容”就取自这里。
- versionCode（安卓用来判断能否覆盖升级的内部编号）由版本号算出：`主版本 × 1000000 + 次版本 × 1000 + 修订号`，例如 1.2.3 → 1002003。版本号只增不减，versionCode 也就只增不减，新版本总能覆盖安装旧版本。这套规范之前发布的 v1.0.3、v1.0.7、v1.0.10，versionCode 分别是 3、7、10，都更小。
- 这些规则由 [`tools/release-version.sh`](../tools/release-version.sh) 自动检查：APK 有改动但没升版本号、版本号变小、格式不对或缺少更新说明时，GitHub Actions 不会生成草稿，本地验证脚本也会失败。
- 包名（`app.androidwebcam`）和签名密钥永远不变，与版本号无关。
- 发版时 [README](../README.md) 只改“当前版本”那一行（和 `VERSION` 一致，`tools/verify-release.sh` 会检查），不往 README 里加内容：新功能写进 `CHANGELOG.md`，用法和说明写进 `docs/` 里对应的文档。

本地构建：

```bash
./gradlew :core:test :app:assembleDebug
```

## 测试（在开发环境中执行，通过后才正式发布）

一条命令完成全部检查（没有 KVM 的机器加 `EMULATOR_ACCEL=off`），最后输出 `ALL CHECKS PASSED` 才会发布：

```bash
tools/verify-release.sh
```

- 单元测试 + Android Lint：证书与 TLS 1.3 握手（含拒绝 TLS 1.2）、HTTP 解析的各种畸形请求、慢速请求和单设备连接上限、WebSocket、登录锁定/一次性二维码/会话、H.264 码流处理、旋转不会镜像、编码器尺寸回退、观看页的手机电量（只给已登录的观看者，连上时和变化时推送）等；Lint 同时检查 core 模块的 API 兼容性。
- 浏览器端到端测试（`tools/run-browser-tests.sh`）：嵌在 LinkDock 里（`tools/embedded-e2e.cjs`：只有允许的网站能嵌入，别的网站被 CSP 拦下；嵌入页的 cookie 用不了，靠页面自己保存的令牌登录、看 H.264 和兼容模式画面、重新载入后仍登录、退出后令牌失效）；用测试视频验证网页登录、H.264/MJPEG 播放（H.264 画面不用低延迟“直接上屏”画布，只显示画好的完整画面）、WebSocket 不通时自动切换 MJPEG、一次性二维码、CSP 无违规、手机失联（连接还在但没有应答）时几秒内清除画面并显示“信号已断开”（H.264 和 MJPEG）、会话被手机结束后必须用访问码重连、手机在线但没有画面时显示提示、“让 AI 看到画面”面板（生成 AI 访问密钥，并真实运行给 agent 的说明里的 curl 命令取画面）；录像（用 ffprobe/ffmpeg 检查保存的 MP4：H.264、尺寸、时长和帧率、第一帧是关键帧、完整解码无错误，AAC 声音轨的格式、和画面同步、完整解码、音量，录像期间不发出任何请求；画面尺寸变化时保存并接着录新文件，手机失联时自动停止并保存，两个文件都有声音；兼容模式下由浏览器录制）；声音（登录后自动出声、静音和恢复、浏览器要求先点页面时不出声并提示、点一下后出声；兼容模式没有声音）；手机电量（H.264 和兼容模式都显示在画面上、全屏也在、手机屏幕尺寸下不越界，电量低变红、充电显示 ⚡，无效数据不显示，手机失联时清除、恢复后重新显示）；并像 AI 应用一样测试连接工具 `awc-ai.mjs`（MCP 和 `snap` 命令、AI 密钥、访问码、限速、公钥不匹配和非局域网地址被拒绝）。
- 云端中转站测试（`tools/run-relay-tests.sh`，在 Cloudflare 的本地运行环境里跑 [`relay/worker.js`](../relay/worker.js)）：手机认证（未知手机、伪造签名、重放挑战被拒）、令牌核对、限速、撤销、手机掉线、手机静默失联（连接没关但不再 ping）后判为离线、新连接替换旧连接、未认证连接超时；并用手机端真正的连接客户端和 App 生成的取图命令端到端取图解密，确认中转站只看到密文、旧画面会被拒绝。
- **Android 11（API 30）模拟器测试**（`tools/run-device-tests.sh`）：
  1. 功能端到端：真实启动前台服务、相机、GPU 旋转、H.264 编码和 TLS 服务，通过模拟器的局域网地址登录、拉取 H.264 关键帧（并用 Android 解码器解码）、声音（AAC，用 Android 解码器解码，和画面同一个时钟；有人看实时画面时才用麦克风，观看者离开、只取单张画面时都不用）和 MJPEG 画面，观看页收到手机电量，并用 `dumpsys battery` 模拟电量和充电状态变化、确认观看页显示的电量跟着 Android 系统变化，确认 TLS 私钥在 Android Keystore 中、画面为竖屏、回环连接被拒绝；推流时保持亮屏，无操作后自动进入黑屏待机（亮度最低），上述拉流检查都在黑屏待机状态下进行，退出后亮度恢复；单张画面接口（登录或 AI 访问密钥才能用、竖屏 JPEG、手机记录取画面、撤销后密钥失效）和公钥 pin 与 TLS 密钥一致；在有观看者（H.264、MJPEG）和取画面请求时点“停止推流”，App 不会闪退、正常回到未推流状态（这一项关掉了声音：只传画面、不用麦克风）；推流中关闭 Wi‑Fi 后会话立即结束、访问码更换，恢复网络后旧会话和旧访问码都被拒绝、新访问码可用；
  2. **覆盖升级安装**：旧版本运行后用 `adb install -r` 安装新版本，确认是原地升级（不是重装）、设置保留、HTTPS 证书指纹不变（升级后浏览器不会再次提示证书）、推流正常；
  3. **正式版覆盖升级**：用上一个正式发布版本的代码构建旧 APK，新版本覆盖安装成功并能正常启动，且旧版本无法降级覆盖新版本。

### 真机测试清单（以 OnePlus Nord N10 5G / Android 11 为准）

1. 安装 Release 中的 APK，打开后点“开始推流”，允许相机权限，预览正常。
2. 电脑浏览器打开显示的地址，核对证书指纹后继续，输入访问码，能看到画面；状态栏显示约 720p、30 fps。
3. **镜像检查**：把一本书或写字的纸对着后置摄像头，网页上的文字应能正常阅读（不是反的）；人举右手，画面中右手在画面左侧（和拍照一致）。
4. 把手机横过来放稳约 1 秒，网页画面自动变为横屏且方向正确。
5. 推流后不操作手机：1 分钟后自动黑屏待机，屏幕不会熄灭，网页画面持续 1 小时以上（超过 OxygenOS 30 分钟的亮屏上限）；轻点两下回到正常界面。
6. 关闭“推流时保持亮屏”，按电源键熄屏 5 分钟，网页画面持续；通知栏显示观看人数。
7. 用另一台手机扫描二维码直接进入；再扫一次同一个二维码应提示已失效。
8. 输错访问码 5 次，应提示锁定；手机收到安全提醒。
9. 关闭手机 Wi‑Fi 只用移动数据时，地址列表为空，外部无法连接。
10. 从 Release 下载新版本直接安装，能覆盖升级。
11. （可选）电脑浏览器打开 🤖 生成密钥，把说明交给 Codex、Claude Code 等 agent，问“摄像头拍到了什么？”，agent 能描述画面；手机“观看者”卡片显示 AI 访问和取画面记录。
12. App 底部显示的版本号与 Release 一致。
13. 观看中关闭手机 Wi‑Fi（或点“停止推流”）：观看页面几秒内显示“信号已断开，需要重新连接”，不会停在最后一帧；重新打开 Wi‑Fi 后手机显示新的访问码，旧访问码无效，输入新访问码后恢复观看。
14. 观看页面点红点按钮录像约 10 秒，再点一次停止：浏览器下载一个 MP4，在电脑和手机上都能播放，画面和直播一样、不是镜像，有声音且和画面同步；录像中把手机横过来，前一段自动保存，接着录到新文件。
15. 观看页面能听到手机周围的声音，点 🔊 能静音；App 和通知栏显示“麦克风使用中”，观看页关掉后不再显示；设置里关掉“声音（麦克风）”后只有画面。
16. 观看页面右上角显示的电量和手机状态栏一致；插上充电器后几秒内变绿并显示 ⚡，拔掉后恢复。
17. iPhone/iPad：按[使用说明](usage.md#在-iphoneipad-的-linkdock-里打开)装好局域网证书后，在 LinkDock 网页版里扫手机的二维码，画面直接显示在 LinkDock 里（没有证书提示），切到别的应用再切回来画面还在。

## 图标

App 图标的原图是 [`design/app-icon.png`](../design/app-icon.png)。修改原图后运行 `python3 tools/make-icons.py`（需要 Pillow 和 numpy），会重新生成 App 的自适应图标（各分辨率的前景层和背景层，主体缩放到各种桌面图标形状都不会被裁切的安全区内）和观看网页的图标。

图标中的 Android 机器人源自 Google 创作并分享的作品，依据[知识共享署名 3.0 许可](https://creativecommons.org/licenses/by/3.0/)使用（The Android robot is reproduced or modified from work created and shared by Google and used according to terms described in the Creative Commons 3.0 Attribution License）。
