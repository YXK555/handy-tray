<div align="center">

![随手托盘：文件、截图和剪贴板的桌面收纳入口](docs/images/hero.png)

# 随手托盘 · Handy Tray

**零散的东西，放到顺手的地方。**

一个独立的 Windows 悬浮球，收好临时文件、新截图和复制记录。<br>拖进来，随时找；需要时，再拖出去。

[![最新版本](https://img.shields.io/github/v/release/YXK555/handy-tray?style=flat-square&color=668969&label=release)](https://github.com/YXK555/handy-tray/releases/latest) ![Windows x64](https://img.shields.io/badge/Windows-x64-6b88a0?style=flat-square) ![本地保存](https://img.shields.io/badge/数据-本地保存-8a9b6b?style=flat-square)

**[下载使用](https://github.com/YXK555/handy-tray/releases/latest)** · **[三步上手](#三步上手)** · **[效果预览](#效果预览)** · **[反馈建议](https://github.com/YXK555/handy-tray/issues)**

</div>

## 下载使用

适用于 **Windows x64**，无需注册账号。普通使用不需要安装 Node.js 或其他开发工具。

| 选择 | 下载 | 怎么启动 |
| --- | --- | --- |
| **安装版** | [下载 EXE](https://github.com/YXK555/handy-tray/releases/download/v0.1.6/Handy-Tray-0.1.6-x64.exe) | 运行安装程序，完成后打开“随手托盘” |
| **免安装版** | [下载 ZIP](https://github.com/YXK555/handy-tray/releases/download/v0.1.6/Handy-Tray-0.1.6-x64.zip) | 完整解压，双击 `Handy Tray.exe` |

当前下载为 **v0.1.6**，已修复托盘收回瞬间的画面闪动。[全部版本与 SHA-256 校验文件 →](https://github.com/YXK555/handy-tray/releases)

## 一个入口，三种收纳

| 文件中转 | 截图收纳 | 剪贴板记录 |
| --- | --- | --- |
| 临时要发的文档、素材，先拖进来 | 新截图自动归拢，也能手动添加旧图 | 自动记下新复制的文字、链接和图片 |
| 文件副本可拖到文件夹或接受文件拖放的应用 | 缩略图浏览，点击预览，按住图片拖出 | 搜索历史内容，点击复制，继续使用 |

- **顺手的悬浮球**：自由拖动，靠近屏幕边缘会吸附并半隐藏；鼠标移上去再展开。
- **连贯的展开动画**：托盘从悬浮球的位置展开，收起时缩回球里；打开的窗口也可以拖动。
- **自己决定怎么显示**：调整大小、透明度和外观，也可选择点击其他区域后自动收起。
- **常用内容留在手边**：固定、搜索、只看固定、一键清理未固定内容，支持撤销最近一次移除。
- **内容保存在本机**：面板收起后继续收集，剪贴板和截图收集可分别暂停。

## 效果预览

以下为应用实际界面，文件名、文字及图片均使用演示内容。点击图片可查看大图。

<table>
  <tr>
    <th width="50%">文件中转 · 临时资料集中放</th>
    <th width="50%">截图托盘 · 有用画面随手留</th>
  </tr>
  <tr>
    <td align="center"><a href="docs/images/tray-files.png"><img src="docs/images/tray-files.png" width="400" alt="文件托盘：文档、素材与固定内容"></a></td>
    <td align="center"><a href="docs/images/tray-screenshots.png"><img src="docs/images/tray-screenshots.png" width="400" alt="截图托盘：配色、计划与阅读摘录缩略图"></a></td>
  </tr>
  <tr>
    <th>剪贴板 · 找回刚才复制的内容</th>
    <th>个性化 · 换成喜欢的模样</th>
  </tr>
  <tr>
    <td align="center"><a href="docs/images/tray-clipboard.png"><img src="docs/images/tray-clipboard.png" width="400" alt="剪贴板：文字、链接和图片记录"></a></td>
    <td align="center"><a href="docs/images/tray-settings.png"><img src="docs/images/tray-settings.png" width="400" alt="设置：大小、透明度、八种外观和后台收集开关"></a></td>
  </tr>
</table>

玻璃球、小猪、兔子、猫、熊、鸭子、熊猫和狐狸，共 **8 种外观**。大小可调为 **36–96 px**，透明度可调为 **0–90%**。

## 三步上手

### 1. 打开，把悬浮球放到顺手的位置

启动后拖动悬浮球调整位置，单击即可打开托盘。也可以使用 **`Alt + Shift + Space`** 随时唤出或收起。

托盘展开后，按住顶部标题或空白处可移动窗口；下次打开时会回到悬浮球旁。想切换到其他软件就自动收起，在设置中开启“**点击外部自动收起**”。

### 2. 把内容放进来

| 想收纳什么 | 操作 |
| --- | --- |
| 文件、文档、素材 | 拖到悬浮球或“文件”面板，也可以点“添加”选择文件 |
| 截图 | 截图复制到剪贴板后可自动收集；保存到文件夹的截图，可在设置中添加“截图文件夹” |
| 旧截图 | 切到“截图”，拖入图片或点击“添加” |
| 复制内容 | 保持“记录剪贴板”开启，继续像平常一样复制；也可在面板内按 `Ctrl + V` |

自动收集从**启动后的新变化**开始，已有的剪贴板内容和文件夹旧图不会批量补录。收起托盘仍会继续收集，完全退出程序后停止。

### 3. 需要的时候，找出来、用起来

- **文件和图片**：按住图标、名称或缩略图，拖到文件夹或支持文件拖放的应用；也可以点击“导出”。拖出使用副本，原文件保留。
- **文字和链接**：点击复制按钮，再到目标应用粘贴；也支持拖到接受文本拖放的位置。
- **图片和文字预览**：点击内容查看。普通文件点击后会进入导出操作。
- **留住常用内容**：点击图钉固定。点击“清理未固定”时，固定内容会保留。

## 常用快捷键

| 快捷键 | 用途 |
| --- | --- |
| `Alt + Shift + Space` | 全局打开 / 收起托盘 |
| `Ctrl + F` | 在当前托盘里搜索 |
| `Ctrl + V` | 在托盘内粘贴内容 |
| `Ctrl + Z` | 撤销最近一次移除或清理（光标不在输入框时） |
| `Esc` | 关闭预览、返回托盘或收起窗口 |

## 常见问题

<details>
<summary><strong>移除、清理或拖出内容，会影响原文件吗？</strong></summary>

不会。导入时保存副本，拖出时再生成副本。移除和清理只影响托盘里的内容，固定条目会被“清理未固定”保留；最近一次移除或清理可以撤销。

</details>

<details>
<summary><strong>截图没有自动出现，该检查哪里？</strong></summary>

先确认设置中的“自动收集截图”已开启。如果截图保存到了文件夹，请把对应目录加入“截图文件夹”；只扫描该目录直接包含的图片，不扫描子文件夹。新增图片会等待写入稳定后再收录，可能稍晚出现。

添加目录时已有的旧图不会自动补录，可手动添加。当前剪贴板已有内容可通过剪贴板页的“粘贴”按钮收录。

</details>

<details>
<summary><strong>为什么暂停剪贴板记录后，截图仍在增加？</strong></summary>

“记录剪贴板”和“自动收集截图”是独立开关。截图收集开启时，复制的新图片仍可进入截图托盘。需要暂停所有自动收集时，请关闭两个开关，或从系统托盘菜单退出程序。

</details>

<details>
<summary><strong>数据存在哪里？免安装版的数据会跟着程序走吗？</strong></summary>

安装版和免安装版默认都把数据保存在 `%APPDATA%\HandyTray`。免安装版的数据不会随 ZIP 解压目录一起移动，卸载程序也会保留数据。

剪贴板保留最近 **200 条未固定内容**，固定内容保留。单个文件或图片不超过 **100 MiB**，单条文字不超过 **100000 字符**。搜索支持名称和保存的文字，不搜索文档正文或图片中的文字。

</details>

<details>
<summary><strong>能拖到微信等聊天软件里吗？</strong></summary>

文件和图片使用 Windows 原生文件拖放，能否接收取决于目标软件和具体窗口。如果没有接收，可以先导出文件，再通过目标软件的附件功能发送。当前自动验证不包含微信的实际附件接收结果。

</details>

<details>
<summary><strong>找不到悬浮球，或者想完全退出？</strong></summary>

右键 Windows 系统托盘中的随手托盘图标，选择“找回悬浮球”或“退出”。图标可能位于任务栏的隐藏图标区域。点击面板上的关闭按钮只会收起托盘。

</details>

## 分享与反馈

觉得顺手，欢迎把这个页面分享给朋友，或点一个 **Star** 帮更多人发现它。

分享链接：**https://github.com/YXK555/handy-tray**

遇到问题或有新想法，可以[提交 Issue](https://github.com/YXK555/handy-tray/issues)。说明 Windows 版本、应用版本和复现步骤，会更容易定位。

<details>
<summary><strong>开发、构建与许可证</strong></summary>

开发需要 Node.js 24。执行 `npm ci` 安装依赖，`npm start` 启动，`npm test` 运行测试，`npm run dist` 构建安装包与 ZIP。

完整命令和隔离验证方式见[开发文档](docs/DEVELOPMENT.md)，验证记录见 [VALIDATION.md](VALIDATION.md)。

程序代码采用 [MIT 许可](LICENSE)。图片和第三方组件的来源与许可范围见[第三方说明](THIRD_PARTY_NOTICES.md)。

</details>
