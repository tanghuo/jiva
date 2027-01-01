import { mkdir, writeFile, readFile, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProject } from '../src/server/assets/codeProjectFiles.js';
import { analysisHash } from '../src/server/application/codeProjects/architecture.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = path.join(root, '.local', 'codeboarding-runs', randomUUID());
const input = path.join(work, 'input');
const output = path.join(root, 'src/server/application/codeProjects/reference/jiva-static.json');
const python = process.env.CODEBOARDING_PYTHON || path.join(root, '.local/codeboarding-venv/Scripts/python.exe');
const scan = await scanProject(root);
if (scan.truncated) throw new Error('源码扫描不完整，未替换分析结果');
const hashes = {};
for (const [file, text] of scan.texts) {
  if (!file.startsWith('src/') || !/\.[cm]?[jt]sx?$/.test(file)) continue;
  const target = path.join(input, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
  hashes[file] = analysisHash(text);
}
await writeFile(path.join(input, 'jsconfig.json'), JSON.stringify({ compilerOptions: { allowJs: true, checkJs: false, jsx: 'react-jsx', target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler' }, include: ['src/**/*'] }));
await writeFile(path.join(input, 'package.json'), '{"name":"jiva-analysis-input","type":"module","private":true}');
await writeFile(path.join(work, 'files.json'), JSON.stringify(hashes));
console.log(`CodeBoarding: ${Object.keys(hashes).length} source files; local static analysis, telemetry disabled.`);
const temporary = path.join(work, 'analysis.json');
await new Promise((resolve, reject) => {
  const child = spawn(python, [path.join(root, 'tools/export-jiva-codeboarding.py'), input, path.join(work, 'files.json'), temporary], {
    cwd: root, windowsHide: true, stdio: 'inherit', env: { ...process.env, CODEBOARDING_TELEMETRY: 'false', DO_NOT_TRACK: '1', ENABLE_MONITORING: 'false', PYTHONUTF8: '1' },
  });
  child.on('error', reject);
  child.on('exit', code => code === 0 ? resolve() : reject(new Error(`CodeBoarding exited with ${code}; previous analysis preserved`)));
});
const analysis = JSON.parse(await readFile(temporary, 'utf8'));
if (!Object.keys(analysis.methods_index).length || !analysis.edges.length) throw new Error('分析未产生有效关系，未替换原结果');
await mkdir(path.dirname(output), { recursive: true });
const next = `${output}.next`;
await writeFile(next, JSON.stringify(analysis));
await rename(next, output);
console.log(`Saved ${Object.keys(analysis.methods_index).length} symbols and ${analysis.edges.length} calls to ${path.relative(root, output)}`);
