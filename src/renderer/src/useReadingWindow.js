import { useLayoutEffect, useRef, useState } from "react";

// Reserve each entire row including its divider. Navigation can land on any
// loaded item without measuring the hundreds of previews that precede it.
export const rowHeight = 80;
const overscan = 6;

export default function useReadingWindow({ total, active, activeId, onChoose, position }) {
  const root = useRef(null), list = useRef(null);
  const focusIndex = useRef(null);
  const previous = useRef({ active: position.index, activeId: position.id });
  const [view, setView] = useState({ top: position.top || 0, height: 560, wide: false });
  function measure() {
    const node = list.current;
    if (!node?.clientWidth) return;
    position.top = node.scrollTop;
    const first = Math.floor(node.scrollTop / rowHeight);
    const wide = root.current.clientWidth >= 738;
    setView(old => old.height === node.clientHeight && wide === old.wide && Math.floor(old.top / rowHeight) === first
      ? old : { top: node.scrollTop, height: node.clientHeight, wide });
  }
  useLayoutEffect(() => {
    const stage = root.current, node = list.current;
    function fit() {
      if (!stage.clientWidth) return;
      const room = window.innerHeight - Math.max(0, stage.getBoundingClientRect().top);
      stage.style.setProperty("--reader-height", `${Math.max(320, room - 20)}px`);
      measure();
    }
    node.scrollTop = position.top || 0;
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    const filters = stage.closest(".wiki-float")?.querySelector(".ui-float-inline-filters");
    if (filters) observer.observe(filters);
    window.addEventListener("resize", fit);
    fit();
    return () => { observer.disconnect(); window.removeEventListener("resize", fit); };
  }, [position]);

  useLayoutEffect(() => {
    const old = previous.current;
    const node = list.current;
    if (!node?.clientWidth) return;
    previous.current = { active, activeId };
    if (old.activeId !== activeId || old.active == null || old.active === active) return;
    // Follow a visible row when saving an edit changes the sort order.
    // Scrolling away to explore other rows must not pull the reader back.
    const y = old.active * rowHeight;
    if (y + rowHeight <= node.scrollTop || y >= node.scrollTop + node.clientHeight) return;
    node.scrollTop += (active - old.active) * rowHeight;
    measure();
  });

  const start = Math.max(0, Math.min(total, Math.floor(view.top / rowHeight)) - overscan);
  const end = Math.min(total, Math.ceil((view.top + view.height) / rowHeight) + overscan);
  // Keep the roving tab stop available even when the active item is scrolled out of view.
  const indexes = Array.from({ length: end - start }, (_, i) => start + i);
  if (active >= 0 && active < start) indexes.unshift(active);
  if (active >= end && active < total) indexes.push(active);

  function move(index) {
    if (index < 0 || index >= total) return;
    const node = list.current;
    const y = index * rowHeight;
    if (y < node.scrollTop) node.scrollTop = y;
    else if (y + rowHeight > node.scrollTop + node.clientHeight) node.scrollTop = y + rowHeight - node.clientHeight;
    focusIndex.current = index;
    onChoose(index);
    measure();
  }
  useLayoutEffect(() => {
    if (focusIndex.current == null) return;
    const target = list.current.querySelector(`[data-reader-index="${focusIndex.current}"]`);
    if (target) {
      target.focus({ preventScroll: true });
      focusIndex.current = null;
    }
  });
  function navigate(event, index) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const page = Math.max(1, Math.floor(view.height / rowHeight) - 1);
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, PageUp: index - page, PageDown: index + page, Home: 0, End: total - 1 }[event.key];
    if (typeof next === "number") {
      event.preventDefault();
      move(Math.max(0, Math.min(total - 1, next)));
    }
  }
  return { root, list, indexes, wide: view.wide, measure, navigate, move, nearEnd: end >= total - 4 };
}
