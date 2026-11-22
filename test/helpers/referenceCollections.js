import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export function poseRecord(id, system = '体系甲', group = 'P001', view = '正面', category = '站姿') {
  return { id, '体系': system, '姿势编号': group, '分类': category, '姿势名称': `${category}${group}`, '角度': view, '原图': `img/${id}.png`, '缩略图': `thumbs/${id}.jpg` };
}
export async function writePoseSource(directory, rows = [poseRecord('a_front'), poseRecord('a_side', '体系甲', 'P001', '侧面'), poseRecord('b_front', '体系乙', 'P001', '正面', '坐姿')]) {
  await mkdir(path.join(directory, 'data'), { recursive: true });
  await mkdir(path.join(directory, 'img'), { recursive: true });
  await writeFile(path.join(directory, 'data', 'pose-zh.json'), JSON.stringify(rows));
  const bytes = await sharp({ create: { width: 12, height: 20, channels: 3, background: '#567890' } }).png().toBuffer();
  for (const row of rows) if (row['原图'].startsWith('img/')) await writeFile(path.join(directory, row['原图']), bytes);
  return { rows, bytes };
}
