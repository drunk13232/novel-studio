# Novel Studio 2.37.0 Preview · Windows 安装指南

[下载与版本说明](https://github.com/drunk13232/novel-studio/releases/tag/v2.37.0-preview) · [SHA-256 校验清单](https://github.com/drunk13232/novel-studio/releases/download/v2.37.0-preview/SHA256SUMS.txt) · [English](#english)

需要 Windows x64 和 Microsoft WebView2 Runtime。安装版和便携版均可离线写作，无需另装 Python、Node.js 或登录 AI 服务。两个版本都尚未签名。若系统发出警告，请核对来源与校验值，保留安全防护。

## 升级前

1. 备份作品和数据目录，记下原来的数据位置，然后正常退出旧版。
2. 为新版准备一个空的程序目录。程序与数据请分开放置，保留原有的数据目录。旧版程序可以保留。
3. 在下载目录打开 PowerShell，运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\NovelStudio-2.37.0-Setup.exe`。如果下载了便携版，把文件名换成 `NovelStudio-Windows.zip`。与上方清单中同名文件的 SHA-256 比对。若不一致，请停止安装。

## 选择一种方式

- **安装版**　运行 `NovelStudio-2.37.0-Setup.exe`。先选程序目录，再选数据目录。程序路径过长时请选择较短的目录。首次安装可使用默认数据位置 `%LOCALAPPDATA%\NovelStudio`。升级时如果数据存放在其他位置，请选原有目录。按需创建快捷方式，安装完成后自行启动。
- **便携版**　将 `NovelStudio-Windows.zip` 完整解压到新的可写目录，保留 `_internal` 等配套文件，进入 `NovelStudio` 文件夹运行 `NovelStudio.exe`。便携版免安装，作品目录仍应单独备份。

首次启动后先核对书架和作品目录。找不到旧作品时，先检查目录设置和备份，避免覆盖原文件。卸载程序只移除安装清单内的程序文件和对应的系统集成。

## English

Use Windows x64 with Microsoft WebView2 Runtime. Both editions support offline writing without an AI account or a development environment. Back up your manuscripts and note your data directory before closing the old version. Keep your data outside the program directory.

Both Windows downloads are unsigned. Check the SHA-256 digest against the [published checksums](https://github.com/drunk13232/novel-studio/releases/download/v2.37.0-preview/SHA256SUMS.txt) using `Get-FileHash -Algorithm SHA256 -LiteralPath .\NovelStudio-2.37.0-Setup.exe` in PowerShell. Substitute `NovelStudio-Windows.zip` for the portable edition. Stop if the digest differs and keep security protections enabled.

- **Installer** — Run Setup as the current user. Choose a short, empty program directory, then select your existing data directory or use the default `%LOCALAPPDATA%\NovelStudio` for a new installation. Shortcuts are optional. Start the app after setup completes.
- **Portable** — Extract the entire ZIP to a new writable directory. Keep `_internal` beside `NovelStudio.exe`. Run the executable inside the extracted `NovelStudio` folder. Verify your bookshelf and data location before continuing work.

Optional AI services, ComfyUI, Pandoc, system voices and private Live2D assets have separate requirements. No proprietary Cubism Core or private character models are included. Keep private work, credentials and raw logs out of Issues.

[Development](docs/DEVELOPMENT.md) · [Windows build](docs/WINDOWS-BUILD.md) · [Installer details](desktop/INSTALLER.md) · [Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

The software license does not apply to your writing.
