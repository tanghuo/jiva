import { useEffect, useRef, useState } from "react";
import { Archive, Check, ChevronRight, Download, FileText } from "lucide-react";
import { notesPerArchive } from "../../shared/domain/noteExport.js";
import { Button, DialogFrame } from "./ui/index.js";
import { request } from "./api.js";
import { saveDownload } from "./downloadNote.js";
import useWikiResource from "./useWikiResource.js";
import "./noteExport.css";

export default function NoteExportDialog({ space, selection, onClose }) {
  const path = "/api/elements/note-export?spaceId=" + space.id;
  const [revision, setRevision] = useState(0);
  const [part, setPart] = useState(0);
  const [sent, setSent] = useState(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const job = useRef(null);
  const all = !selection.ids;
  const plan = useWikiResource(all ? path : null, revision);
  const ids = selection.ids || plan.data?.ids || [];
  const count = Math.ceil(ids.length / notesPerArchive);
  const start = part * notesPerArchive;
  const current = ids.slice(start, start + notesPerArchive);
  const multiple = count > 1;
  useEffect(() => () => job.current?.abort(), []);

  function reload() {
    setError(""); setPart(0); setSent(new Set()); setRevision(n => n + 1);
  }
  async function download() {
    if (job.current || !current.length) return;
    const task = new AbortController();
    job.current = task;
    setBusy(true); setError("");
    try {
      const zip = await request(path, { method: "POST", body: JSON.stringify({ ids: current }),
        blobType: "application/zip", signal: task.signal });
      if (task.signal.aborted) return;
      const suffix = multiple ? `-${part + 1}-of-${count}` : "";
      saveDownload(zip, `Jiva-${space.id}-${new Date().toISOString().slice(0, 10)}${suffix}.zip`);
      setSent(previous => new Set([...previous, part]));
    } catch (failure) {
      if (!task.signal.aborted) setError(failure instanceof TypeError ? "下载中断，请重试。" : failure.message);
    } finally {
      job.current = null;
      setBusy(false);
    }
  }

  const title = all ? "导出空间笔记" : "导出选中笔记";
  return <DialogFrame title={title} className="note-export" closeLabel="关闭导出" busy={busy} onClose={onClose}
    description={all ? `「${space.name}」的全部普通笔记，忽略当前搜索和筛选。` : `只导出「${space.name}」中选中的普通笔记。`}
    footer={<>
      <Button onClick={() => busy ? job.current?.abort() : onClose()}>{busy ? "取消下载" : sent.size ? "完成" : "取消"}</Button>
      {all && (plan.error || error) && <Button disabled={busy} onClick={reload}>刷新清单</Button>}
      {current.length > 0 && <Button variant={sent.has(part) ? "secondary" : "primary"} icon={Download} busy={busy}
        busyLabel="正在打包…" onClick={download}>{sent.has(part) ? "重新下载" : multiple ? `下载第 ${part + 1} 包` : "下载 ZIP"}</Button>}
      {sent.has(part) && part + 1 < count && <Button disabled={busy} icon={ChevronRight} variant="primary"
        onClick={() => { setPart(part + 1); setError(""); }}>下一包</Button>}
    </>}>
    {plan.loading && <p className="wiki-muted" role="status">正在核对笔记数量…</p>}
    {plan.data && !ids.length && <p role="status">这个空间还没有可以导出的普通笔记。</p>}
    {ids.length > 0 && <>
      <div className="note-export-summary">
        <span><FileText size={17} />{ids.length} 篇笔记</span>
        <span><Archive size={17} />{count} 个 ZIP</span>
      </div>
      {selection.skipped > 0 && <p>另有 {selection.skipped} 项未纳入导出。</p>}
      <div className="note-export-files">
        <strong>每篇笔记都是独立的 Markdown 文件</strong>
        <p>解压后打开 <code>index.md</code> 浏览目录、标签和包内关联。<code>manifest.json</code> 包含元数据和正文校验值。</p>
      </div>
      {multiple && <label>分包下载
        <select value={part} disabled={busy} onChange={event => { setPart(Number(event.target.value)); setError(""); }}>
          {Array.from({ length: count }, (_, n) => <option key={n} value={n}>
            第 {n + 1} 包 · {Math.min(notesPerArchive, ids.length - n * notesPerArchive)} 篇{sent.has(n) ? " · 已请求下载" : ""}
          </option>)}
        </select>
        <small>每包最多 {notesPerArchive} 篇。请逐包下载，跨包关联不在目录中。</small>
      </label>}
      <p className="wiki-muted">按下载时的正文导出，不含草稿、回收站、图片或视频。请另行备份完整资料库。</p>
      {sent.has(part) && !error && !busy && <p className="note-export-success" role="status"><Check size={16} />已发起下载，请在下载列表或保存位置确认。</p>}
    </>}
    {(plan.error || error) && <p role="alert" className="wiki-error">{plan.error || error}</p>}
  </DialogFrame>;
}
