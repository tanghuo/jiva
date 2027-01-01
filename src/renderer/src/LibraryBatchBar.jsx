import { useRef, useState } from "react";
import { BookOpen, BookMinus, Download, FolderInput, RotateCcw, Tags, Trash2, X } from "lucide-react";
import { exportableNote } from "../../shared/domain/noteExport.js";
import { maxElementBatch } from "../../shared/domain/elements.js";
import { Button, DialogFrame } from "./ui/index.js";
import TagInput, { readTagInput } from "./TagInput.jsx";
import { request } from "./api.js";

function BatchTagDialog({ ids, onClose, onSaved, onBusyChange }) {
  const [input, setInput] = useState({ tags: [], draft: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const empty = !input.tags.length && !input.draft.trim();
  async function submit(event) {
    event.preventDefault();
    if (locked.current || empty) return;
    locked.current = true;
    setError("");
    setBusy(true);
    onBusyChange(true);
    try {
      const tags = readTagInput(input);
      const result = await request("/api/elements/tags", { method: "POST", body: JSON.stringify({ ids, tags }) });
      onSaved(result.changed.length);
    } catch (failure) {
      setError(failure.message);
    } finally {
      locked.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  return <DialogFrame title="批量加标签" description={`给选中的 ${ids.length} 项添加相同标签。保留原有标签，自动跳过重复项。`}
    busy={busy} onSubmit={submit} onClose={onClose} closeLabel="关闭批量加标签"
    footer={<>
      <Button disabled={busy} onClick={onClose}>取消</Button>
      <Button variant="primary" type="submit" busy={busy} busyLabel="正在添加…" disabled={empty}
        title={empty ? "请先填写标签" : undefined}>添加到 {ids.length} 项</Button>
    </>}>
    <TagInput autoFocus label="要添加的标签" value={input} disabled={busy} onChange={next => { setInput(next); setError(""); }} />
    {error && <p className="wiki-error" role="alert">{error}</p>}
  </DialogFrame>;
}

export default function LibraryBatchBar({ selected, elements, busy, loading, trash, stackSimilar, local, canMove,
  onSelect, onExit, onExport, onBusyChange, onTagged, onMaterial, onMove, onRestore, onRemove }) {
  const [tagIds, setTagIds] = useState(null);
  const count = selected.size;
  const noteIds = local && !trash && count
    ? elements?.filter(item => selected.has(item.id) && exportableNote(item)).map(item => item.id) || [] : [];
  const locked = busy || loading || !count;
  const exceedsLimit = count > maxElementBatch;
  const limitHint = exceedsLimit ? `一次最多选择 ${maxElementBatch} 项` : undefined;
  return <section className="wiki-batch-toolbar" aria-label="批量管理">
    <div className="wiki-batch-selection">
      <strong role="status">已选 {count} 项</strong>
      <button className="text-button" disabled={busy || loading || !elements?.length}
        aria-label="全选已加载内容" onClick={() => onSelect(new Set(elements.map(item => item.id)))}>全选已加载</button>
      <button className="text-button" disabled={busy || !count} onClick={() => onSelect(new Set())}>清空选择</button>
      <button className="text-button" disabled={busy} aria-label="退出管理" title="退出管理" onClick={onExit}><X size={16} /><span>退出管理</span></button>
    </div>
    <div className="wiki-batch-actions">
      {trash ? <Button icon={RotateCcw} disabled={locked} onClick={() => onRestore([...selected])}>恢复选中项</Button> : <>
        <Button icon={Tags} disabled={locked || exceedsLimit} title={limitHint} onClick={() => setTagIds([...selected])}>批量加标签</Button>
        {local && <>
          {noteIds.length > 0 && <Button icon={Download} disabled={locked}
            onClick={() => onExport({ ids: noteIds, skipped: count - noteIds.length })}>导出笔记</Button>}
          <Button icon={BookOpen} disabled={locked} onClick={() => onMaterial([...selected], true)}>标记为资料</Button>
          <Button icon={BookMinus} disabled={locked} onClick={() => onMaterial([...selected], false)}>取消资料标记</Button>
        </>}
        {canMove && <Button icon={FolderInput} disabled={locked || count > 500} title={count > 500 ? "一次最多移动 500 项" : undefined} onClick={onMove}>移动到…</Button>}
      </>}
      <Button variant="danger" icon={Trash2} disabled={locked || (trash && exceedsLimit)} title={trash ? limitHint : undefined}
        onClick={onRemove}>{busy && !tagIds ? "正在处理…" : trash ? "永久删除选中项" : "移入回收站"}</Button>
    </div>
    {exceedsLimit ? <small>{trash ? "永久删除" : "批量加标签"}一次最多 {maxElementBatch} 项，请减少选择。</small>
      : stackSimilar && <small>已展开堆叠，逐项选择内容</small>}
    {tagIds && <BatchTagDialog ids={tagIds} onClose={() => setTagIds(null)} onBusyChange={onBusyChange}
      onSaved={count => { setTagIds(null); onTagged(count); }} />}
  </section>;
}
