import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from 'node:child_process';
import { build, Platform, Arch } from "electron-builder";
import { getLoadablePath } from "sqlite-vec";

if (process.platform !== "win32" || Number(process.versions.node.split(".")[0]) < 24) {
  throw new Error("Windows packaging requires Windows and Node.js 24 or newer.");
}
const directoryOnly = process.argv.includes("--dir");
execFileSync(process.execPath, [path.resolve(import.meta.dirname, 'build-115-bridge.mjs')], { stdio: 'inherit', windowsHide: true });
process.env.ELECTRON_BUILDER_CACHE ||= path.resolve(import.meta.dirname, "../.electron-cache/builder");
await build({
  targets: Platform.WINDOWS.createTarget(directoryOnly ? ["dir"] : ["portable"], Arch.x64),
  config: {
    electronDist: path.resolve(import.meta.dirname, "../node_modules/electron/dist"),
    extraResources: [
      { from: process.execPath, to: "runtime/node.exe" },
      // electron-builder omits this transitive optional package; the loader resolves it by package name.
      { from: path.dirname(getLoadablePath()), to: "app/node_modules/sqlite-vec-windows-x64", filter: ["package.json", "vec0.dll"] },
    ],
    ...(directoryOnly ? { win: { signAndEditExecutable: false } } : {}),
  },
});

// Launchers refer to the sibling win-unpacked directory and are not part of
// the single-file portable build. Keep Windows line endings on LF checkouts.
if (directoryOnly) {
  for (const name of ["Try-Jiva.cmd", "Backup-Jiva.cmd"]) {
    const text = await readFile(path.join(import.meta.dirname, "windows", name), "ascii");
    await writeFile(path.join(import.meta.dirname, "../release", name), text.replace(/\r?\n/g, "\r\n"), "ascii");
  }
}
