const { app, dialog } = require("electron");
const path = require("node:path");
const { readdir, realpath, writeFile } = require("node:fs/promises");
const assert = require("node:assert/strict");

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const root = process.env.JIVA_BACKUP_TEST_ROOT;
  const { openBackupWindow } = await import("../../src/main/backup/window.js");
  assert.ok(root && path.basename(root).startsWith("jiva-desktop-backup-"));
  const target = path.join(root, "backups");
  const choices = [null, target, target, path.join(root, "data")];
  dialog.showOpenDialog = async () => {
    const next = choices.shift();
    return next ? { canceled: false, filePaths: [next] } : { canceled: true, filePaths: [] };
  };
  const window = await openBackupWindow({ show: false });
  const evaluate = code => window.webContents.executeJavaScript(code);
  const click = key => evaluate("document.querySelector('" + key + "').onclick()");
  const status = () => evaluate("document.querySelector('#message').textContent");
  const capture = async name => {
    if (process.env.JIVA_BACKUP_TEST_SHOTS !== "1") return;
    await new Promise(resolve => setTimeout(resolve, 120));
    const image = await window.webContents.capturePage();
    await writeFile(path.resolve(".local/jiva-backup-" + name + ".png"), image.toPNG());
  };
  assert.equal(await evaluate("typeof window.wikiDesktop"), "undefined");
  assert.equal(await evaluate("typeof require"), "undefined");
  assert.equal(await evaluate("document.querySelector('#run').disabled"), true);
  await capture("start");
  await click("[data-pick=source]");
  assert.equal(await evaluate("document.querySelector('#run').disabled"), true);
  await click("[data-pick=source]");
  await click("[data-pick=destination]");
  await click("#run");
  assert.match(await status(), /数据目录以外/);
  await click("[data-pick=source]");
  assert.equal(await evaluate("document.querySelector('#run').disabled"), false);
  await click("#run");
  assert.match(await status(), /已备份并校验/);
  const saved = await realpath(path.join(target, (await readdir(target))[0]));
  assert.equal(await evaluate("document.querySelector('#output').textContent"), saved);
  await capture("copied");
  choices.push(saved);
  await click("#verify");
  await click("[data-pick=backup]");
  await click("#run");
  assert.match(await status(), /校验通过/);
  await writeFile(path.join(saved, "data", "new.txt"), "modified");
  await click("#run");
  assert.match(await status(), /校验不通过/);
  await capture("error");
  console.log("Jiva offline backup UI ok");
  window.close();
}).catch(error => { console.error(error); app.exit(1); });
