import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, GripVertical, MoreHorizontal, Pin, PinOff, RotateCcw } from 'lucide-react';
import { IconButton } from '../../ui/Button.jsx';
import ContextMenu from '../../ui/ContextMenu.jsx';
import WorkbenchArchivedSessions from './WorkbenchArchivedSessions.jsx';
import { orderRecentSessions } from './sessionList.js';

// Like material pins, keep only IDs across desktop backend port changes.
const orderCookie = 'jivaRecentSessionOrder';
function readOrder() {
  try {
    const entry = document.cookie.split(';').map(item => item.trim()).find(item => item.startsWith(orderCookie + '='));
    return entry ? entry.slice(orderCookie.length + 1).split('.').map(Number).filter(id => Number.isSafeInteger(id) && id > 0) : [];
  } catch { return []; }
}

export default function WorkbenchRecentSessions({ sessions, selected, busy, onChoose, onPlacement, children }) {
  const [order, setOrder] = useState(readOrder);
  const [menu, setMenu] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [preview, setPreview] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const drag = useRef(null);
  const suppressClick = useRef(false);
  const rows = orderRecentSessions(sessions, order);
  const ids = rows.map(row => row.id);
  const pinnedCount = rows.filter(row => row.data.pinned).length;
  const sortable = index => !busy && (index < pinnedCount ? pinnedCount : rows.length - pinnedCount) > 1;
  const chronological = orderRecentSessions(sessions, []);
  const isCustom = next => next.some((id, index) => id !== chronological[index].id);
  const target = menu && rows.find(row => row.id === menu.id);

  function openMenu(event, id) {
    event.preventDefault();
    if (busy || drag.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    setMenu(event.type === 'contextmenu' && event.clientX
      ? { id, x: event.clientX, y: event.clientY }
      : { id, x: box.right - 160, y: box.bottom });
  }

  function place(placement) {
    setMenu(null);
    onPlacement(target.id, placement, () => {
      const message = { pinned: '已置顶', recent: '已取消置顶', archived: '已归档' }[placement];
      setAnnouncement(`${target.data.title} ${message}`);
    });
  }

  function save(next) {
    const custom = isCustom(next) ? next : [];
    setOrder(custom);
    try {
      document.cookie = `${orderCookie}=${custom.join('.')}; Path=/; Max-Age=${custom.length ? 31536000 : 0}; SameSite=Strict`;
    } catch { /* Keep the in-memory order when preferences cannot be saved. */ }
  }

  function move(from, to) {
    if (from === to || !rows[to] || (from < pinnedCount) !== (to < pinnedCount)) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, ids[from]);
    save(next);
    setAnnouncement(`${rows[from].data.title} 已移到第 ${to + 1} 位，共 ${rows.length} 条`);
  }

  function cancelDrag() {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    cancelAnimationFrame(current.frame);
    current.button.style.transform = '';
    setPreview(null);
  }

  // Status updates can continue mid-drag, but a changed list invalidates the drop positions.
  useLayoutEffect(() => {
    function escape(event) {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      cancelDrag();
    }
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancelDrag);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancelDrag);
      cancelDrag();
    };
  }, [ids.join('.'), pinnedCount, busy]);

  function start(event, from) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    // On touchscreens the rest of the row remains available for scrolling.
    if (!sortable(from) || (event.pointerType === 'touch' && !event.target.closest('.workbench-recent-grip'))) return;
    const button = event.currentTarget, list = button.closest('.workbench-recent-list');
    const box = button.getBoundingClientRect();
    button.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId, button, list, rail: list.closest('.workbench-sessions'), from,
      startX: event.clientX, startY: event.clientY, grabY: event.clientY - box.top,
      step: (list.getBoundingClientRect().height - box.height) / (rows.length - 1),
    };
  }

  function position(current, scroll = true) {
    const { rail, list, button, x, y, from, step, grabY } = current;
    const bounds = rail.getBoundingClientRect();
    const inside = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    const edge = Math.max(0, y - bounds.bottom + 36) - Math.max(0, bounds.top + 36 - y);
    // Stop at the first recent row instead of scrolling into the projects above it.
    if (scroll && inside && edge && (edge > 0 || list.getBoundingClientRect().top < bounds.top)) {
      rail.scrollTop += Math.sign(edge) * Math.ceil(Math.abs(edge) / 3);
    }
    const box = list.getBoundingClientRect();
    const valid = inside && y >= box.top - step / 2 && y <= box.bottom + step / 2;
    const first = from < pinnedCount ? 0 : pinnedCount;
    const last = from < pinnedCount ? pinnedCount - 1 : rows.length - 1;
    const offset = Math.max(first * step, Math.min(last * step, y - box.top - grabY));
    const to = valid ? Math.round(offset / step) : from;
    // Keep the captured button in place in the DOM until release.
    button.style.transform = valid ? `translateY(${offset - from * step}px)` : '';
    if (current.to !== to || current.valid !== valid) {
      current.to = to;
      current.valid = valid;
      setPreview(valid ? { from, to, step } : null);
    }
  }

  function track(event) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    if (current.frame || Math.hypot(current.x - current.startX, current.y - current.startY) < 5) return;
    suppressClick.current = true;
    function tick() {
      position(current);
      current.frame = requestAnimationFrame(tick);
    }
    tick();
  }

  function drop(event) {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (current.frame) {
      current.x = event.clientX;
      current.y = event.clientY;
      position(current, false);
      move(current.from, current.to);
    }
    cancelDrag();
  }

  function keyDown(event, index) {
    if (!sortable(index) || drag.current || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const button = event.currentTarget;
    move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
    requestAnimationFrame(() => {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest' });
    });
  }

  return <>
    <div className="workbench-rail-title workbench-recent-heading">最近
      <div className="workbench-recent-tools">
        {isCustom(ids) && <IconButton icon={RotateCcw} size="sm" label="恢复时间排序" disabled={busy}
          onClick={() => { save([]); setAnnouncement('已恢复时间排序'); }} />}
        <IconButton icon={Archive} size="sm" label="已归档会话" disabled={busy} onClick={() => setShowArchived(true)} />
      </div>
    </div>
    {!rows.length ? <p className="workbench-muted">首次发送后，会话会保存在这里。</p> :
      <div className="workbench-recent-list" data-dragging={preview ? '' : undefined}>
        {rows.map((session, index) => {
          let shift = 0;
          if (preview && preview.from < index && index <= preview.to) shift = -preview.step;
          if (preview && preview.to <= index && index < preview.from) shift = preview.step;
          return <div key={session.id} className="workbench-recent-row" onContextMenu={event => openMenu(event, session.id)}>
            <button type="button" className="workbench-recent" disabled={busy}
              aria-current={selected === session.id ? 'page' : undefined}
              aria-keyshortcuts={sortable(index) ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
              data-dragging={index === preview?.from ? '' : undefined}
              style={shift ? { translate: `0 ${shift}px` } : undefined}
              onPointerDown={event => start(event, index)} onPointerMove={track} onPointerUp={drop}
              onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} onKeyDown={event => keyDown(event, index)}
              onClick={event => { if (!event.detail || !suppressClick.current) onChoose(session.id); }}>
              {session.data.pinned && <Pin className="workbench-recent-pin" aria-label="已置顶" size={13} />}
              {children(session)}
              {sortable(index) && <span className="workbench-recent-grip" aria-hidden="true" title="拖动排序，或按 Alt + ↑ / ↓ 移动"><GripVertical size={14} /></span>}
            </button>
            <IconButton icon={MoreHorizontal} className="workbench-recent-menu" size="sm" disabled={busy}
              label="会话操作" aria-description={session.data.title} aria-haspopup="menu" aria-expanded={target?.id === session.id}
              onClick={event => openMenu(event, session.id)} />
          </div>;
        })}
      </div>}
    {target && createPortal(<ContextMenu menu={menu} label="会话操作" onClose={() => setMenu(null)}>
      {target.data.pinned
        ? <button type="button" role="menuitem" disabled={busy} onClick={() => place('recent')}><PinOff size={16} />取消置顶</button>
        : <button type="button" role="menuitem" disabled={busy} onClick={() => place('pinned')}><Pin size={16} />置顶会话</button>}
      <button type="button" role="menuitem" disabled={busy} onClick={() => place('archived')}
        title="从侧栏移除，保留会话记录和文件"><Archive size={16} />删除（归档）</button>
    </ContextMenu>, document.body)}
    {showArchived && <WorkbenchArchivedSessions busy={busy} onClose={() => setShowArchived(false)} onChoose={onChoose} onPlacement={onPlacement} />}
    <span className="visually-hidden" aria-live="polite">{announcement}</span>
  </>;
}
