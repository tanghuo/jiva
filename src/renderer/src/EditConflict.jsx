import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { elementTags } from "../../shared/domain/elements.js";
import { conflictingFields } from "../../shared/domain/elementEdits.js";
import { Button, DialogFrame } from "./ui/index.js";
import "./editConflict.css";

// Show the first changed passage even if the edit is at the end of a long
// document. A single range avoids building a DOM node for every changed word.
function ChangedText({ value, other }) {
  const changed = useRef(null);
  const a = Array.from(value), b = Array.from(other);
  const length = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < length && a[start] === b[start]) start++;
  while (end < length - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const stop = a.length - end;
  // DialogFrame calls showModal in its layout effect. Measure only once the
  // panels have real dimensions. Hidden dialogs report zero offsets.
  useEffect(() => {
    const mark = changed.current;
    const panel = mark.parentElement;
    panel.scrollTop = mark.offsetTop - panel.clientHeight / 3;
  }, []);
  return <pre tabIndex={0}>
    {a.slice(0, start).join("")}<mark ref={changed}>{a.slice(start, stop).join("") || "▏"}</mark>{a.slice(stop).join("")}
  </pre>;
}

function Version({ label, value, other, selected, choose }) {
  return <div className="edit-version" data-selected={selected || undefined}>
    <Button size="sm" aria-pressed={selected} icon={selected ? Check : undefined} onClick={choose}>{label}</Button>
    {typeof value === "string" ? <ChangedText value={value} other={other} />
      : <p>{value.map(tag => <span key={tag} className="wiki-tag">{tag}</span>)}{!value.length && "无标签"}</p>}
  </div>;
}

export default function EditConflict({ conflict: { patch, latest }, onCancel, onApply }) {
  const [choice, setChoice] = useState({});
  const fields = conflictingFields(patch, latest);
  const remaining = fields.filter(field => !choice[field]).map(field => field === "body" ? "正文" : "标签");
  const complete = !remaining.length;
  let merged = null;
  if (fields.includes("tags")) {
    try { merged = elementTags([...latest.tags, ...patch.tags], { existing: latest.tags }); }
    catch { /* Either original list can still be chosen. */ }
  }
  function apply() {
    if (!complete) return;
    const body = choice.body === "latest" ? latest.body : patch.body ?? latest.body;
    const tags = choice.tags === "combine" ? merged : choice.tags === "latest" ? latest.tags : patch.tags ?? latest.tags;
    onApply({ latest, body, tags });
  }
  return <DialogFrame title="内容已在另一处修改" closeLabel="关闭版本对照" className="edit-conflict"
    size="wide" description="选择要保留的版本，回到编辑器后再保存。没有冲突的修改会一并保留。"
    onClose={onCancel} status={complete ? undefined : `请选择${remaining.join("和")}`} footer={<>
      <Button onClick={onCancel}>暂不处理</Button>
      <Button variant="primary" disabled={!complete} onClick={apply}>带回编辑器</Button>
    </>}>
    {!fields.length && <p>库中版本已再次更新，当前修改可以保留。</p>}
    {fields.map(field => {
      const name = field === "body" ? "正文" : "标签";
      const choose = option => setChoice({ ...choice, [field]: option });
      return <section key={field} aria-label={name + "版本"}>
        <div className="edit-versions">
          <Version label={"保留我的" + name} value={patch[field]} other={latest[field]}
            selected={choice[field] === "mine"} choose={() => choose("mine")} />
          <Version label={"使用库中" + name} value={latest[field]} other={patch[field]}
            selected={choice[field] === "latest"} choose={() => choose("latest")} />
        </div>
        {field === "tags" && (merged ? <Button aria-pressed={choice.tags === "combine"} size="sm"
          icon={choice.tags === "combine" ? Check : undefined} onClick={() => choose("combine")}>合并标签（{merged.length}）</Button>
          : <p className="wiki-muted">合并后会超过标签上限，请先选择一组。</p>)}
        <details><summary>查看编辑前的{name}</summary>
          <pre tabIndex={0}>{field === "tags" ? patch.base.tags.join(" · ") || "无标签" : patch.base.body}</pre>
        </details>
      </section>;
    })}
  </DialogFrame>;
}
