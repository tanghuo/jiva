import { useLayoutEffect } from 'react';

function positionMenu(trigger, menu) {
  if (!trigger || !menu) return;
  const rect = trigger.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom;
  const above = rect.top >= below;
  const gap = 8, margin = 12;
  const rightLimit = window.innerWidth - menu.offsetWidth - margin;
  Object.assign(menu.style, {
    left: `${Math.max(margin, Math.min(rect.left, rightLimit))}px`,
    top: above ? 'auto' : `${rect.bottom + gap}px`,
    bottom: above ? `${window.innerHeight - rect.top + gap}px` : 'auto',
    maxHeight: `${Math.max(0, (above ? rect.top : below) - gap - margin)}px`,
  });
}

export default function useWorkbenchPopover(open, trigger, menu) {
  // Model errors and permission notices can move the launcher without resizing
  // the trigger. Measure after each render while open, before the browser paints.
  useLayoutEffect(() => {
    if (open) positionMenu(trigger.current, menu.current);
  });
  useLayoutEffect(() => {
    if (!open) return;
    const follow = event => {
      if (!menu.current?.contains(event.target)) positionMenu(trigger.current, menu.current);
    };
    document.addEventListener('scroll', follow, true);
    return () => document.removeEventListener('scroll', follow, true);
  }, [open, trigger, menu]);
}
