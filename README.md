# Android WebCam

把安卓手机的**后置摄像头**变成局域网里的安全网络摄像头：同一 Wi‑Fi（或手机热点）下的电脑、平板、另一台手机，用浏览器打开一个地址就能实时观看，带声音，可以截图和录像。观看端不用装任何软件，画面默认不经过任何云端，传输全程加密（TLS 1.3），画面永不镜像。

当前版本：v1.11.0（[更新说明](CHANGELOG.md)）

## 下载、安装与升级

1. 打开本仓库的 [Releases](../../releases) 页面，下载最新的 `AndroidWebCam-vX.Y.Z.apk`。
2. 在手机上安装（需要允许“安装未知应用”）。
3. 以后有更新时，下载新版本直接安装即可**覆盖升级**，设置会保留。

最低系统要求 Android 11；开发和测试以 OnePlus Nord N10 5G（Android 11 / OxygenOS 11）为准。

所有正式版 APK 都用同一把密钥签名。请只安装签名证书 SHA‑256 指纹为下面这个值的 APK（GitHub Actions 发版时会强制校验，不一致就拒绝发布；每个 Release 还附带 `SHA256SUMS.txt`）：

```
90:50:AE:5D:8D:5A:43:D9:E6:64:1B:34:A9:6A:0D:8C:2E:CA:44:7B:9F:1C:8D:C5:72:FE:79:0C:A7:E4:44:EB
```

电脑上可以用 `apksigner verify --print-certs AndroidWebCam-vX.Y.Z.apk` 核对（输出里的 `SHA-256 digest` 去掉冒号、转小写后应一致）。

## 文档

- [使用说明](docs/usage.md)：开始推流、在浏览器里观看、声音、截图和录像、长时间推流的设置
- [让 AI 看到画面](docs/ai-access.md)：电脑上或云端的 AI agent 取单张画面（可选）
- [安全与隐私](docs/security.md)：安全设计和与其他方案的对比
- [开发与发版](docs/development.md)：构建、发版流程、版本号规范、测试
- [更新说明](CHANGELOG.md)：每个版本改了什么
