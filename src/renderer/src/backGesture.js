import { isEditableTarget } from "./shortcuts.js";

const minDistance = 64;
const dialogSelector = "dialog[open], [role='dialog']";
const overlaySelector = `${dialogSelector}, [role='menu'], [role='listbox'], details.library-menu[open]`;
const visible = node => node.getClientRects().length > 0;

function backTarget(target) {
  if (!target?.closest || isEditableTarget(target) || document.fullscreenElement) return null;
  const dialog = target.closest(dialogSelector);
  if (!dialog && [...document.querySelectorAll(overlaySelector)].some(visible)) return null;
  const button = [...(dialog || document).querySelectorAll("button[data-gesture-back]")].find(visible);
  if (button) return button.disabled ? null : button;
  return !dialog && history.state?.jivaCanGoBack ? history : null;
}

export function installBackGesture(isBusy) {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  let start = null;
  let suppressMenu = false;
  const reset = () => { start = null; suppressMenu = false; };

  // Only navigate back from entries created by navigation inside this app.
  function markEntry(canGoBack) {
    if (history.state?.jivaCanGoBack == null) history.replaceState({ ...history.state, jivaCanGoBack: canGoBack }, "");
  }
  markEntry(false);
  window.addEventListener("popstate", () => { start = null; }, options);
  window.addEventListener("hashchange", () => { start = null; markEntry(true); }, options);
  window.addEventListener("pointerdown", event => {
    reset();
    if (event.pointerType !== "mouse" || event.button !== 2 || event.buttons !== 2 || isBusy()) return;
    const action = backTarget(event.target);
    if (action) start = { id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target, action };
  }, options);
  window.addEventListener("pointermove", event => {
    if (start && event.pointerId === start.id && event.buttons !== 2) start = null;
  }, options);
  window.addEventListener("pointerup", event => {
    const press = start;
    start = null;
    if (!press || event.pointerId !== press.id || event.button !== 2 || event.buttons || isBusy()) return;
    const left = press.x - event.clientX;
    if (left < minDistance || left < Math.abs(event.clientY - press.y) * 1.5) return;
    if (!press.target.isConnected || backTarget(press.target) !== press.action) return;
    suppressMenu = true;
    if (press.action === history) history.back();
    else press.action.click();
  }, options);
  window.addEventListener("contextmenu", event => {
    if (suppressMenu && event.button === 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressMenu = false;
    }
  }, options);
  window.addEventListener("pointercancel", reset, options);
  window.addEventListener("blur", reset, { signal: controller.signal });
  return () => controller.abort();
}
