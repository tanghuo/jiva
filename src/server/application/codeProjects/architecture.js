import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// Git may check out the same source with CRLF or LF. Line-based evidence is
// identical in either case. Keep all other whitespace changes significant.
export function analysisHash(text) {
  return createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
}

// Descriptions are source-reviewed annotations; membership and calls come from the snapshot.
const groups = [
  ['desktop', '桌面与命令行', '启动窗口、准备本机后台，并把页面载入 Electron。命令行入口也在这一侧。', ['src/main/', 'src/cli/'], [
    ['desktop.backup', '离线备份', '在普通服务启动前复制关闭的资料库，校验文件和目录结构。', ['src/main/backup/']],
    ['desktop.window', '窗口与桌面能力', '创建窗口，连接后台，处理剪贴板和文件选择。', ['src/main/']],
    ['desktop.cli', '命令行入口', '从终端启动和访问本机 Jiva。', ['src/cli/']],
  ]],
  ['renderer', '界面与交互', '书桌、资料库、图集、关系画布和 Agent 工作台。用户动作通过本机 API 进入服务。', ['src/renderer/'], [
    ['renderer.agent', 'Agent 工作台', '选择会话、提交回合，通过事件流更新运行进展。', ['src/renderer/src/features/agentWorkbench/']],
    ['renderer.workflow', '工作流界面', '编辑和运行工作流，查看步骤及执行结果。', ['src/renderer/src/features/workflow/']],
    ['renderer.project', '项目理解', '当前这个 Demo：展开架构、追踪关系、核对源码与变更。', ['src/renderer/src/features/codeProjects/']],
    ['renderer.analysis', '视频与模型界面', '管理视频分析和模型适配。', ['src/renderer/src/features/video-analysis/', 'src/renderer/src/features/modelAdapters/']],
    ['renderer.desk', '我的书桌', '速记、固定内容、常用筛选和最近记录。', ['src/renderer/src/features/desk/']],
    ['renderer.content', '资料库与图集', '搜索、阅读、摘录和导出笔记，组织素材和图集。', ['src/renderer/src/Library', 'src/renderer/src/Reading', 'src/renderer/src/Excerpt', 'src/renderer/src/NoteExport', 'src/renderer/src/useWiki', 'src/renderer/src/WikiApp.jsx', 'src/renderer/src/AddContentDialog.jsx', 'src/renderer/src/Album', 'src/renderer/src/Element', 'src/renderer/src/Image', 'src/renderer/src/Video']],
    ['renderer.shell', '页面与公共交互', '应用导航、API 请求、公共组件及其余页面。', []],
  ]],
  ['http', 'HTTP 与服务装配', '创建本机服务；认证和检查请求，然后将动作交给应用服务。', ['src/server/http/', 'src/server/server.js'], [
    ['http.boot', '装配与监听', '打开数据库并创建资料库、工作台等服务，启动 HTTP 监听。', ['src/server/server.js']],
    ['http.content', '内容与空间 API', '处理内容、图集、标签、关系及空间的请求。', ['src/server/http/elementRoutes.js', 'src/server/http/deskRoutes.js', 'src/server/http/noteExport', 'src/server/http/spaceRoutes.js']],
    ['http.agent', 'Agent 与工作流 API', '处理会话、回合、事件订阅和工作流调用。', ['src/server/http/agentWorkbenchRoutes.js', 'src/server/http/workflowRoutes.js']],
    ['http.access', '入口与访问边界', '总路由、身份验证、分享及其他本机 API。', []],
  ]],
  ['application', '应用服务', '组织业务动作，连接领域校验、存储和外部执行能力。', ['src/server/application/'], [
    ['application.content', '内容与关系服务', '校验内容、创建素材，组织图集、标签和关系操作。', ['src/server/application/elementService.js', 'src/server/application/deskService.js', 'src/server/application/noteExportService.js', 'src/server/application/imageProbe.js', 'src/server/application/embeddedPrompt.js']],
    ['application.agent', '对话与任务调度', '管理会话、创建回合，调度引擎、工具和任务。', ['src/server/application/agentWorkbench/', 'src/server/application/agentTasks/', 'src/server/application/agentTools/', 'src/server/application/executorsPort.js']],
    ['application.workflow', '工作流与导入', '串联工作流步骤与磁力导入任务。', ['src/server/application/workflow/', 'src/server/application/magnetImportService.js']],
    ['application.analysis', '语义与视频分析', '协调模型配置、语义处理、视频分析和额度。', ['src/server/application/semanticService.js', 'src/server/application/videoAnalysisService.js', 'src/server/application/organizationService.js', 'src/server/application/modelAdapters/', 'src/server/application/quotaService.js']],
    ['application.local', '本机与辅助服务', '本机身份、分享、后台任务和项目分析等辅助能力。', []],
  ]],
  ['storage', '数据与本机文件', 'SQLite 保存结构化数据，文件存储保存媒体和运行产物。', ['src/server/data/', 'src/server/assets/', 'src/server/adapters/'], [
    ['storage.content', '素材与关系存取', '保存素材、标签、空间及关系；在事务中维护一致性。', ['src/server/data/elementRepository.js', 'src/server/data/desk', 'src/server/data/linkedNote', 'src/server/data/libraryMatch.js', 'src/server/data/noteExport', 'src/server/data/album', 'src/server/data/space', 'src/server/data/vocabulary', 'src/server/data/tag', 'src/server/data/relation']],
    ['storage.agent', '会话与任务存取', '保存会话、回合、任务、工作流及其运行数据。', ['src/server/data/agent', 'src/server/data/workflow']],
    ['storage.sqlite', '数据库与查询', '初始化 SQLite、执行迁移并提供其他领域查询。', ['src/server/data/']],
    ['storage.files', '媒体与文件存储', '读写图片、视频、工作流文件、任务产物及外部适配。', []],
  ]],
  ['runtime', 'Agent 与共享规则', '引擎适配负责实际执行；共享领域规则约束界面与服务之间的数据。', ['src/agent/', 'src/shared/'], [
    ['runtime.engine', 'Agent 引擎', '选择并连接对应引擎，接收消息和工具事件。', ['src/agent/engines/']],
    ['runtime.executor', '执行与适配', '具体执行器和协议适配。', ['src/agent/']],
    ['runtime.domain', '共享领域规则', '内容、图集、关系、工作流等输入和语义校验。', []],
  ]],
];

function structure(files, methods) {
  const nodes = [{ id: 'root', name: 'Jiva', kind: 'component', description: '运行在本机的素材与关系库。由 Electron / React 界面、Node 服务、SQLite、本机文件与 Agent 引擎协作完成。', parent: null }];
  for (const [id, name, description, , children] of groups) {
    nodes.push({ id, name, description, kind: 'component', parent: 'root' });
    for (const [child, title, detail] of children) nodes.push({ id: child, name: title, description: detail, kind: 'component', parent: id });
  }
  for (const file of files) {
    const group = groups.find(g => g[3].some(prefix => file.startsWith(prefix)));
    if (!group) continue;
    const sub = group[4].find(g => !g[3].length || g[3].some(prefix => file.startsWith(prefix)));
    nodes.push({ id: `file:${file}`, name: file.split('/').at(-1), kind: 'file', parent: sub[0], file, description: file });
  }
  const fileIds = new Set(nodes.filter(n => n.kind === 'file').map(n => n.file));
  for (const [id, method] of Object.entries(methods)) {
    if (!fileIds.has(method.file_path) || !method.callable) continue;
    nodes.push({ id, name: method.qualified_name.split('.').at(-1), kind: 'symbol', parent: `file:${method.file_path}`, file: method.file_path, line: method.start_line, endLine: method.end_line, qualifiedName: method.qualified_name, description: '' });
  }
  const occupied = new Set(nodes.map(n => n.parent));
  return nodes.filter(n => n.kind !== 'component' || occupied.has(n.id) || n.id === 'root');
}

// CodeBoarding can attach calls made inside a function to an object shorthand
// property with the same name. Restore the source only when every recorded
// location falls inside one unambiguous, current definition in the same file.
function staticCalls(analysis, methods, nodes, current) {
  const symbols = new Map(), visible = new Set();
  for (const node of nodes) {
    if (node.kind !== 'symbol') continue;
    visible.add(node.id);
    const key = `${node.file}|${node.name}`;
    if (!symbols.has(key)) symbols.set(key, []);
    symbols.get(key).push(node);
  }
  const edges = [];
  for (const edge of analysis.edges) {
    const method = methods[edge.source], sites = edge.call_sites;
    if (!method || !visible.has(edge.target) || !sites.length || !sites.every(site => current.has(site.file))) continue;
    let source = edge.source;
    if (!visible.has(source)) {
      if (method.callable || method.type !== 'PROPERTY') continue;
      const name = method.qualified_name.split('.').at(-1);
      const candidates = symbols.get(`${method.file_path}|${name}`) || [];
      const matches = candidates.filter(node => sites.every(site =>
        site.file === node.file && node.line <= site.line && site.line <= node.endLine));
      if (matches.length !== 1) continue;
      source = matches[0].id;
    }
    edges.push({ ...edge, source, id: `call:${edges.length}`, label: '静态调用' });
  }
  return edges;
}

export async function loadJivaArchitecture(texts, { analysis } = {}) {
  if (!analysis) {
    try { analysis = JSON.parse(await readFile(new URL('./reference/jiva-static.json', import.meta.url), 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { available: false, reason: 'CodeBoarding 分析结果尚未生成。运行 tools/analyze-jiva-project.mjs 后再刷新。' };
    }
  }
  const stale = [], current = [];
  for (const [file, hash] of Object.entries(analysis.files)) {
    const text = texts.get(file);
    if (text !== undefined && analysisHash(text) === hash) current.push(file);
    else stale.push(file);
  }
  const currentSet = new Set(current);
  const methods = Object.fromEntries(Object.entries(analysis.methods_index).filter(([, m]) => currentSet.has(m.file_path)));
  const sourceFiles = [...texts.keys()].filter(file => file.startsWith('src/') && /\.[cm]?[jt]sx?$/.test(file));
  const nodes = structure(sourceFiles, methods);
  for (const node of nodes) {
    if (node.kind === 'file' && !currentSet.has(node.file)) node.description = `${node.file} · 当前源码可读，分析尚未更新，旧符号和调用已隐藏。`;
  }
  const edges = staticCalls(analysis, methods, nodes, currentSet);
  // HTTP crosses a process boundary. This reviewed contract is not an LSP call edge.
  const submit = nodes.find(n => n.file === 'src/renderer/src/AddContentDialog.jsx' && n.name === 'submit');
  const route = nodes.find(n => n.file === 'src/server/http/elementRoutes.js' && n.name === 'handleElementRoute');
  if (submit && route) {
    const requestLine = texts.get(submit.file).split('\n').findIndex(line => line.includes('request("/api/elements", { method: "POST"')) + 1;
    const handlerLine = texts.get(route.file).split('\n').findIndex(line => line.includes('wiki.create(payload)')) + 1;
    if (requestLine && handlerLine) edges.push({ id: 'contract:text-create', source: submit.id, target: route.id, kind: 'http', label: 'POST /api/elements', description: '界面发送文字正文和标签；服务端创建分支接收同一路径的 POST。此跨 HTTP 连接经源码核对，未做运行记录。', call_sites: [{ file: submit.file, line: requestLine }, { file: route.file, line: handlerLine }] });
  }
  const findNode = (file, name) => nodes.find(n => n.file === file && n.name === name);
  function binding(id, from, to, description, evidence) {
    if (!from || !to) return;
    const sites = evidence.map(([file, anchor]) => ({ file, line: currentSet.has(file) ? texts.get(file).split('\n').findIndex(line => line.includes(anchor)) + 1 : 0 }));
    if (sites.some(site => !site.line)) return;
    edges.push({ id, source: from.id, target: to.id, kind: 'binding', label: '服务装配', description, call_sites: sites });
  }
  const create = findNode('src/server/application/elementService.js', 'create');
  const createText = findNode('src/server/data/elementRepository.js', 'createText');
  binding('binding:wiki-create', route, create, '路由中的 wiki 来自 createElementService(wikiRepo, …)。这里将 wiki.create(payload) 与返回对象的 create 方法对应；属于依赖注入的源码核对，非自动调用识别。', [
    ['src/server/http/elementRoutes.js', 'wiki.create(payload)'], ['src/server/server.js', 'const wiki = createElementService(wikiRepo'], ['src/server/http/routes.js', 'handleElementRoute(wiki,'],
  ]);
  binding('binding:repo-create-text', create, createText, 'create 校验文字正文后调用 repo.createText；server.js 将 createElementRepository(db) 的返回对象作为 repo 注入内容服务。', [
    ['src/server/application/elementService.js', 'repo.createText('], ['src/server/server.js', 'const wikiRepo = createElementRepository(db)'], ['src/server/server.js', 'const wiki = createElementService(wikiRepo'],
  ]);
  const annotations = [
    ['src/renderer/src/AddContentDialog.jsx', 'submit', '逐项提交添加队列。文字分支将正文、标签和素材标记发送到 POST /api/elements；完成后通知资料库刷新。'],
    ['src/server/http/elementRoutes.js', 'handleElementRoute', '资料库的 HTTP 路由。添加文字进入 /api/elements 的 POST 分支，读取 JSON、解析空间，再调用 wiki.create(payload)。同一函数还分发图集、标签和关系等请求。'],
    ['src/server/application/elementService.js', 'create', '校验正文与创建来源，再把规范化的内容交给 repo.createText。数据库写入在仓库层完成。'],
    ['src/server/data/elementRepository.js', 'createText', '在同一事务内插入文字、保存标签，并读取创建后的元素作为结果返回。继续查看 insert、addTags 和 transaction 可以核对具体过程。'],
    ['src/server/data/elementRepository.js', 'insert', '将元素身份与对应类型的正文写入 SQLite。这个函数也被其他类型的创建操作复用。'],
    ['src/server/data/elementRepository.js', 'transaction', '用 SQLite 事务包住同步写入；成功提交，抛出异常则回滚。'],
    ['src/server/server.js', 'createServer', '打开 SQLite，创建存储、应用服务及 HTTP 处理器，然后监听本机地址。这里也能核对服务与仓库之间的注入关系。'],
    ['src/agent/engines/workbench.js', 'openWorkbenchEngine', '按会话配置选择具体引擎实现，连接 Codex、Grok 或 Antigravity 工作台执行器。'],
  ];
  for (const [file, name, description] of annotations) {
    const node = findNode(file, name);
    if (node) node.description = description;
  }
  const entry = (file, name) => nodes.find(n => n.file === file && n.name === name)?.id;
  const textEntry = entry('src/renderer/src/AddContentDialog.jsx', 'submit');
  return { available: true, metadata: analysis.metadata, nodes, edges, staleFiles: stale, unindexedFiles: sourceFiles.filter(file=>!Object.hasOwn(analysis.files,file)), indexedFiles: current.length,
    entries: [
      { id: 'text', title: '一段文字怎样保存下来？', description: '从提交动作进入，沿 HTTP 契约和静态调用继续追踪。', node: textEntry },
      { id: 'boot', title: 'Jiva 从哪里启动？', description: '从服务装配进入，查看数据库和业务服务怎样连接。', node: entry('src/server/server.js', 'createServer') },
      { id: 'chat', title: '对话怎样交给引擎？', description: '从引擎选择入口进入，继续查看调用者和执行器。', node: entry('src/agent/engines/workbench.js', 'openWorkbenchEngine') },
    ].filter(e => e.node) };
}
