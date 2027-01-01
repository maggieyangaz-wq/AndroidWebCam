# Android WebCam — instructions for Claude sessions

Android app that streams the rear camera to browsers on the local network (see README.md; details in docs/).
Talk to the user in Chinese. Develop directly on `main`.

## Release procedure (always automatic — never wait for the user to ask)

Every change that affects the app ends in a published release, in exactly this order:

- The user's rule: a change the user asked for is pushed and released without asking first (the
  project rule "don't change the app or push on your own" only covers changes nobody asked for).
  Every test, including the emulator tests, must pass before publishing (step 3); never publish
  untested. Never ask the user to test, install or look at a draft. When done, reply with the
  release link and one sentence on the test result.

1. Before pushing: raise `VERSION` following the version convention (docs/development.md "版本号规范":
   PATCH for fixes, MINOR for compatible features, MAJOR for incompatible changes) and add the
   version's section to `CHANGELOG.md` (Chinese, written for the user), and change README.md's
   "当前版本" line to the new version. That line is the only README change a release makes: new
   features go in CHANGELOG.md, how-to and details in the matching file under docs/ (keep README
   short; the user's wish, Dec 2026; `tools/verify-release.sh` checks the line). `tools/release-version.sh`
   and `./gradlew :core:test :app:testReleaseUnitTest :app:lintRelease` must pass.
2. Push to `main`. The workflow "Build and sign (draft release)" (`.github/workflows/release.yml`)
   builds and signs the APK and creates a **draft** release `vMAJOR.MINOR.PATCH`. Watch it with the
   GitHub MCP tools (`actions_list`, `get_job_logs`, `list_releases`). If it fails, fix and push again.
3. The draft's commit is tested on GitHub's Linux runners (with KVM): the workflow "Test release
   candidate" (`.github/workflows/test-release.yml`) starts by itself on the same push
   and runs `tools/verify-release.sh` on exactly that commit: unit tests + lint, the browser
   end-to-end test, the cloud relay tests (local Workers runtime) and, on an Android 11 (API 30) and
   an Android 17 (API 37) emulator (both phones in use must work; the user's word, Jan 2027), the
   functional end-to-end test and the upgrade-install tests (in-place update keeps
   settings and TLS certificate; release build installs over the previous release; downgrade
   refused). The user's choice (Dec 2026): this run is the test gate, because Claude's cloud
   environments cannot download the Android SDK. It runs on every push to main and every pull request
   (the repo is public, so runner minutes are free; the user's word, Dec 2026), and can be started
   by hand with input `ref` = the full commit SHA.
   Where an environment can run it, `EMULATOR_ACCEL=off tools/verify-release.sh` locally is the same check.
4. Only when that run passed: run the workflow "Publish tested release" (`publish-release.yml`, input
   `tag`). It refuses to publish unless "Test release candidate" passed on the draft's commit (or
   `local_tests_passed` is set after a local `ALL CHECKS PASSED`). Confirm the release is published
   (not a draft), then tell the user the version and what changed.
5. If anything fails: fix it and push again with the same version (the new draft replaces the old
   one), and step 3 runs again by itself.
   Never publish a draft whose tests did not all pass.

Test-only, tool and documentation changes do not create drafts (see the `paths` filter in
release.yml), but they are tested.

## Invariants

- `applicationId` is `app.androidwebcam` forever, and the signing key never changes; otherwise
  updates cannot be installed over older versions. The key exists only in the GitHub secrets
  `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` (alias `androidwebcam`); the pinned
  certificate SHA-256 is in README.md and both workflows.
- Versions only increase and a published version is never reused; versionCode =
  MAJOR × 1000000 + MINOR × 1000 + PATCH (enforced by `tools/release-version.sh`). All releases before
  1.10.2 (1.0.3 to 1.10.1) were withdrawn and their tags deleted (Dec 2026, privacy); CHANGELOG.md still lists them, so the
  version check and the upgrade test (previous release) also go by CHANGELOG.md.
- Tests run in GitHub Actions on every push to main and every pull request (test-release.yml); no
  Actions caches or artifacts (APKs go only to Releases).
  Downloads in the tests (Gradle, Maven, SDK, npm, Playwright) go through
  `tools/retry-download.sh`, which retries only network refusals (429/5xx, resets, timeouts).
- No personal information (user names, GitHub account) in code, package names or the APK.
  The repo is public, and so are its PR texts, workflow run names and logs. Keep out of all of them
  anything that names or hints at the owner's private addresses (the relay host, the Cloudflare
  account's workers.dev subdomain, LinkDock's address) or the owner's other apps; examples and tests
  use `example.*` names. PR descriptions name no person. The owner will not change the relay host or
  LinkDock's address to fix a leak (Dec 2026): never propose it.
- Rear camera only, picture never mirrored; LAN only (mobile data, VPN and loopback refused);
  no analytics or ads. Microphone only for live sound to H.264 viewers in the LAN (setting "Sound",
  used only while someone watches the live video); AI agents, single pictures and the cloud relay
  never get sound, and the phone stores nothing. No outbound connections, with one opt-in exception: with
  "cloud AI access" turned on, while streaming, one TLS connection to the user's own relay
  (`relay/worker.js`); the phone authenticates with its Keystore key and pictures are end-to-end
  encrypted per cloud agent, so the relay never sees them. Live video never leaves the LAN.
- Only LinkDock (the owner's multi-app web page) may embed the viewer: `frame-ancestors` names it only
  when the page request comes from it, and the code keeps only a deliberately slow scrypt hash of
  its address (`SlowOriginCheck`; never a fast hash such as SHA-256, which can be guessed; the address
  itself stays out of this public repo). The phone's LAN CA (iPhone/iPad trust it once for
  LinkDock) keeps its critical name constraints: private IPv4 ranges only, no DNS names.
- Target devices: OnePlus Nord N10 5G, Android 11 (API 30), and Google Pixel, Android 17 (API 37): every
  feature is for both and is tested on both; minSdk 30 (older Android versions were dropped in 1.5.1).
