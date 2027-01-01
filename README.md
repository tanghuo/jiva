# 个人 Wiki · Jiva

本地优先的个人内容库。图片、视频、文字、标签、关联、关系画布和回收站按**内容空间**分开；Agent 工作台、工作流和临时分享在各空间之间共用。

内容保存在本机 SQLite 数据库和文件目录中。基础内容管理无需模型服务；对话、自动整理和语义检索按需配置。调用 AI 时，相关文字、图片或视频抽帧会发送到所配置的模型服务，本地运行应用不等于离线推理。

第一次在本机打开会看到“我的书桌”。按 `N` 随手记，按 `Ctrl+S` 存入当前空间。常读的资料可以固定到这里，常用的搜索条件可以保存下来。阅读、摘录、导出和整理都可以在本机完成。

## 仓库名称

产品与代码中的标识已统一为 **Jiva**。GitHub 仓库是 [`tanghuo/jiva`](https://github.com/tanghuo/jiva)。

## 功能概览

| 功能 | 可以做什么 |
| --- | --- |
| 内容空间 | 在标志旁切换或新建空间。内容、标签、关联、画布和回收站只显示当前空间；新内容进入当前空间，也可搬到其他空间 |
| [我的书桌](docs/usage.md#我的书桌) | 每个空间有独立草稿、固定内容、常用筛选和最近更新 |
| 内容库 | 粘贴或拖入图片、视频和笔记，切换网格、瀑布流或阅读视图，选择本机搜索，批量整理未加标签的内容 |
| 阅读与摘录 | 选中文字写下想法，从新笔记跳回原文，对照不同窗口的修改 |
| [导出笔记](docs/note-export.md) | 下载 Markdown 原文，或批量带走笔记、标签和包内关联 |
| 标签与关联 | 公共标签与单项标签、名称与别名、双向或有向关联、标签集合关联 |
| 相似堆叠 | 按已有“相似”关联收起重复浏览项，展开查看成员，保留每份原内容 |
| 关系画布 | 关系、平铺与标签视图；展开关联、编辑关系并保存布局 |
| Agent 工作台 | 描述任务，选择 Grok、Codex 或 Antigravity，审批文件与命令，保存回答和生成图片；应用内旧对话已移除 |
| 工作流 | 自由搭建节点与循环，运行 AI 创作流程，人工检查、重试、恢复及派生继续；详见[工作流指南](docs/workflows.md) |
| 自动整理 | 识别图片、建议或添加标签与关联、检查文字及视频首帧相似关系，查看依据并修正 |
| 语义与画面检索 | 文字和图片说明的语义检索、视频抽帧分析、按图片或片段查找相似素材 |
| 视频标注 | 播放与定位，标记时间点或片段，添加说明、标签和关联内容 |
| 局域网共享 | 通过配对地址在手机或其他电脑浏览，按需开放编辑 |
| 临时分享 | 分享本机文件或将目录打包为 ZIP，通过独立链接下载，到期或退出应用后清理 |
| CLI | 通过本机 HTTP 接口搜索、导入和管理资料，供脚本或 agent 使用 |

本机侧栏顶部是“我的书桌”和“Agent 工作台”，下方是内容分类、关系画布和工具。本机的工作流在工具区；临时分享和 AionUi 实验版收在「更多」里。局域网访客仍在工具区直接看到临时分享。

### 内容空间

点侧栏标志旁的空间名称即可切换，或新建空间。名称是 1–40 字的单行文字，颜色从六种预设里选，用来给侧栏一点区分。

每个空间各自拥有内容、标签、关联、关系画布和回收站。搜索、筛选和相似堆叠也只看当前空间。完全相同的图片或视频只在同一空间内复用。Agent 工作台、工作流和临时分享不随空间切换。

新保存的内容进入当前空间。在详情或批量操作里选「移动到…」，内容会搬到目标空间，不会复制。移动前可以展开查看将断开的关联，勾选相关内容一起移动。用到的标签按名称接到目标空间。界面里选中的空间记在这台浏览器中。

升级后，原有资料位于名为「默认」的空间。命令行和未指定空间的接口使用排序最前的那个空间，不一定是界面里当前打开的空间。

详细操作见 [使用与配置指南](docs/usage.md)。

## 快速开始

### Windows 桌面版

如果已有打包的便携版，解压后运行可执行文件即可，无需安装 Node.js。数据默认保存在可执行文件旁的 `data/`，升级时请保留并备份该目录。

从源码运行需要 **Node.js 24 或更新版本**。以下命令均在项目根目录执行，Windows PowerShell 使用 `npm.cmd`；其他终端可使用 `npm`。

```powershell
npm.cmd install
npm.cmd run build
npm.cmd run desktop
```

Windows 也可双击 [run.bat](run.bat)，自动检查 Node.js、安装缺失依赖、构建并启动桌面程序。桌面程序启动自己的本地后端，退出时一起关闭。

### 浏览器模式

安装依赖并构建后运行：

```powershell
npm.cmd start
```

默认打开 `http://127.0.0.1:8765`。指定数据目录和端口时使用：

```powershell
node src/server/server.js --port 8765 --data-dir "D:\wiki-data" --open
```

启动器会用一次性链接配对浏览器；直接访问普通地址时显示连接页。可在本机运行 `node src/cli/main.js pair --data-dir "D:\wiki-data"` 获取新链接。CLI 自动发现使用独立凭据，显式 `--url` 需要 `--token-file`；详见[本机连接与认证](docs/local-authentication.md)。

### 第一次使用

1. 在标志旁选择空间，从“我的书桌”开始记录或导入资料。再次打开默认回到上次的页面。也可在“设置 → 外观与浏览 → 启动时打开”固定书桌、全部内容或 Agent 工作台。
2. 在内容列表按 `N` 写笔记，或直接拖入图片、视频、Markdown 和 TXT 文件。用 `Ctrl+S` 保存，每一项都有独立的内容卡片。
3. 用 `Ctrl+K` 搜索，按 `↓` 选中第一条结果，再按 `Enter` 打开。到“全部标签 → 未加标签”找出待整理的内容，用“更多操作 → 批量管理”一次加标签。
4. 在“视图”中选择“阅读”，选中正文后按 `Ctrl+Shift+E` 摘录。打开详情还能添加关联或标记视频时间点，在关系画布中浏览资料之间的联系。
5. 需要对话时，在工作台点“选入草稿”，选择文字或图片，确认后再发送。只想留下一段文字，可以点“存为笔记”。基础内容管理无需配置模型。

macOS 上用 `⌘` 代替 `Ctrl`。在应用内按 `?` 查看快捷键。

## 可选服务与配置

优先通过应用“设置”修改配置。文件保存于实际数据目录；退出应用后也可编辑配置文件，重新启动生效。

| 能力 | 设置入口 | 依赖与说明 |
| --- | --- | --- |
| Agent 工作台 | 侧栏 Agent 工作台；设置 → Agent 连接 | 默认启用，可在会话选择 Grok、Codex、Antigravity；详见[工作台指南](docs/agent-workbench-usage.md) |
| 自动整理 | 自动整理与检索 | 复用 Agent 执行器，可选择“先生成建议”或“自动添加” |
| 生图任务 | Agent 工作台或工作流；服务连接在自动整理与检索 | 由工作台批准独立图片任务，或通过工作流使用已配置的图片执行器；详见 [生图配置](docs/image-generation.md) |
| 语义检索 | 自动整理与检索 → 模型、超时与语义检索 | 需兼容 embeddings 的服务，默认连接本机 Ollama |
| 视频分析 | 视频与画面检索 | 需 FFmpeg、ffprobe 和可用的 Codex 视觉执行器；可手动开始或后台自动分析 |
| 视觉相似检索 | 视频与画面检索 | 需单独运行本地 SigLIP2 编码服务，默认地址 `http://127.0.0.1:8767` |
| 标签与关联归一 | 名称与别名 | 预览并归并不同叫法，保留有向关系的正反名称 |

自动整理与语义检索配置见 [organization.example.json](config/organization.example.json)，视频分析配置见 [video-analysis.example.json](config/video-analysis.example.json)。默认不启用自动整理、语义索引和视频自动分析；应用不会自动安装模型服务或下载权重。

语义检索默认使用 `qwen3-embedding:0.6b`、1024 维，服务地址为 `http://127.0.0.1:11434/v1`。视觉服务安装、模型切换与重建索引的细节见 [使用与配置指南](docs/usage.md)。

## 媒体支持与边界

| 类型 | 支持范围 |
| --- | --- |
| 图片 | PNG、JPEG、WebP、GIF；每张最多 25 MiB、4000 万解码像素、动画最多 200 帧 |
| 视频 | MP4（含 M4V）、WebM、MOV；每个文件最多 1 GiB，播放能力取决于浏览器支持的编码 |
| 文字 | 每条最多 12000 字，保留换行和空格 |

导入会复制原始文件，之后移动来源文件不会影响 Wiki。完全相同的图片或视频复用已有内容并补充标签；同名不同内容分别保存。视频不自动转码，不支持的编码可下载原文件后用本地播放器打开。

视频列表支持封面、时长和悬停静音预览；详情支持进度定位、下载及时间标注。视频暂不作为聊天参考资料，也不提取字幕。自动分析基于抽样帧，范围时间可能是近似值。

## 局域网共享

在“设置 → 局域网共享”开启访问，将面板中的配对地址或二维码交给同一网络的设备。默认关闭共享，默认端口为 `8766`；设备配对后通过 Cookie 保持访问，更换配对码可使旧配对失效。

共享默认只读，可在高级设置中允许编辑内容。Agent 会话、自动整理、视频分析启动和配置、索引重建等操作仍限本机。共享使用 IPv4，Windows 防火墙需允许对应端口的专用网络入站访问；应用不会自动修改防火墙。

开发模式的共享页面读取构建产物，前端修改后需运行 `npm.cmd run build`。完整权限与配置说明见 [局域网共享](docs/usage.md#局域网共享)。

本机从侧栏「更多」打开「临时分享」，局域网访客从工具区直接进入。桌面版可以选择文件或目录，浏览器模式可输入服务所在电脑的绝对路径。文件会复制到临时空间，目录打包为 ZIP，保留目录结构和空目录；准备完成后可下载。开启局域网共享后，可以复制分享链接或展示二维码，其他设备用浏览器打开即可下载，无需局域网配对。每个分享使用独立随机令牌，仅允许下载该分享，不授予资料库浏览或编辑权限。

分享有效期可选 1 小时、24 小时或 7 天，实际持续时间不超过本次应用运行。支持手动取消，到期或取消后分享链接立即失效，已开始的下载可能继续完成；到期后在约 30 秒内清理临时副本。退出或重启后清理全部临时分享，源文件保留。临时分享不进入资料库，不参与 AI 整理或检索。局域网设备只能下载，不能创建或取消分享；已配对设备仍可按局域网设置浏览共享资料。

旧版本临时分享链接包含全局局域网配对凭证。如果曾发送过旧链接，请在“设置 → 局域网共享”中点击“更换配对码”，以撤销旧链接及其已配对浏览器的权限；取消单个分享无法撤销旧版本授予的全局权限。

单个文件和目录内容均须小于 4 GB；目录 ZIP 使用不压缩打包，最多 65000 个文件与子目录，不支持符号链接、目录联接或含反斜杠等不安全 ZIP 路径的文件名。创建分享需要相应的临时磁盘空间。分享列表仅本机可见；已配对设备也必须持有对应的独立分享链接才能下载。

## 数据与备份

**升级前请先关闭应用和后台，备份完整数据目录。** 这版将旧库升级到结构版本 59。升级前会在 `backups/` 下自动保存数据库快照，保留最近 5 个快照。它们不包含媒体文件。未经适配的旧版无法直接读取升级后的数据库。要恢复历史状态，请在单独目录使用升级前的整套副本，并保留新库。

**想切换界面并保留新版写入的资料**，可用 [Windows 经典版与新版切换包](docs/edition-compatibility.md)。先退出当前版本，再通过 `Open-Classic.cmd` 或 `Open-Jiva.cmd` 选择同一份 `library.sqlite3`。经典版支持已验证的结构 57、58、59，保持当前版本号。

Windows 解压目录可用 `Try-Jiva.cmd` 先在空库中试用。要备份原库，双击 `Backup-Jiva.cmd`，或在源码目录运行 `npm run backup`。助手单独启动，跳过数据库升级，复制后逐文件校验。副本可能包含配置和登录信息，请保存在私密位置。详细步骤见[离线备份与校验](docs/library-backup.md)。

| 运行方式 | 默认数据位置 |
| --- | --- |
| 源码桌面版、浏览器模式 | 项目根目录的 `data/` |
| Windows 便携版 | 可执行文件所在目录的 `data/` |
| 普通发行包直接运行 `win-unpacked/Jiva.exe` | Electron 用户数据目录下的 `data/` |
| 切换包 `Open-Classic.cmd`、`Open-Jiva.cmd` | 每次由本机选择已有资料库，窗口偏好在 `profile/` |
| 隔离试用 `Try-Jiva.cmd` 或切换包的 `Try-Classic.cmd` | 脚本旁的 `trial/data/`，窗口偏好在 `trial/profile/` |

在本机的“设置 → 数据与备份”中可以查看和复制当前目录。普通桌面版可通过 `APP_DATA_DIR` 指定数据目录，浏览器后端使用 `--data-dir`。隔离试用脚本会固定使用试用目录。切换启动方式不会自动搬迁旧数据。

数据目录中主要包括：

```text
data/
├── library.sqlite3       # 内容、标签、关联、会话与索引
├── assets/               # 图片、视频原件及图片预览缓存
├── video-analysis-cache/ # 视频分析派生帧
├── organization.json     # Agent、自动整理、生图和语义检索配置
├── video-analysis.json   # 视频分析与视觉索引配置
├── lan-sharing.json      # 局域网共享配置
└── wiki-codex/           # 默认的 Wiki Codex 运行目录
```

备份应同时保留数据库、`assets/`、配置、分析缓存及默认 Codex 运行数据。若另行配置了外部 Codex 数据目录，需单独备份。恢复前先校验副本，将其中的 `data/` 复制到新位置，再用兼容版本打开新位置。

关闭应用后，可用离线工具只读检查媒体缺失和无引用文件：

```powershell
node tools/wiki-assets.mjs
node tools/wiki-assets.mjs --data-dir "D:\wiki-data"
```

确认应用已关闭、检查结果确为遗留文件后，才使用 `--apply --offline` 清理无引用文件。工具不会删除元素或回收站内容，未知文件会保留；缺失原件需从备份恢复。

## CLI

先启动应用或后端，再在项目根目录执行。CLI 默认输出 JSON，自动发现本机后端，不直接读写数据库。

```powershell
node src/cli/main.js schema --pretty
node src/cli/main.js status
node src/cli/main.js elements list --q "资料" --page-size 10
node src/cli/main.js read 123
node src/cli/main.js elements create --body "一份笔记" --tag "资料"
```

也可使用 `npm.cmd run --silent cli -- <命令>`。`--data-dir` 选择资料库，`--url` 指定本机后端；完整命令、输入格式和退出码见 [CLI 使用指南](docs/cli.md)。

## 开发与验证

技术栈：Node.js / Electron / React / Vite，数据使用 SQLite 与 sqlite-vec。

| 命令 | 用途 |
| --- | --- |
| `npm.cmd run dev` | 同时启动 API、Vite 和桌面窗口 |
| `npm.cmd run build` | 构建前端到 `dist/renderer/` |
| `npm.cmd run check` | 语法检查、构建、全部测试及架构检查 |
| `npm.cmd run test:unit` | 单元测试 |
| `npm.cmd run test:integration` | 集成测试 |
| `npm.cmd run test:ui` | 浏览器交互测试 |
| `npm.cmd run check:arch` | 架构依赖检查 |
| `node tools/smoke-desktop.mjs` | 桌面端 smoke 验证 |

开发模式默认使用 `5173` 界面端口与 `8765` API 端口。`EXTERNAL_API_URL` 可指定已有后端，Vite 将 API 请求代理到该地址；`NODE_BINARY` 可覆盖桌面启动后端所用的 Node 运行时。

测试使用临时数据库、本地样本和模拟上游。UI 测试需要 Edge/Chrome，也可通过 `RENDERER_BROWSER_PATH` 指定浏览器；模型 fixture 验证流程，不代表真实模型质量。

```text
src/
├── main/     # Electron 窗口与桌面集成
├── renderer/ # React 界面
├── server/   # HTTP 接口、业务逻辑、数据库与媒体存储
├── agent/    # 模型执行器与连接
├── shared/   # 共享领域逻辑
└── cli/      # 命令行入口
test/         # unit、integration、ui 与 fixtures
tools/        # 打包、smoke、文件检查与视觉编码服务
```

## Windows 打包

在 Windows、Node.js 24+ 环境中执行：

```powershell
npm.cmd run package:win
```

产物位于 `release/`，包含后端 Node 运行时，终端用户无需安装 Node.js。Codex、FFmpeg、Python 和模型服务按所需功能单独配置。

生成未封装目录并验证打包资源：

```powershell
npm.cmd run package:dir
node tools/smoke-semantic-package.mjs
node tools/smoke-desktop.mjs --packaged
```

## 文档导航

- [文档索引](docs/README.md)：当前指南、实现参考和待实施方案。
- [使用与配置指南](docs/usage.md)：浏览、保存、关联、画布、工作台、整理、检索与共享的完整说明。
- [Agent 工作台](docs/agent-workbench-usage.md)：当前的 Agent 入口。
- [CLI 使用指南](docs/cli.md)：命令、参数、分页、错误与重试规则。
- [生图与执行器](docs/image-generation.md)：工作台独立图片任务与工作流图片节点。
- [工作台引擎](docs/chat-engines.md)：Grok、Codex、Antigravity 的连接与会话。
- [视频分析与相似素材设计](docs/video-auto-annotation-design.md)、[视频首帧整理](docs/video-first-frame-organization.md)。
- [语义检索设计](docs/semantic-retrieval-design.md)、[搜索相关性](docs/search-relevance.md)。
- [Token 用量](docs/token-usage.md)。
- [关联方向](docs/relation-directions-design.md)、[名称归一](docs/vocabulary-design.md)。

- [参考图集](docs/reference-collections.md)介绍导入、分组、筛选和多视角浏览。
- [笔记中的学习功能](docs/learning-capability.md)介绍如何从一段文字开始学习。

设计文档包含历史方案与验证边界；日常使用以当前界面、项目首页和使用指南为准。
