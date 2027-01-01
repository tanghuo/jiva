import { copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export async function installImageAcp(t, root) {
  const executable = path.join(root, 'image-acp.mjs');
  await copyFile(new URL('../fixtures/antigravity-image.txt', import.meta.url), executable);
  const bytes = await sharp({ create: { width: 18, height: 12, channels: 3, background: 'blue' } }).jpeg().toBuffer();
  await writeFile(path.join(root, 'result.jpeg'), bytes);
  const previous = process.env.ANTIGRAVITY_ACP_EXECUTABLE;
  process.env.ANTIGRAVITY_ACP_EXECUTABLE = executable;
  t.after(() => {
    if (previous === undefined) delete process.env.ANTIGRAVITY_ACP_EXECUTABLE;
    else process.env.ANTIGRAVITY_ACP_EXECUTABLE = previous;
  });
  return bytes;
}
