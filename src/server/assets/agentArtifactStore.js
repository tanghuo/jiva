import { mkdir, writeFile, readFile, rename, rm, readdir, open } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { agentError } from '../../shared/domain/agentWorkbench/contracts.js';
import { attachmentKind, attachmentError } from '../../shared/domain/agentWorkbench/attachments.js';
import { maxGeneratedVideoBytes } from '../../shared/domain/grokVideo.js';
import { validateVideo } from './videoFormat.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function createAgentArtifactStore(dataDir) {
  const root = path.join(dataDir, 'agent-artifacts'), staging = path.join(root, 'staging'), objects = path.join(root, 'objects');
  function location(key) { if (!/^[a-f0-9]{64}-[a-f0-9-]{36}\.[a-z0-9]{1,12}$/.test(key)) throw agentError('INVALID_STORAGE_KEY', '无效的产物存储标识'); return path.join(objects, key); }
  return {
    async saveAttachment(bytes, file) {
      const problem = attachmentError([{ ...file, size: bytes.length }]);
      if (problem) throw agentError('INVALID_ATTACHMENT', problem);
      const metadata = { source: 'user', filename: file.name };
      const kind = attachmentKind(file);
      if (kind === 'image') return this.saveImage(bytes, metadata);
      const extension = /\.([a-z0-9]{1,12})$/i.exec(file.name)?.[1].toLowerCase() || 'bin';
      const digest = hash(bytes), storageKey = `${digest}-${randomUUID()}.${extension}`;
      await mkdir(staging, { recursive: true }); await mkdir(objects, { recursive: true });
      const temp = path.join(staging, `${randomUUID()}.tmp`);
      try { await writeFile(temp, bytes, { flag: 'wx' }); await rename(temp, location(storageKey)); }
      finally { await rm(temp, { force: true }); }
      return { type: 'file', storageKey, hash: digest, byteSize: bytes.length, mimeType: kind === 'pdf' ? 'application/pdf' : file.type || 'application/octet-stream', producer: 'user-upload', metadata };
    },
    async fileReference(artifact) {
      await this.read(artifact);
      return { path: location(artifact.storageKey), name: artifact.metadata.filename || artifact.storageKey, mimeType: artifact.mimeType, size: artifact.byteSize };
    },
    async saveText(text, metadata = {}) {
      const bytes = Buffer.from(text);
      if (bytes.length > 2 * 1024 * 1024) throw agentError('ARTIFACT_LIMIT', '文字产物超过 2 MiB');
      const digest = hash(bytes), storageKey = `${digest}-${randomUUID()}.txt`;
      await mkdir(staging, { recursive: true }); await mkdir(objects, { recursive: true });
      const temp = path.join(staging, `${randomUUID()}.tmp`);
      try { await writeFile(temp, bytes, { flag: 'wx' }); await rename(temp, location(storageKey)); } finally { await rm(temp, { force: true }); }
      return { type: 'text', storageKey, hash: digest, byteSize: bytes.length, mimeType: 'text/plain', producer: 'application-workflow-task', metadata };
    },
    async saveVideo(bytes, metadata) {
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > maxGeneratedVideoBytes) throw agentError('INVALID_VIDEO', '生成视频须在 64 MiB 以内');
      const digest = hash(bytes), storageKey = `${digest}-${randomUUID()}.mp4`;
      await mkdir(staging, { recursive: true }); await mkdir(objects, { recursive: true });
      const temp = path.join(staging, `${randomUUID()}.tmp`);
      try {
        const handle = await open(temp, 'wx+');
        try { await handle.writeFile(bytes); await validateVideo(handle, bytes.length, 'mp4'); }
        finally { await handle.close(); }
        await rename(temp, location(storageKey));
      } finally { await rm(temp, { force: true }); }
      return { type: 'video', storageKey, hash: digest, byteSize: bytes.length, mimeType: 'video/mp4', producer: 'application-video-task', metadata };
    },
    async openVideo(artifact) {
      if (artifact.type !== 'video') throw agentError('NOT_VIDEO', '请选择视频产物');
      return { handle: await open(location(artifact.storageKey), 'r'), contentType: artifact.mimeType, byteSize: artifact.byteSize, contentHash: artifact.hash };
    },
    async saveImage(bytes, metadata = {}) {
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 25 * 1024 * 1024) throw agentError('INVALID_IMAGE', '图片须在 25 MiB 以内');
      const image = sharp(bytes, { limitInputPixels: 40000000, failOn: 'warning' }), info = await image.metadata();
      if (!['png', 'jpeg', 'webp'].includes(info.format) || (info.pages || 1) !== 1) throw agentError('INVALID_IMAGE', '仅支持单张 PNG、JPEG、WebP');
      await image.stats();
      const digest = hash(bytes), storageKey = `${digest}-${randomUUID()}.${info.format}`;
      await mkdir(staging, { recursive: true }); await mkdir(objects, { recursive: true });
      const temp = path.join(staging, `${randomUUID()}.tmp`);
      try { await writeFile(temp, bytes, { flag: 'wx' }); await rename(temp, location(storageKey)); }
      finally { await rm(temp, { force: true }); }
      return { type: 'image', storageKey, hash: digest, byteSize: bytes.length, mimeType: `image/${info.format}`, producer: 'application-image-task', metadata: { ...metadata, width: info.width, height: info.height } };
    },
    async read(artifact) {
      const bytes = await readFile(location(artifact.storageKey));
      if (bytes.length !== artifact.byteSize || hash(bytes) !== artifact.hash) throw agentError('ARTIFACT_CORRUPT', '产物文件缺失或损坏，请核查备份', 410);
      return bytes;
    },
    async modelImage(artifact) {
      return this.previewImage(await this.read(artifact));
    },
    thumbnail(input) {
      return sharp(input, { limitInputPixels: 40000000 }).rotate()
        .resize({ width: 400, height: 300, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
    },
    async imageReference(input, mimeType) {
      const limit = 2 * 1024 * 1024;
      if (input.length <= limit) return { type: 'image', mimeType, data: input.toString('base64') };
      const bytes = await sharp(input, { limitInputPixels: 40000000 }).rotate().resize({ width: 1536, height: 1536, fit: 'inside', withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
      if (bytes.length > limit) throw agentError('IMAGE_LIMIT', '参考图仍过大，请缩小后再添加');
      return { type: 'image', mimeType: 'image/webp', data: bytes.toString('base64') };
    },
    async previewImage(input, size = 1536) {
      const bytes = await sharp(input, { limitInputPixels: 40000000 }).rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      if (bytes.length > 2 * 1024 * 1024) throw agentError('IMAGE_LIMIT', '缩略图仍过大，请另选参考图');
      return { type: 'image', mimeType: 'image/jpeg', data: bytes.toString('base64') };
    },
    async attemptDirectory(attemptId) {
      if (!Number.isSafeInteger(attemptId) || attemptId < 1) throw agentError('INVALID_ATTEMPT', '无效尝试标识');
      const dir = path.join(dataDir, 'agent-task-workspaces', String(attemptId)); await mkdir(dir, { recursive: true }); return dir;
    },
    async stageResult(attemptId, bytes, limit = 25 * 1024 * 1024) {
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > limit) throw agentError('ARTIFACT_LIMIT', '生成结果为空或超过大小限制');
      const directory = await this.attemptDirectory(attemptId), temp = path.join(directory, `result-${randomUUID()}.tmp`);
      try { await writeFile(temp, bytes, { flag: 'wx' }); await rename(temp, path.join(directory, 'result.bin')); }
      finally { await rm(temp, { force: true }); }
      return { hash: hash(bytes), byteSize: bytes.length };
    },
    async stagedResult(attemptId, expected, limit = 25 * 1024 * 1024) {
      const bytes = await readFile(path.join(await this.attemptDirectory(attemptId), 'result.bin'));
      if (bytes.length > limit || expected && (hash(bytes) !== expected.hash || bytes.length !== expected.byteSize)) throw agentError('ARTIFACT_CORRUPT', '取回暂存文件已变化', 410);
      return bytes;
    },
    async materialize(artifact, directory) { const file = path.join(directory, artifact.storageKey); await writeFile(file, await this.read(artifact), { flag: 'wx' }); return file; },
    async materializeBytes(bytes, directory) { const info = await sharp(bytes).metadata(); if (!['png', 'jpeg', 'webp'].includes(info.format)) throw agentError('INVALID_IMAGE', '无效参考图片'); const file = path.join(directory, `${randomUUID()}.${info.format}`); await writeFile(file, bytes, { flag: 'wx' }); return file; },
    async unreferenced(known) { const files = await readdir(objects).catch(error => { if (error.code === 'ENOENT') return []; throw error; }); return files.filter(file => !known.has(file)); },
  };
}
