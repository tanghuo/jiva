// Keyboard shortcut helpers shared by the app shell and its views.
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
export const modKey = isMac ? "⌘" : "Ctrl";

export function submitOnSaveShortcut(event) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.nativeEvent.isComposing
    || event.nativeEvent.keyCode === 229 || !["s", "Enter"].includes(event.key)) return;
  const form = event.target.closest("form");
  if (!form) return;
  event.preventDefault();
  const submit = form.querySelector('button[type="submit"]:enabled');
  if (!event.repeat && submit) form.requestSubmit(submit);
}

/** True when a key press belongs to the focused control (typing, sliders, media, menus). */
export function isEditableTarget(target) {
  return Boolean(target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false']), video, audio, [role='slider'], [role='menu'], [role='listbox'], .react-flow"));
}

/** A modal dialog, menu or popover currently owns the keyboard. */
export function overlayOpen() {
  return Boolean(document.querySelector("dialog[open], [role='menu'], details.library-menu[open]"));
}

export const shortcutGroups = [
  { title: "全局", items: [
    [[modKey, "K"], "搜索当前空间（书桌显示搜索建议）"],
    [["/"], "聚焦搜索框"],
    [["?"], "显示快捷键"],
    [["Esc"], "关闭对话框、菜单；在详情页返回列表"],
  ] },
  { title: "我的书桌", items: [
    [["N"], "聚焦随手记"],
    [[modKey, "Enter"], "存为笔记（也可用 " + modKey + " + S）"],
    [["↑", "↓", "Enter"], "在搜索建议中选择并打开"],
  ] },
  { title: "内容库", items: [
    [["N"], "添加内容"],
    [["↓"], "从搜索框移到第一条结果，按 Enter 打开"],
    [[modKey, "S"], "保存正在添加或编辑的内容（也可用 " + modKey + " + Enter）"],
    [["↑", "↓", "Enter"], "阅读列表中预览、打开详情"],
    [[modKey, "Shift", "E"], "将正文中选中的文字摘录为笔记"],
    [["←", "→"], "详情页切换上一条、下一条"],
    [[modKey, "V"], "粘贴图片、视频、文字或文件夹，预览后导入"],
    [["Esc"], "在搜索框中清空关键词"],
  ] },
  { title: "Agent 工作台", items: [
    [[modKey, "Shift", "F"], "搜索工作台会话"],
    [["Enter"], "发送消息"],
    [["Shift", "Enter"], "换行"],
  ] },
  { title: "鼠标手势", items: [
    [["按住右键", "←"], "向左划动后松开，返回上一页"],
  ] },
];
