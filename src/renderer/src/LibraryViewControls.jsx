import { useEffect, useState } from "react";
import { Columns2, LayoutGrid, PanelsTopLeft } from "lucide-react";
import ViewMenu from "./ViewMenu.jsx";
import Select from "./Select.jsx";
import { readPreference, writePreference } from "./preferenceCookie.js";

function usePreference(key, fallback, parse, { portable = true, legacy } = {}) {
  const [value, setValue] = useState(() => {
    let stored;
    try {
      stored = localStorage.getItem(key);
      if (stored === null && legacy) stored = localStorage.getItem(legacy);
    } catch { /* Cookies can still work. */ }
    if (stored == null && portable) stored = readPreference(key);
    return stored == null ? fallback : parse(stored);
  });
  useEffect(() => {
    try { localStorage.setItem(key, String(value)); } catch { /* Keep the in-memory setting. */ }
    if (portable) writePreference(key, String(value));
  }, [key, value, portable]);
  return [value, setValue];
}

export function useLibraryView(spaceId) {
  const [view, setView] = usePreference("wikiContentView", "masonry", value => ["grid", "reader"].includes(value) ? value : "masonry");
  const [stackSimilar, setStackSimilar] = usePreference("wikiStackSimilar", false, value => value === "true");
  const [materialOnly, setMaterialOnly] = usePreference(`wikiMaterialOnly:${spaceId}`, false, value => value === "true",
    { portable: false, legacy: spaceId === 1 ? "wikiMaterialOnly" : undefined });
  const [textSort, setTextSort] = usePreference("wikiTextSort", "updated", value => value === "usage" ? "usage" : "updated");
  const [cardWidth, setCardWidth] = usePreference("wikiMasonryCardWidth", 320, stored => {
    const width = Number(stored);
    return width >= 200 && width <= 560 && width % 20 === 0 ? width : 320;
  });
  return { view, setView, stackSimilar, setStackSimilar, materialOnly, setMaterialOnly, textSort, setTextSort, cardWidth, setCardWidth };
}

export default function LibraryViewControls({ settings, tab, local, busy, managing, stacking }) {
  const { view, setView, stackSimilar, setStackSimilar, textSort, setTextSort, cardWidth, setCardWidth } = settings;
  return <>
    {tab === "text" && local && <Select className="wiki-text-sort" aria-label="文字排序" title="使用次数 = 引用次数 + 复制次数（全部历史记录）" value={textSort} disabled={busy} onChange={setTextSort}
      options={[{ value: "updated", label: "最近更新" }, { value: "usage", label: "使用次数从多到少" }]} />}
    <ViewMenu disabled={busy} changed={view !== "masonry" || stacking}>
      <div className="wiki-view-menu-row library-layout-row"><span>布局</span>
        <div className="wiki-view-switch ui-segmented" role="group" aria-label="内容视图">
          <button type="button" aria-label="网格视图" title="网格视图" aria-pressed={view === "grid"} disabled={busy} onClick={() => setView("grid")}><LayoutGrid size={16} /><span>网格</span></button>
          <button type="button" aria-label="瀑布流视图" title="瀑布流视图" aria-pressed={view === "masonry"} disabled={busy} onClick={() => setView("masonry")}><PanelsTopLeft size={16} /><span>瀑布流</span></button>
          {tab !== "trash" && <button type="button" aria-label="阅读视图" title="阅读视图，宽屏可并排预览" aria-pressed={view === "reader"}
            disabled={busy || managing} onClick={() => setView("reader")}><Columns2 size={16} /><span>阅读</span></button>}
        </div>
      </div>
      {view === "reader" && (tab === "trash" || managing) && <small className="wiki-muted">回收站与批量管理使用网格布局。</small>}
      {view === "masonry" && <label className="wiki-size-control wiki-view-menu-row">
        <span>图片大小</span><input aria-label="瀑布流图片大小" type="range" min="200" max="560" step="20" value={cardWidth} disabled={busy} onChange={(event) => setCardWidth(Number(event.target.value))} /><span>{cardWidth}px</span>
      </label>}
      {["all", "text", "image", "video"].includes(tab) && <button type="button" className="wiki-stack-toggle" aria-pressed={stackSimilar} disabled={busy || managing}
        onClick={() => setStackSimilar((value) => !value)}><span>堆叠相似内容</span><i aria-hidden="true" /></button>}
    </ViewMenu>
  </>;
}
