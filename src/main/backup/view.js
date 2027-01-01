const ui = id => document.getElementById(id);
const progress = document.querySelector("progress");
const pickers = [...document.querySelectorAll("[data-pick]")];
const selected = new Set();
const assistant = window.jivaBackup;
let mode = "create", running = false, picking = false;

function size(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = 0;
  while (bytes >= 1024 && n < units.length - 1) { bytes /= 1024; n++; }
  return bytes.toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + " " + units[n];
}

function controls() {
  const create = mode === "create";
  const ready = create ? selected.has("source") && selected.has("destination") : selected.has("backup");
  for (const button of [...pickers, ui("create"), ui("verify")]) button.disabled = picking || running;
  ui("run").disabled = !ready || picking || running;
  ui("run").hidden = running;
  ui("cancel").hidden = !running;
  ui("hint").textContent = running ? "正在处理，请勿移动或修改文件。" : create
    ? "复制笔记、媒体和配置，完成后自动校验。" : "仅检查文件内容和目录结构。";
}

function chooseMode(next) {
  if (next === mode) return;
  mode = next;
  const create = mode === "create";
  ui("create").setAttribute("aria-pressed", String(create));
  ui("verify").setAttribute("aria-pressed", String(!create));
  ui("createFields").hidden = !create;
  ui("verifyFields").hidden = create;
  ui("privacy").hidden = !create;
  ui("feedback").hidden = true;
  ui("title").textContent = create ? "给资料库留一份副本" : "检查副本是否完整";
  ui("intro").textContent = create ? "请先完全退出 Jiva 和后台。复制时请保持两个目录不变。"
    : "对照备份时的校验记录，检查是否有文件缺失、新增或改动。";
  ui("run").textContent = create ? "开始备份" : "开始校验";
  controls();
}
function feedback(state, text, detail = "") {
  ui("feedback").hidden = false;
  ui("feedback").dataset.state = state;
  ui("message").textContent = text;
  ui("output").textContent = detail;
  progress.hidden = state !== "working";
  if (state !== "working") ui("feedback").focus();
}

ui("create").onclick = () => chooseMode("create");
ui("verify").onclick = () => chooseMode("verify");
for (const button of pickers) button.onclick = async () => {
  const key = button.dataset.pick;
  picking = true;
  controls();
  try {
    const path = await assistant.choose(key);
    if (!path) return;
    selected.add(key);
    ui(key).textContent = path;
    ui(key).classList.add("selected");
    ui("feedback").hidden = true;
  } catch (error) { feedback("error", "无法选择文件夹，请重试。", error.message); }
  finally {
    picking = false;
    controls();
    if (ui("feedback").hidden) button.focus();
  }
};
ui("cancel").onclick = async () => {
  ui("cancel").disabled = true;
  try { await assistant.cancel(); }
  catch { ui("cancel").disabled = false; }
};
ui("run").onclick = async () => {
  running = true;
  controls();
  ui("cancel").disabled = false;
  ui("cancel").focus();
  progress.removeAttribute("value");
  feedback("working", "正在检查目录…");
  try {
    const { result, error, partial } = await assistant.run(mode);
    if (!result) {
      feedback("error", error, partial ? "未完成的副本保留在 " + partial : "");
      return;
    }
    const action = mode === "create" ? "已备份并校验" : "校验通过";
    feedback("success", action + " · " + result.files.toLocaleString("zh-CN") + " 个文件 · " + size(result.bytes), result.directory);
  } catch (error) { feedback("error", "操作未能完成，请检查目录权限与磁盘空间。", error.message); }
  finally { running = false; controls(); }
};
if (assistant) {
  assistant.onProgress(({ stage, files, bytes, totalFiles, totalBytes }) => {
    if (!running || stage === "scan") return;
    const label = stage === "copy" ? "正在复制" : "正在校验";
    progress.value = (bytes / totalBytes) * 100;
    progress.setAttribute("aria-label", label);
    feedback("working", label + " · " + files + " / " + totalFiles + " 个文件 · " + size(bytes) + " / " + size(totalBytes));
  });
  controls();
} else {
  for (const button of document.querySelectorAll("button")) button.disabled = true;
  feedback("error", "请通过 Jiva 桌面版启动备份助手。");
}
