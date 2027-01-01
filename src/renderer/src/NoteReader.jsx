import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Copy, X } from "lucide-react";
import { IconButton, Segmented } from "./ui/index.js";
import { literalMatches, looksLikeMarkdown } from "./libraryText.js";
import MarkedText from "./MarkedText.jsx";
import ExcerptSource from "./ExcerptSource.jsx";
import ExcerptAction from "./ExcerptAction.jsx";
import Markdown from "./Markdown.jsx";

export default function NoteReader({ body, query, onCopy, restoreScroll, scrollContainer, element, onSaved, onOpen, onLocate, disabled, anchor }) {
  const content = useRef(null);
  const [cleared, setCleared] = useState(false);
  const canExcerpt = Boolean(onSaved && element?.kind === "text" && !element.record && !element.localOnly);
  const location = !cleared && anchor && !anchor.unavailable && anchor.body === body ? anchor : null;
  const highlight = location ? body.slice(location.start, location.end) : query;
  const matches = useMemo(() => location ? [location.start] : literalMatches(body, query), [body, query, location]);
  const [index, setIndex] = useState(0);
  const active = Math.min(index, matches.length - 1);
  const [reading, setReading] = useState(() => !matches.length && looksLikeMarkdown(body));
  const tools = useRef(null), match = useRef(null);
  const previous = useRef(null);
  const lead = body.match(/^([^\s\n][^\r\n]{0,39})(?=\r?\n\s*\S)/u)?.[1];
  const finding = !reading && active >= 0;
  useLayoutEffect(() => {
    if (!finding && !canExcerpt) return;
    const controls = tools.current;
    const header = controls.closest(".wiki-detail")?.querySelector(".wiki-detail-bar");
    if (!header) return;
    // The detail bar wraps on phones and when the window is resized.
    function placeTools() {
      controls.style.top = `${header.offsetHeight + (parseFloat(getComputedStyle(header).top) || 0)}px`;
    }
    placeTools();
    const observer = new ResizeObserver(placeTools);
    observer.observe(header);
    return () => observer.disconnect();
  }, [finding, canExcerpt]);
  useLayoutEffect(() => {
    if (!finding) { previous.current = null; return; }
    if (previous.current === active) return;
    // Preserve restored reading positions. Run after the parent resets the scroll
    // when the user moves directly between two search results.
    if (previous.current === null && restoreScroll) { previous.current = active; return; }
    const frame = requestAnimationFrame(() => {
      if (!match.current) return;
      previous.current = active;
      const box = match.current.getBoundingClientRect();
      const top = tools.current.getBoundingClientRect().bottom + 12;
      const scroller = scrollContainer?.current;
      const bottom = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
      if (box.top < top || box.bottom > bottom - 24) {
        const target = top + Math.max(0, (bottom - top - box.height) / 2);
        (scroller || window).scrollBy(0, box.top - target);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [active, finding, restoreScroll, scrollContainer]);

  return <>
    <div ref={tools} className="wiki-text-actions wiki-reader-tools" data-finding={finding || undefined} data-excerpt={canExcerpt || undefined}>
      <Segmented label="笔记显示方式" value={reading} onChange={setReading}
        items={[{ value: true, label: "阅读", title: "按 Markdown 排版" }, { value: false, label: "原文", title: "保留所有文字与空格" }]} />
      {anchor && !cleared && !location && <div className="wiki-match-navigation">
        <span role="status">{anchor.unavailable === "formatted" ? "来自排版后的文字，未标记位置" : "原文已变更，无法定位"}</span>
        <IconButton size="sm" icon={X} label="关闭定位提示" onClick={() => setCleared(true)} />
      </div>}
      {finding && location && <div className="wiki-match-navigation">
        <span role="status">摘录原文</span>
        <IconButton size="sm" icon={X} label="取消摘录高亮" onClick={() => setCleared(true)} />
      </div>}
      {finding && !location && <div className="wiki-match-navigation" role="group" aria-label="正文匹配位置">
        {matches.length > 1 && <IconButton size="sm" icon={ChevronUp} label="上一处匹配" onClick={() => setIndex((active + matches.length - 1) % matches.length)} />}
        <span role="status" aria-label={`第 ${active + 1} 处，共 ${matches.length} 处`}>{active + 1} / {matches.length}</span>
        {matches.length > 1 && <IconButton size="sm" icon={ChevronDown} label="下一处匹配" onClick={() => setIndex((active + 1) % matches.length)} />}
      </div>}
      {canExcerpt && <ExcerptAction root={content} element={element} reading={reading} onSaved={onSaved} onOpen={onOpen} disabled={disabled} />}
      <button className="text-button reader-copy" onClick={onCopy} title="复制完整原文" aria-label="复制文字"><Copy size={15} /><span>复制文字</span></button>
    </div>
    {element?.excerptSource && onLocate && <ExcerptSource element={element} disabled={disabled} onLocate={onLocate} />}
    {reading ? <div className="wiki-note-reading" ref={content}>
      <Markdown localNote>{body}</Markdown>
    </div> : <pre ref={content}>{active >= 0 ? <MarkedText text={body} query={highlight} active={matches[active]} matchRef={match} />
      : lead ? <><strong className="wiki-note-lead">{lead}</strong>{body.slice(lead.length)}</> : body}</pre>}
  </>;
}
