// Summaries describe the observed action. Keep the original text in the disclosure.
export function activityTitle(value) {
  const title = value.title || '';
  if (/^Search tools\s*:/i.test(title)) return title.replace(/^Search tools\s*:\s*/i, '搜索工具 · ');
  if (/^Execute\b/i.test(title) || ['execute', 'commandExecution'].includes(value.kind)) {
    const command = title.replace(/^Execute\s*/i, '').trim().replace(/^`([\s\S]*)`$/, '$1').replace(/\s+/g, ' ');
    return command && !['execute', 'commandExecution'].includes(command) ? `运行命令 · ${command}` : '运行命令';
  }
  if (value.kind === 'fileChange') return '修改文件';
  if (value.kind === 'dynamicToolCall' || value.kind === 'mcpToolCall') return title && title !== value.kind ? title : '调用工具';
  return title || '工具调用';
}

export function commandState(value) {
  return Number.isInteger(value.exitCode) ? value.exitCode === 0 ? 'completed' : 'failed' : 'unknown';
}

export function imageTurnStatus(turn, events, tools) {
  if (turn.data?.imageTaskId) {
    const task = events.findLast(event => event.type === 'task.updated' && event.data.id === turn.data.imageTaskId)?.data;
    const engine = { 'codex-direct': '直连接口', 'grok-build': 'Grok Build', 'antigravity-image': 'Gemini', 'comfyui-qwen': 'ComfyUI' }[task?.executor?.id] || '生图服务';
    return task?.data.progress || (task?.state === 'running' ? `${engine}正在处理图片` : `正在等待${engine}`);
  }
  const images = tools.filter(item => item.data.kind === 'imageGeneration');
  const current = images.findLast(item => item.data.status === 'running');
  if (current) return current.data.imageStage === 'saving' ? '正在保存图片' : 'ImageGen 正在生成图片';
  const latest = images.at(-1)?.data.status;
  if (latest === 'completed') return '图片已生成，正在整理回复';
  if (latest === 'failed') return '生图失败，正在等待 Codex 回复';
  if (events.some(item => item.turnId === turn.id && item.type === 'engine.turn_started')) return 'Codex 正在处理请求';
  if (turn.delivery !== 'not_sent') return '正在等待 Codex 接收请求';
  if (events.some(item => item.turnId === turn.id && item.type === 'engine.connected')) return '正在准备生图请求';
  return '正在连接 Codex';
}
