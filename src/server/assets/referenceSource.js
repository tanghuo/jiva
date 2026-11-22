import { lstat, realpath, open } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { elementError, maxImageBytes } from '../../shared/domain/elements.js';

export const referenceHash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function referenceDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory) || directory.startsWith('\\\\') || directory.startsWith('//')) throw elementError('请选择本机绝对目录');
  const root = path.resolve(directory);
  // Reject links in every path component, including the selected directory's ancestors.
  let current = path.parse(root).root;
  for (const part of path.relative(current, root).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if ((await lstat(current)).isSymbolicLink()) throw elementError('不支持链接目录');
  }
  if (!(await lstat(root)).isDirectory()) throw elementError('来源必须是目录');
  return realpath(root);
}
export async function readReferenceFile(directory, relativePath, maxBytes = maxImageBytes) {
  if (typeof relativePath !== 'string' || !relativePath || /[\x00-\x1f:]/.test(relativePath) || /^[\\/]/.test(relativePath)) throw elementError('来源图片路径无效');
  const parts = relativePath.replaceAll('\\', '/').split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw elementError('来源路径越界');
  const root = await referenceDirectory(directory);
  let target = root, expected;
  for (const part of parts) {
    target = path.join(target, part);
    expected = await lstat(target);
    if (expected.isSymbolicLink()) throw elementError('不支持链接文件或目录');
  }
  const resolved = await realpath(target), relative = path.relative(root, resolved);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw elementError('来源路径越界');
  const handle = await open(target, 'r');
  try {
    const info = await handle.stat();
    if (info.dev !== expected.dev || info.ino !== expected.ino || info.nlink > 1 || await realpath(target) !== resolved) throw elementError('不支持链接文件或正在变化的路径');
    if (!info.isFile() || info.size > maxBytes || !info.size) throw elementError('来源文件为空、类型无效或超过大小限制');
    // Bound reads even if another process grows the file after stat.
    const bytes = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await handle.read(bytes, length, bytes.length - length, null);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    if (length !== info.size) throw elementError('来源文件正在变化，请重新预览', 409);
    return bytes.subarray(0, length);
  } finally { await handle.close(); }
}
export async function referenceSourceRevision(directory, manifestHash) {
  // A local checkout may include uncommitted changes; always pin the exact manifest as well.
  try {
    const head = String(await readReferenceFile(directory, '.git/HEAD', 1024)).trim();
    const ref = head.startsWith('ref: ') ? head.slice(5) : null;
    if (ref && !/^refs\/[a-zA-Z0-9_/-]+$/.test(ref)) throw new Error('Invalid git ref');
    const revision = ref ? String(await readReferenceFile(directory, `.git/${ref}`, 1024)).trim() : head;
    if (/^[a-f0-9]{40,64}$/.test(revision)) return `${revision};manifest:${manifestHash}`;
  } catch { /* Exported directories have a content-addressed source version. */ }
  return `manifest:${manifestHash}`;
}
