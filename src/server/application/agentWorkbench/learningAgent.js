import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openWorkbenchEngine } from '../executorsPort.js';

// Learning uses the same native engine adapter as interactive work. The element
// owns its transcript; a checkpoint only decides whether native resume is safe.
export function createLearningAgent({ cwd, openEngine = openWorkbenchEngine }) {
  return async ({ config, elementId, requestId, agentSession, prompt, schema, model, signal, onEvent, onRequest }) => {
    const workspace = path.join(cwd, 'learning', String(elementId));
    const checkpoint = path.join(cwd, 'learning', `${elementId}.checkpoint.json`);
    await mkdir(workspace, { recursive: true });
    const previous = await readFile(checkpoint, 'utf8').then(JSON.parse).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    const resumable = agentSession?.engine === 'codex-cli' && agentSession.model === model
      && previous?.requestId === agentSession.requestId && previous?.sessionId === agentSession.sessionId;
    const messages = new Map();
    let outputBytes = 0;
    let engine;
    try {
      engine = await openEngine({ ...config, codexCli: { ...config.codexCli, model } }, {
        engine: 'codex-cli', cwd: workspace, neutralCwd: cwd, sessionId: resumable ? agentSession.sessionId : undefined,
        signal, webSearch: true, approvalMode: 'ask', tools: [],
        onExit() {}, onRequest,
        onEvent(type, data) {
          if (['message.delta', 'message.completed'].includes(type) && (!data.phase || data.phase === 'final_answer')) {
            outputBytes += Buffer.byteLength(data.text || '');
            if (outputBytes > 256 * 1024) throw new Error('学习回复超过大小限制，请重试');
          }
          if (type === 'message.delta' && (!data.phase || data.phase === 'final_answer')) {
            const key = data.messageId || 'answer'; messages.set(key, (messages.get(key) || '') + data.text);
          }
          if (type === 'message.completed' && (!data.phase || data.phase === 'final_answer')) messages.set(data.messageId || 'answer', data.text);
          return onEvent?.(type, data);
        },
      });
      // Write BEFORE dispatch. A failed/unknown native turn must never be resumed
      // as though its output had been committed to the element.
      const marker = { requestId, sessionId: engine.sessionId };
      const temp = `${checkpoint}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(marker)); await rename(temp, checkpoint);
      const result = await engine.prompt(prompt, undefined, [], [], { outputSchema: schema });
      signal?.throwIfAborted();
      if (result.stopReason !== 'end_turn') throw Object.assign(new Error('学习已停止，已保存的记录保留'), { code: 'CANCELLED' });
      const text = [...messages.values()].at(-1);
      if (!text?.trim()) throw new Error('Agent 没有返回学习内容，请重试');
      return { text, agentSession: { engine: 'codex-cli', model, sessionId: engine.sessionId, requestId } };
    } finally { await engine?.close(); }
  };
}
