import { randomUUID } from 'node:crypto';
import { directImageAuth } from './codexLocalAuth.js';
import { localClashDispatcher } from './localClash.js';
import { maxAttachmentBytes } from '../../shared/domain/agentWorkbench/attachments.js';
import { redactDiagnostic } from '../../shared/runtime/diagnosticRedaction.js';

const endpoint = 'https://chatgpt.com/backend-api/codex/responses';
// The backend uses this version for model availability. 0.159.0 rejects gpt-6.3-astra.
const codexClientVersion = '0.177.1';
const quotaMessage = '直连生图额度或请求频率已达上限，请稍后再试。';
const maxEncodedLength = 4 * Math.ceil(maxAttachmentBytes / 3);
const failure = message => Object.assign(new Error(message), { unknown: false });

// A single SSE data line can contain a complete base64 image. Join its fragments
// once, and bound the frame even if the connection never sends a newline.
async function* responseEvents(body) {
  let fragments = [], lines = [], frameBytes = 0;
  for await (const chunk of body) {
    const bytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    for (let start = 0; start < bytes.length;) {
      const newline = bytes.indexOf(10, start);
      const end = newline < 0 ? bytes.length : newline;
      frameBytes += end - start + Number(newline >= 0);
      if (frameBytes > maxEncodedLength + 1024 * 1024) throw new Error('直连接口返回的数据超过图片大小限制');
      fragments.push(bytes.subarray(start, end));
      if (newline < 0) break;
      const line = Buffer.concat(fragments).toString('utf8').replace(/\r$/, '');
      fragments = [];
      if (line.startsWith('data:')) lines.push(line.slice(5).trimStart());
      if (!line) {
        const data = lines.join('\n');
        frameBytes = 0;
        lines = [];
        if (data === '[DONE]') return;
        if (data) {
          let event;
          try { event = JSON.parse(data); } catch { throw new Error('直连接口返回了无法解析的生图响应。'); }
          yield event;
        }
      }
      start = end + 1;
    }
  }
}

function safeReply(value, auth) {
  return redactDiagnostic(value, [auth.accessToken, auth.chatgptAccountId])
    .replace(/data:image\/[^,\s]+,[a-z0-9+/=_-]*/gi, '[REDACTED]')
    .replace(/\s+/g, ' ').trim().slice(0, 1000);
}

// Only retain structured error fields. Proxies can also return HTML or large bodies.
async function rejectionDetail(body, auth) {
  if (!body) return '';
  const reader = body.getReader();
  const timer = setTimeout(() => reader.cancel().catch(() => {}), 3000);
  try {
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16 * 1024) return '';
      chunks.push(value);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const error = data?.error ?? data?.detail ?? data;
    const fields = [error?.code, error?.param, typeof error === 'string' ? error : error?.message];
    return safeReply(fields.filter(value => typeof value === 'string').join(' · '), auth);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
  }
}

async function httpFailure({ status, body }, auth) {
  if ([400, 404, 422].includes(status)) {
    const detail = await rejectionDetail(body, auth);
    return failure(`直连接口未接受请求（HTTP ${status}）。${detail ? '上游回复：' + detail : '上游没有提供具体原因。'}`);
  }
  await body?.cancel().catch(() => {});
  if (status === 401) return failure('Codex 登录已过期，请在对应的 Codex 账号中恢复登录后重新发送。');
  if (status === 403) return failure('当前 Codex 账号无权使用直连生图接口，请检查账号权限。');
  if (status === 429) return failure(quotaMessage);
  return new Error(`直连生图服务返回 HTTP ${status}，请核对结果后再决定是否重试。`);
}

// A final response can omit items that were already delivered over the stream.
// Retain only user-facing reply fields, never reasoning, reference images or raw events.
function rememberReply(reply, event, output) {
  function record(type, value, append = false) {
    if (typeof value !== 'string' || !value.length) return;
    reply[type] = ((append ? reply[type] || '' : '') + value.slice(0, 4096)).slice(0, 4096);
  }
  function part(value) {
    if (value?.type === 'output_text') record('text', value.text);
    if (value?.type === 'refusal') record('refusal', value.refusal);
  }
  if (event.type === 'response.content_part.done') part(event.part);
  if (event.type === 'response.output_text.delta') record('text', event.delta, true);
  if (event.type === 'response.output_text.done') record('text', event.text);
  if (event.type === 'response.refusal.delta') record('refusal', event.delta, true);
  if (event.type === 'response.refusal.done') record('refusal', event.refusal);
  for (const item of output || []) {
    if (item?.type === 'message' && Array.isArray(item.content)) item.content.forEach(part);
    if (item?.type === 'image_generation_call' && item.error) {
      record('code', item.error.code);
      record('error', item.error.message ?? item.error);
    }
  }
  const error = event.response?.error ?? event.error;
  record('code', error?.code ?? event.response?.incomplete_details?.reason ?? event.code);
  record('error', error?.message ?? (event.type === 'error' ? event.message : undefined));
}

function noImageFailure(reply, completed, auth) {
  const code = /^[a-z0-9_.-]{1,100}$/i.test(reply.code || '') ? reply.code : '';
  let summary = completed ? '本轮已结束，接口未返回图片。' : '直连接口未完成本轮生图。';
  if (/moderation|content_policy|content_filter|safety/i.test(code)) summary = '本轮生图被内容审核拦截。';
  else if (/quota|rate_limit|usage_limit/i.test(code)) summary = quotaMessage;
  else if (reply.refusal) summary = '上游拒绝了本轮生图请求。';
  const detail = reply.refusal || reply.error || reply.text;
  if (code) summary += `（${safeReply(code, auth)}）`;
  if (detail?.trim()) return failure(`${summary} 上游回复：${safeReply(detail, auth)}`);
  return failure(code ? summary : summary + ' 上游没有提供具体原因。');
}

export async function generateDirectImage({ prompt, references, model }, { config, signal, onDispatch, onProgress }) {
  let auth;
  try { auth = await directImageAuth(config); }
  catch { throw failure('直连生图需要有效的 Codex 文件登录。请检查设置中的 Codex 认证目录，并在对应目录用 ChatGPT 账号登录。仅使用 API Key 或系统钥匙串时无法直连。'); }
  const content = references.map(image => ({ type: 'input_image', image_url: `data:${image.mimeType};base64,${image.data}` }));
  content.push({ type: 'input_text', text: prompt });
  const body = JSON.stringify({
    model, instructions: 'You are an image generation assistant.',
    input: [{ type: 'message', role: 'user', content }], tools: [{ type: 'image_generation', output_format: 'png' }],
    tool_choice: 'required', parallel_tool_calls: false, store: false, stream: true,
  });
  const requestId = randomUUID();
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15 * 60 * 1000)]);
  const dispatcher = await localClashDispatcher(requestSignal);
  requestSignal.throwIfAborted();
  onDispatch();
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: requestSignal, dispatcher, body,
    headers: { authorization: `Bearer ${auth.accessToken}`, 'chatgpt-account-id': auth.chatgptAccountId,
      'content-type': 'application/json', accept: 'text/event-stream', originator: 'jiva',
      version: codexClientVersion, session_id: requestId, 'x-client-request-id': requestId },
  }).catch(error => {
    if (requestSignal.aborted) throw new Error('直连请求已中止，上游可能仍在处理。');
    const route = dispatcher ? '通过本机 Clash 连接 ChatGPT' : '连接 ChatGPT';
    const code = error.cause?.code;
    const reason = typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? `（${code}）` : '';
    throw new Error(`${route} 时未收到响应${reason}。`);
  });
  if (!response.ok) throw await httpFailure(response, auth);
  if (!response.body) throw new Error('直连响应缺少图片数据，上游可能已执行。');
  const reply = {};
  for await (const event of responseEvents(response.body)) {
    if (event.type === 'response.image_generation_call.generating') onProgress({ message: '正在生成图片' });
    const failed = ['error', 'response.failed', 'response.incomplete'].includes(event.type);
    const completed = event.type === 'response.completed';
    const output = event.type === 'response.output_item.done' ? [event.item] : (completed || failed) ? event.response?.output : [];
    if (failed) {
      rememberReply(reply, event, output);
      throw noImageFailure(reply, false, auth);
    }
    const image = output?.find(item => item?.type === 'image_generation_call' && typeof item.result === 'string' && item.result.length);
    if (image) {
      if (image.result.length > maxEncodedLength || !/^[a-zA-Z0-9+/]+={0,2}$/.test(image.result)) throw failure('直连接口返回的图片数据无效或超过 25 MiB。');
      return { bytes: Buffer.from(image.result, 'base64') };
    }
    rememberReply(reply, event, output);
    if (completed) throw noImageFailure(reply, true, auth);
  }
  throw new Error('直连响应在收到图片前中断，上游可能仍在处理。');
}
