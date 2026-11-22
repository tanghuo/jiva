# Jiva 项目理解 Demo

入口：Jiva 侧栏「更多 → Jiva 源码 Demo」，路由 `#code-projects`。

本版用真实的 CodeBoarding 静态输出替换六个固定模块和手编路线。展开子系统后可继续进入内部组成、文件和函数；调用图支持选择关系、查看调用位置及代码片段，继续进入任一端点，并通过返回/前进和探索路径回到之前的位置。脑图展示同一份层级。搜索覆盖组件、文件、函数；源码目录仍可定位当前文件。Git 保留提交图、分支与差异，并增加当前上下文的相关提交筛选。

## 代码复用和边界

- 实际运行了 [CodeBoarding](https://github.com/CodeBoarding/CodeBoarding) 的 `StaticAnalyzer`，固定源码版本 `26e00676d08e081a063fbf0d449823992a07f92f`（MIT）。调用其语言服务器和静态图构建器，没有自写正则调用分析器。
- `tools/analyze-jiva-project.mjs` 先使用现有安全扫描器复制 `src/` 下可读 JS/JSX/TS/TSX 到 `.local/codeboarding-runs/<uuid>/input`，不读取用户数据库、媒体、凭据或隐藏文件。Python 导出桥将引擎的符号、调用位置和逐文件 SHA-256 保存为 `src/server/application/codeProjects/reference/jiva-static.json`。失败时保留上一次结果。
- 未运行 CodeBoarding 的 LLM 分层/命名流程，没有配置模型密钥或上传源码。当前组件归属和职责说明由源码核对整理；文件、函数与调用来自实际静态输出。不能把本版称为 CodeBoarding 完整模型生成管线。
- Jiva 使用依赖注入及 HTTP，静态输出未自动连接 `wiki.create` 与 `repo.createText` 的具体实现。本版只补充已核对的文字创建链：HTTP 请求、路由到内容服务、内容服务到仓库，保留多处源码依据，明确标成 HTTP 契约或服务装配。其余未解析关系不补造。
- 图中表示静态调用可能性，不是一次操作的实际时间顺序，也不是运行时追踪。`submit → handleElementRoute → create → createText → insert` 可连续探索，但路由和公共函数也有其他分支。
- 刷新源码会核验文件摘要。已变化文件仍可在目录和文件视图中阅读，其旧符号、调用及依赖该证据的补充关系会隐藏；重新分析需要运行下面的脚本。不会把旧位置套到新源码上。
- 运行应用不需要 Python。源码分析在开发时执行，应用读取保存的结果，不会在页面加载时下载工具或启动语言服务器。
- Git 操作全部只读；相关提交筛选限于当前加载的最近 160 条提交，最多 100 份上下文文件；提交展开仍展示完整变更文件。没有提交、暂存、切分支等写入操作。

## 重新生成分析

Windows / Python 3.12，本机已准备隔离环境：

```powershell
. .local/codeboarding-venv/Scripts/Activate.ps1
node tools/analyze-jiva-project.mjs
```

新环境先克隆并固定引擎版本，安装到项目内的虚拟环境：

```powershell
git clone https://github.com/CodeBoarding/CodeBoarding.git demos/research/codeboarding
git -C demos/research/codeboarding checkout 26e00676d08e081a063fbf0d449823992a07f92f
py -3.12 -m venv .local/codeboarding-venv
. .local/codeboarding-venv/Scripts/Activate.ps1
python -m pip install -e demos/research/codeboarding
node tools/analyze-jiva-project.mjs
```

也可用 `CODEBOARDING_PYTHON` 指定 Python 路径。首次分析会通过上游安装器下载 Tokei、TypeScript 与语言服务器到用户的 `.codeboarding/servers`，需要网络和目录写权限；后续使用缓存。本脚本关闭上游遥测和监控。分析输入使用独立目录，不在当前工作区生成上游配置或执行项目构建/安装脚本。

前端使用现有 React Flow、Mind Elixir、React Git Log 和 DiffView 组件。没有复制商业产品界面源码，没有新增 npm 依赖。

## 验证

```powershell
npm run build
node --test test/unit/code-projects.test.js test/integration/code-projects.test.js test/ui/code-projects-ui.test.js
npm run check:arch
```

单元测试验证文件变化后的关系失效、分层聚合、真实文字创建链及其源码行。集成测试覆盖本机授权、文件边界、真实 Git 读取和上下文历史。浏览器测试覆盖逐层展开、脑图、文字创建链、源码证据、探索历史、相关 Git diff、搜索目录和窄屏。

2026-11-03 实测：构建通过，以上 9 项测试全部通过，夜幕与 390px 窄屏已截图检查。最终引擎输出为 421 份源码、6,580 个符号、4,489 条原始调用边；界面只呈现可读源码中可追踪的函数/方法边，数量低于原始输出。页面刷新时会随当前文件摘要进一步过滤。

全仓 `check:arch` 仍因现有的 `workbenchSurface.css`、`workflow.css`、`shell.css`、`wiki.css`、`SpaceSwitcher.jsx` 设计规范违规而失败；最后一次输出中没有本次 `codeProjects` 的违规。这些其他页面没有在本次工作中修复。相关日志位于 `.local/code-project-qa-v3/architecture-check.txt`，交互截图位于同目录。
