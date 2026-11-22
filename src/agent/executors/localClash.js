import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ProxyAgent } from 'undici';

const run = promisify(execFile);
const dispatchers = new Map();

export function clashProxyPort(connections, processIds) {
  const owners = new Set(processIds.trim().split(/\s+/));
  const ports = new Set();
  for (const line of connections.split(/\r?\n/)) {
    const match = /^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0):(7890|7897)\s+0\.0\.0\.0:0\s+\S+\s+(\d+)\s*$/.exec(line);
    if (match && owners.has(match[2])) ports.add(Number(match[1]));
  }
  return [7890, 7897].find(port => ports.has(port));
}

export async function localClashDispatcher(signal) {
  if (process.platform !== 'win32') return;
  const options = { windowsHide: true, timeout: 3000, signal };
  let port;
  try {
    const [connections, processes] = await Promise.all([
      run('netstat.exe', ['-ano', '-p', 'tcp'], options),
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-Process -Name 'clash','clash-*','mihomo','mihomo-*','verge-mihomo*' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id; exit 0"], options),
    ]);
    port = clashProxyPort(connections.stdout, processes.stdout);
  } catch {
    signal?.throwIfAborted();
  }
  if (!port) return;
  if (!dispatchers.has(port)) dispatchers.set(port, new ProxyAgent(`http://127.0.0.1:${port}`));
  return dispatchers.get(port);
}
