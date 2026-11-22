import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

export default function ContextMenu({ menu, label, onClose, children }) {
  const menuRef = useRef(null);
  useLayoutEffect(() => {
    const node = menuRef.current;
    const previous = document.activeElement;
    const { width, height } = node.getBoundingClientRect();
    node.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - width - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - height - 8))}px`;
    node.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
    const close = () => onClose();
    const pointer = (event) => { if (!node.contains(event.target)) close(); };
    const key = (event) => {
      if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
        close();
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
      }
      if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const buttons = [...node.querySelectorAll("button:not(:disabled)")];
        const index = buttons.indexOf(document.activeElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }
    };
    window.addEventListener("pointerdown", pointer);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", pointer);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const content = <div ref={menuRef} className="menu-panel wiki-back-menu" role="menu" aria-label={label} style={{ left: menu.x, top: menu.y }}>{children}</div>;
  return menu.dialog ? createPortal(content, menu.dialog) : content;
}
