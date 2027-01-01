import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bookmark, BookmarkPlus, Pencil, Trash2 } from "lucide-react";
import { elementKindLabels, maxElementBody } from "../../../../shared/domain/elements.js";
import { filterKinds, libraryFilter, maxFilterName } from "../../../../shared/domain/libraryFilters.js";
import { Button, ConfirmDialog, DialogFrame, IconButton } from "../../ui/index.js";
import TagInput, { readTagInput } from "../../TagInput.jsx";
import { submitOnSaveShortcut } from "../../shortcuts.js";
import { deskRequest } from "./deskApi.js";
import "./filters.css";

const labels = { ...elementKindLabels, all: "全部内容" };
export function describeFilter(criteria) {
  const { kind, q, tags, tagMatch, untagged, materialOnly } = criteria;
  return [labels[kind], q && "“" + q + "”", untagged && "未加标签", materialOnly && "仅看资料",
    tags.map(name => "#" + name).join(tagMatch === "all" ? " 且 " : " 或 ")].filter(Boolean).join(" · ");
}

function matches(a, b) {
  return a.kind === b.kind && a.q === b.q && a.tagMatch === b.tagMatch && a.untagged === b.untagged &&
    a.materialOnly === b.materialOnly && a.tags.length === b.tags.length && a.tags.every(tag => b.tags.includes(tag));
}

export function FilterList({ filters, onUse, onEdit, current, disabled }) {
  return <ul className="desk-filter-list">
    {filters.map(filter => {
      const description = describeFilter(filter.criteria);
      return <li key={filter.id}>
        <button type="button" className="text-button" title={description} aria-label={`应用筛选：${filter.name}`}
          disabled={disabled} aria-current={current && matches(filter.criteria, current) || undefined} onClick={() => onUse(filter.criteria)}>
          <Bookmark size={16} /><span><strong>{filter.name}</strong><small>{description}</small></span>
        </button>
        <IconButton size="sm" icon={Pencil} disabled={disabled} label={`编辑筛选：${filter.name}`} onClick={() => onEdit(filter)} />
      </li>;
    })}
  </ul>;
}

const blank = libraryFilter();
export function FilterEditor({ filter, current, spaceId, onClose, onChanged }) {
  const initial = filter?.criteria || current || blank;
  const [criteria, setCriteria] = useState(initial);
  const [tags, setTags] = useState({ tags: initial.tags, draft: "" });
  const [name, setName] = useState(filter?.name || "");
  const [busy, setBusy] = useState(false), [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef(null);
  const title = filter ? "编辑常用筛选" : "保存常用筛选";
  const savingCurrent = !filter && Boolean(current);
  useEffect(() => { input.current?.focus(); }, []);

  async function save(remove = false) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const next = remove ? {} : { name, criteria: libraryFilter({ ...criteria, tags: criteria.untagged ? [] : readTagInput(tags) }) };
      if (filter) {
        await deskRequest(spaceId, "/filters/" + filter.id, remove ? "DELETE" : "PUT", { ...next, revision: filter.revision });
      } else await deskRequest(spaceId, "/filters", "POST", next);
      onChanged(remove ? "已移除筛选，原内容仍在库中" : "已保存到常用筛选");
      onClose();
    } catch (failure) {
      setRemoving(false);
      setError(failure.message);
      if (failure.status === 409) onChanged();
    } finally { setBusy(false); }
  }
  return <DialogFrame title={title} className="desk-filter-editor" closeLabel="关闭筛选编辑" busy={busy} onClose={onClose}
    description={savingCurrent && criteria.materialOnly
      ? "只显示已标记为资料的内容。新加入的匹配资料也会出现在结果里。"
      : "保存条件后，新加入的匹配内容也会出现在结果里。"}
    onKeyDown={submitOnSaveShortcut} onSubmit={event => { event.preventDefault(); if (!removing) void save(); }}
    footer={<>
      {filter && <Button icon={Trash2} variant="danger" disabled={busy} onClick={() => setRemoving(true)}>移除</Button>}
      <Button disabled={busy} onClick={onClose}>取消</Button>
      <Button variant="primary" type="submit" busy={busy} disabled={!name.trim()} title={!name.trim() ? "先填写筛选名称" : title}>保存筛选</Button>
    </>}>
    <label>筛选名称<input ref={input} value={name} disabled={busy} maxLength={maxFilterName}
      onChange={event => setName(event.target.value)} placeholder="例如，旅行摄影参考" /></label>
    {filter && current && !matches(initial, current) && <Button size="sm" variant="ghost" icon={ArrowRight}
      disabled={busy} onClick={() => { setCriteria(current); setTags({ tags: current.tags, draft: "" }); }}>使用当前列表的筛选条件</Button>}
    <div className="desk-filter-pair">
      <label>内容类型<select disabled={busy} value={criteria.kind} onChange={event => setCriteria({ ...criteria, kind: event.target.value })}>
        {filterKinds.map(kind => <option key={kind} value={kind}>{labels[kind]}</option>)}
      </select></label>
      <label>关键词<input value={criteria.q} disabled={busy} maxLength={maxElementBody} placeholder="不限"
        onChange={event => setCriteria({ ...criteria, q: event.target.value })} /></label>
    </div>
    <div className="desk-filter-checks">
      {!savingCurrent && <label><input type="checkbox" checked={criteria.materialOnly} disabled={busy}
        onChange={event => setCriteria({ ...criteria, materialOnly: event.target.checked })} />仅看资料</label>}
      <label><input type="checkbox" checked={criteria.untagged} disabled={busy}
        onChange={event => setCriteria({ ...criteria, untagged: event.target.checked })} />未加标签</label>
    </div>
    {!criteria.untagged && <>
      <TagInput value={tags} label="包含标签" onChange={setTags} disabled={busy} />
      <label>标签匹配<select disabled={busy} value={criteria.tagMatch} onChange={event => setCriteria({ ...criteria, tagMatch: event.target.value })}>
        <option value="any">任意匹配</option><option value="all">全部匹配</option>
      </select></label>
    </>}
    {error && <p role="alert" className="wiki-error">{error}</p>}
    {removing && <ConfirmDialog title="移除这组常用筛选？" confirmLabel="移除筛选" busy={busy}
      onConfirm={() => void save(true)} onCancel={() => setRemoving(false)}>
      仅移除「{filter.name}」这个入口，内容和标签都会保留。
    </ConfirmDialog>}
  </DialogFrame>;
}

export default function LibraryFilters({ current, shortcuts, onUse, onChanged, spaceId, disabled }) {
  const [mode, setMode] = useState(null);
  const filters = shortcuts.data?.filters || [];
  const active = filters.find(item => matches(item.criteria, current));
  const close = () => setMode(null);
  return <>
    <button type="button" aria-label="常用筛选" aria-haspopup="dialog" title={active?.name || "常用筛选"}
      data-active={Boolean(active)} disabled={disabled} className="wiki-saved-filters"
      onClick={() => setMode(filters.length || shortcuts.error || shortcuts.loading ? "list" : "new")}>
      <Bookmark size={16} fill={active ? "currentColor" : "none"} /><span>{active?.name || "常用筛选"}</span>
    </button>
    {mode === "list" && <DialogFrame title="常用筛选" className="desk-filter-chooser" onClose={close} closeLabel="关闭常用筛选"
      footer={<Button variant="primary" icon={BookmarkPlus} onClick={() => setMode("new")}>保存当前筛选</Button>}>
      <small>当前条件</small><p>{describeFilter(current)}</p>
      {shortcuts.error && <p role="alert" className="wiki-error">{shortcuts.error}<Button onClick={() => onChanged()}>重新读取</Button></p>}
      {shortcuts.loading && <p role="status">正在读取…</p>}
      <FilterList filters={filters} current={current} onEdit={setMode} onUse={criteria => { close(); onUse(criteria); }} />
    </DialogFrame>}
    {mode && mode !== "list" && <FilterEditor filter={mode === "new" ? null : mode} current={current}
      spaceId={spaceId} onClose={close} onChanged={onChanged} />}
  </>;
}
