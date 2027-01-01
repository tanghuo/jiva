import { randomUUID } from 'node:crypto';
import { codexFileReferences } from './workbenchFileReferences.js';
import { createCodexReasoningEvents } from './codexReasoningEvents.js';
import { startCodexAppServer } from '../executors/codexAppServer.js';
import { acquireExternalResource } from '../executors/resourceGate.js';
import { approvalMode } from '../../shared/domain/agentWorkbench/approvalPolicy.js';
import { codexImageResult, imageConversationInput, imageConversationInstructions } from './codexWorkbenchImages.js';

export function codexTurnPolicy(mode = 'ask') {
  const selected = approvalMode(mode, 'codex-cli');
  if (selected === 'allow') return { mode: selected, approvalPolicy: 'never', approvalsReviewer: 'user', sandboxPolicy: { type: 'workspaceWrite', networkAccess: false } };
  if (selected === 'auto') return { mode: selected, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: { type: 'workspaceWrite', networkAccess: false } };
  return { mode: selected, approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandboxPolicy: { type: 'readOnly', networkAccess: false } };
}

const disabled = ['computer_use', 'browser_use_external', 'code_mode', 'code_mode_only', 'multi_agent_v2', 'goals', 'in_app_local_automation', 'sleep_tool', 'request_permissions_tool', 'unbounded_connection_retries'];
const overrides = () => disabled.map(name => `features.${name}=false`);
const bounded = value => {
  let bytes = Buffer.from(value || '').subarray(-1024 * 1024);
  while (bytes.length && (bytes[0] & 0xc0) === 0x80) bytes = bytes.subarray(1);
  return bytes.toString('utf8');
};
function verifyAccount(client) {
  if (!client.account?.account && client.account?.requiresOpenaiAuth !== false) throw new Error('请先在本机登录 Codex');
}
function authMessage(error) { if (error?.code === 'AUTH_REQUIRED') error.message = 'Codex 登录已失效，请先恢复本机登录，再明确继续；本轮不会自动重发。'; return error; }
export function verifyCodexWorkbenchPolicy(result, cwd) {
  if (result.approvalPolicy !== 'untrusted' || result.approvalsReviewer !== 'user' || result.sandbox?.type !== 'readOnly' || result.sandbox.networkAccess !== false || result.cwd?.toLowerCase() !== cwd.toLowerCase()) throw new Error('Codex 未采用所要求的原生只读权限和用户审批，禁止发送任务');
}
// Check the running server at open/resume and again before delivery. The version is diagnostic only.
async function verifyTools(client, cwd, threadId, { restricted, imageConversation, webSearch }) {
  const config = (await client.request('config/read', { includeLayers: false, cwd }))?.config;
  if (config?.web_search !== (webSearch ? 'live' : 'disabled')) throw new Error('Codex 未确认联网搜索配置，禁止发送任务');
  const expected = {
    code_mode_host: !restricted || imageConversation,
    image_generation: imageConversation,
    shell_tool: !restricted,
    unified_exec: !restricted,
    ...(imageConversation && { image_generation_animation: false }),
  };
  for (const feature of ['apps', 'plugins', 'hooks', 'multi_agent', 'browser_use', 'in_app_browser', 'skill_search', 'view_image', ...disabled]) {
    expected[feature] = false;
  }
  for (const [feature, enabled] of Object.entries(expected)) {
    if (config.features?.[feature] !== enabled) throw new Error(`Codex 未确认${enabled ? '开启' : '关闭'} ${feature}，禁止发送任务`);
  }
  const servers = config.mcp_servers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers) || Object.values(servers).some(server => server?.enabled !== false)) throw new Error('Codex 未确认关闭所有外部 MCP，禁止发送工作台任务');
  let cursor; const seen = new Set();
  do {
    const catalog = await client.request('mcpServerStatus/list', { threadId, limit: 100, ...(cursor && { cursor }) });
    if (!Array.isArray(catalog?.data) || catalog.data.some(server => server?.runtimeStatus !== 'disabled' || Object.keys(server.tools || {}).length)) throw new Error('Codex MCP 目录未确认全部禁用，禁止发送任务');
    cursor = catalog.nextCursor;
    if (cursor != null && (typeof cursor !== 'string' || seen.has(cursor) || seen.size >= 10)) throw new Error('Codex MCP 目录分页异常');
    if (cursor) seen.add(cursor);
  } while (cursor);
}
export async function describeCodexWorkbench(config, { cwd, signal }) {
  const client = await startCodexAppServer(config, { cwd, signal, workbench: true, configurationOnly: true, configOverrides: overrides(), onNotification() {}, onExit() {}, onToolCall() { throw new Error('No active turn'); } });
  try {
    verifyAccount(client);
    return { models: await client.models(), defaultModel: client.defaultModel, defaultEffort: client.defaultEffort, version: client.version };
  }
  finally { await client.close(); }
}
export async function openCodexWorkbench(config, { cwd, neutralCwd, sessionId, signal, onRequest, onEvent, onExit, tools = [], onToolCall, approvalMode: mode = 'ask', restricted = false, webSearch = false, imageConversation = false, imageRedraw = false }) {
  if (imageConversation && (!restricted || tools.length || webSearch)) throw new Error('生图会话只能使用原生图片工具');
  if (imageRedraw && (!imageConversation || sessionId)) throw new Error('再抽图片需要独立生图上下文');
  const imageProfile = imageConversation ? `jiva-image-${randomUUID()}` : null;
  const toolPolicy = { restricted, imageConversation, webSearch };
  const turnPolicy = codexTurnPolicy(restricted ? 'ask' : mode);
  const sandbox = imageConversation ? { permissions: imageProfile } : { sandbox: 'read-only' };
  const imageOverrides = imageConversation ? [
    `permissions.${imageProfile}={filesystem={":workspace_roots"="read"},network={enabled=false}}`,
    `default_permissions="${imageProfile}"`,
    'features.image_generation_animation=false',
  ] : [];
  let client, thread, turn, prompting = false, closed = false, completion, timer, structuredOutput = false;
  let remaining, timerStarted, approvalWaits = 0;
  function armTimer() {
    timerStarted = performance.now();
    timer = setTimeout(() => completion.reject(new Error('Codex 轮次超时，结果可能未知')), remaining);
  }
  const items = new Map(), commands = new Map(), completedImages = new Set();
  let emitReasoning = createCodexReasoningEvents(onEvent);
  const live = params => !closed && prompting && params.threadId === thread && typeof turn === 'string' && params.turnId === turn;
  try {
    client = await startCodexAppServer(config, { cwd: neutralCwd, signal, workbench: true, restricted, imageConversation, configOverrides: [...overrides(), ...(webSearch ? ['web_search="live"'] : []), ...(restricted ? [`features.code_mode_host=${imageConversation}`] : []), ...imageOverrides], onExit(error) { const failure = authMessage(error || new Error('Codex 连接断开')); completion?.reject(failure); onExit(failure); },
      async onToolCall(params) {
        if (!live(params) || params.namespace && params.namespace !== 'jiva' || !tools.some(tool => tool.name === params.tool)) throw new Error('工作台工具不属于活动轮次或未声明');
        const value = await onToolCall({ name: params.tool, input: params.arguments, callId: params.callId });
        if (!live(params)) throw new Error('工具结果所属轮次已结束');
        return { success: true, contentItems: value?.content ? [{ type: 'inputText', text: JSON.stringify({ ...value, content: undefined }) }, ...value.content.map(item => item.type === 'image' ? { type: 'inputImage', imageUrl: `data:${item.mimeType};base64,${item.data}` } : { type: 'inputText', text: item.text || '' })] : [{ type: 'inputText', text: JSON.stringify(value) }] };
      },
      async onRequest(method, params) {
        if (imageConversation) throw new Error('生图会话不接受原生权限或文件操作');
        if (!live(params)) throw new Error('Codex 审批不属于活动轮次');
        if (!['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) throw new Error('此工作台不支持额外权限、网络或输入扩权请求');
        const item = items.get(params.itemId);
        if (!item || method.includes('fileChange') && (!Array.isArray(item.changes) || !item.changes.length)) return { decision: 'decline' };
        if (params.networkApprovalContext || params.additionalPermissions || params.grantRoot) return { decision: 'decline' };
        const file = method.includes('fileChange');
        const operation = file ? { kind: 'native.file', itemId: params.itemId, changes: item.changes, reason: params.reason || '' } : { kind: 'native.command', itemId: params.itemId, command: params.command || item.command, cwd: params.cwd || item.cwd, reason: params.reason || '', nativePolicy: 'untrusted / read-only' };
        if (!file && (typeof operation.command !== 'string' || !operation.command.trim() || typeof operation.cwd !== 'string')) return { decision: 'decline' };
        const currentCompletion = completion;
        if (approvalWaits++ === 0) {
          clearTimeout(timer);
          remaining = Math.max(0, remaining - (performance.now() - timerStarted));
        }
        let allowed;
        try { allowed = await onRequest('engine/native_approval', operation); }
        finally {
          if (--approvalWaits === 0 && prompting && !closed && completion === currentCompletion) armTimer();
        }
        const canAccept = !params.availableDecisions || params.availableDecisions.includes('accept');
        return { decision: allowed === true && live(params) && canAccept ? 'accept' : 'decline' };
      },
      async onNotification(method, params) {
        if (!prompting || params.threadId !== thread || closed) return;
        if (method === 'turn/started') {
          turn ||= params.turn.id;
          if (imageConversation && params.turn.id === turn) return onEvent('engine.turn_started', {});
          return;
        }
        if (params.turnId && turn && params.turnId !== turn) return;
        if (method.startsWith('item/reasoning/') || ['item/started', 'item/completed'].includes(method) && params.item?.type === 'reasoning') return emitReasoning(method, params);
        if (method === 'item/agentMessage/delta') return onEvent('message.delta', { text: params.delta, messageId: params.itemId, phase: items.get(params.itemId)?.phase });
        if (method === 'turn/plan/updated') return onEvent('plan.updated', { entries: (params.plan || []).map(entry => ({ content: entry.step, status: entry.status })) });
        if (method === 'thread/tokenUsage/updated') return onEvent('engine.usage', { namespace: 'codex', usage: params.tokenUsage });
        if (method === 'turn/diff/updated') return onEvent('engine.diff', { namespace: 'codex', diff: String(params.diff || '').slice(0, 2 * 1024 * 1024), truncated: String(params.diff || '').length > 2 * 1024 * 1024 });
        if (['item/started', 'item/completed'].includes(method) && params.item) {
          const item = params.item; items.set(item.id, item);
          const completed = method === 'item/completed';
          if (structuredOutput && item.type === 'agentMessage' && completed && typeof item.text === 'string') await onEvent('message.completed', { text: item.text, messageId: item.id, phase: item.phase });
          if (item.type === 'webSearch') await onEvent('tool.updated', { id: item.id, kind: 'webSearch', title: item.action?.query || item.query || '搜索资料', status: completed ? 'completed' : 'running' });
          if (item.type === 'commandExecution') {
            if (!commands.has(item.id)) commands.set(item.id, randomUUID());
            if (completed) await onEvent('command.completed', { toolCallId: item.id, commandId: commands.get(item.id), output: bounded(item.aggregatedOutput), exitCode: item.exitCode ?? null, truncated: Buffer.byteLength(item.aggregatedOutput || '') > 1024 * 1024, namespace: 'codex' });
          }
          if (item.type === 'fileChange' && completed) await onEvent('file.native_diff', { changes: item.changes, status: item.status, namespace: 'codex' });
          if (imageConversation && item.type === 'imageGeneration') {
            const tool = { id: item.id, kind: item.type, title: 'Codex ImageGen' };
            if (completedImages.has(item.id)) return;
            if (!completed) return onEvent('tool.updated', { ...tool, status: 'running' });
            completedImages.add(item.id);
            try {
              const bytes = await codexImageResult(item, { cwd, codexHome: config.codexCli.codexHome, threadId: thread });
              await onEvent('tool.updated', { ...tool, status: 'running', imageStage: 'saving' });
              await onEvent('image.generated', { itemId: item.id, bytes });
            } catch (error) {
              return onEvent('tool.updated', { ...tool, status: 'failed', error: error.code ? '无法读取或保存 Codex 生图结果' : error.message });
            }
            return onEvent('tool.updated', { ...tool, status: 'completed' });
          }
          if (['commandExecution', 'fileChange', 'dynamicToolCall', 'mcpToolCall', 'imageGeneration', 'collabToolCall'].includes(item.type)) await onEvent('tool.updated', { id: item.id, kind: item.type, title: item.type === 'commandExecution' ? item.command : item.type, status: completed ? ['failed', 'declined', 'cancelled'].includes(item.status) ? item.status === 'declined' ? 'failed' : item.status : 'completed' : 'running' });
        }
        if (method === 'error' && !params.willRetry) completion?.reject(new Error(params.error?.message || 'Codex 执行失败'));
        if (method === 'turn/completed' && params.turn.id === turn) {
          if (params.turn.status === 'completed' || params.turn.status === 'interrupted') completion?.resolve({ stopReason: params.turn.status === 'completed' ? 'end_turn' : 'cancelled' });
          else completion?.reject(new Error(params.turn.error?.message || 'Codex 执行失败'));
        }
      },
    });
    verifyAccount(client);
    const options = { cwd, ...sandbox, approvalPolicy: 'untrusted', approvalsReviewer: 'user', runtimeWorkspaceRoots: [cwd], ...(config.codexCli.model && { model: config.codexCli.model }), config: { 'sandbox_workspace_write.network_access': false }, ...(!sessionId && { allowProviderModelFallback: false }), ...(imageConversation && { developerInstructions: imageConversationInstructions }) };
    const result = await client.request(sessionId ? 'thread/resume' : 'thread/start', { ...options, ...(sessionId ? { threadId: sessionId, excludeTurns: true } : { ephemeral: false, dynamicTools: tools.map(tool => ({ type: 'function', ...tool })) }) }, 60000);
    thread = result?.thread?.id;
    if (typeof thread !== 'string' || !thread.trim() || (sessionId && thread !== sessionId)) throw new Error('Codex 未确认会话 ID，禁止发送任务');
    verifyCodexWorkbenchPolicy(result, cwd);
    const roots = result.runtimeWorkspaceRoots;
    if (!Array.isArray(roots) || roots.length !== 1 || typeof roots[0] !== 'string' || roots[0].toLowerCase() !== cwd.toLowerCase()) throw new Error('Codex 未确认会话工作区，禁止发送任务');
    if (imageConversation && (result.activePermissionProfile?.id !== imageProfile || result.activePermissionProfile.extends)) throw new Error('Codex 未确认仅可读取生图工作区');
    if (config.codexCli.model && result.model !== config.codexCli.model) throw new Error('Codex 未确认会话固定模型，禁止静默替换');
    await verifyTools(client, cwd, thread, toolPolicy);
    return {
      sessionId: thread, version: client.version, capabilities: { verified: true, resume: true, clientFiles: false, clientTerminal: false, approval: 'native', approvalMode: turnPolicy.mode, fileReads: restricted ? 'none' : 'native_full_disk', nativePolicy: result.sandbox, applicationTools: tools.length > 0, images: true },
      async prompt(text, onDelivery = () => {}, images = [], files = [], { outputSchema } = {}) {
        if (prompting || closed) throw new Error('Codex 会话不可发送');
        structuredOutput = !!outputSchema;
        const release = imageRedraw ? null : await acquireExternalResource('codex', signal);
        try {
          signal?.throwIfAborted(); await verifyTools(client, cwd, thread, toolPolicy);
          prompting = true; turn = null; items.clear(); commands.clear(); completedImages.clear(); emitReasoning = createCodexReasoningEvents(onEvent); completion = Promise.withResolvers(); completion.promise.catch(() => {});
          remaining = 30 * 60 * 1000; armTimer();
          onDelivery('attempted');
          const input = imageConversation ? imageConversationInput(text, images) : [{ type: 'text', text }, ...images.map(image => ({ type: 'image', url: `data:${image.mimeType};base64,${image.data}` })), ...codexFileReferences(files)];
          const permissions = imageConversation ? { permissions: imageProfile } : { sandboxPolicy: turnPolicy.sandboxPolicy };
          const response = await client.request('turn/start', { threadId: thread, ...(config.codexCli.model && { model: config.codexCli.model }), summary: 'auto', ...(config.effort && { effort: config.effort }), ...(outputSchema && { outputSchema }), approvalPolicy: turnPolicy.approvalPolicy, approvalsReviewer: turnPolicy.approvalsReviewer, ...permissions, input }, 60000);
          turn ||= response.turn.id; return await completion.promise;
        } finally { clearTimeout(timer); prompting = false; completion = null; release?.(); }
      },
      async cancel() { if (prompting && turn) await client.request('turn/interrupt', { threadId: thread, turnId: turn }, 3000).catch(() => {}); },
      async close() { closed = true; completion?.reject(new Error('Codex 会话已关闭，结果可能未知')); await client.close(); },
    };
  } catch (error) { await client?.close(); throw authMessage(error); }
}
