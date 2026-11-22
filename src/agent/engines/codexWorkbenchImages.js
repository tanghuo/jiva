import { lstat, open, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { imageErrorMessage } from '../executors/codexImageErrors.js';
import { maxAttachmentBytes } from '../../shared/domain/agentWorkbench/attachments.js';

export const imageConversationInstructions = 'Use the native image generation tool for image requests. For edits, use num_last_images_to_include. When the current message contains attachments, use exactly the count stated in that message, which selects those images as references. When editing the latest generated image without attachments, use num_last_images_to_include: 1. For a fresh generation with no references, omit that argument. Never use referenced_image_paths in this conversation.';

export function imageConversationInput(text, references) {
  if (!references.length) return [{ type: 'text', text }];
  return [
    { type: 'text', text: `${text}\n\nJiva image attachments for this turn: ${references.length}. Use num_last_images_to_include: ${references.length} to pass these exact images to ImageGen.` },
    ...references.map(image => ({ type: 'image', url: `data:${image.mimeType};base64,${image.data}` })),
  ];
}

export async function codexImageResult(item, { cwd, codexHome, threadId }) {
  if (item.failure || item.error || ['failed', 'declined', 'cancelled'].includes(item.status)) throw new Error(imageErrorMessage(item.failure || item.error));
  const inline = typeof item.result === 'string' && item.result.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '').trim();
  if (inline && inline.length <= 4 * Math.ceil(maxAttachmentBytes / 3) && /^[A-Za-z0-9+/]+={0,2}$/.test(inline)) return Buffer.from(inline, 'base64');

  const file = item.savedPath;
  const unavailable = () => new Error('Codex 未返回可读取的图片文件或图片数据');
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\0:]/.test(process.platform === 'win32' ? file.slice(2) : file) || !/^[\w-]+$/.test(threadId)) throw unavailable();
  const home = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const matches = (a, b) => !path.relative(a, b);
  const roots = [[home, 'generated_images', threadId], [cwd, 'generated_images']];
  const location = roots.find(parts => matches(path.join(...parts), path.dirname(file)));
  if (!location || !/\.(png|jpe?g|webp)$/i.test(file)) throw unavailable();
  const [base, ...parts] = location;
  const root = path.join(await realpath(base), ...parts);
  const canonical = await realpath(file);
  if (!matches(path.dirname(canonical), root) || !(await lstat(file)).isFile()) throw unavailable();
  const handle = await open(canonical, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > maxAttachmentBytes) throw unavailable();
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read({ buffer: bytes, offset: length, position: length });
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== info.size) throw unavailable();
    return bytes.subarray(0, length);
  } finally { await handle.close(); }
}
