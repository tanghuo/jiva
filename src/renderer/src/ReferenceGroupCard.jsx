import { apiUrl } from './api.js';
import { referenceSelectionKey } from '../../shared/domain/referenceCollections.js';

export default function ReferenceGroupCard({ group, image, readOnly, onSelect, onView, onDetail, onAddReference, onContentContextMenu }) {
  const record = group.selected;
  return <article className="reference-group-card" aria-label={group.label} data-image-id={image.id}>
    <button type="button" className="reference-group-preview" onContextMenu={event => onContentContextMenu?.(event, image)} aria-label={`查看原图：${group.label} · ${record.viewLabel}`} onClick={onView}>
      <img src={apiUrl(`/api/elements/${image.id}/thumbnail?width=400`)} alt={`${group.label} · ${record.viewLabel}`} loading="lazy" decoding="async" />
    </button>
    <div className="reference-group-body"><h2>{group.label}</h2>
      <p className="wiki-muted">{Object.values(record.facets).join(' · ')}</p>
      {group.members.length > 1 && <div className="reference-group-views" role="group" aria-label={`${group.label}的视角`}>
        {group.members.map(member => <button type="button" key={referenceSelectionKey(member)} aria-pressed={member === record}
          onClick={() => onSelect(referenceSelectionKey(member))}>{member.viewLabel}</button>)}
      </div>}
      <div className="reference-group-actions">
        <button type="button" onClick={onDetail}>查看内容详情</button>
        {!readOnly && onAddReference && <button type="button" onClick={() => onAddReference(image)}>加入参考</button>}
        <a href={apiUrl(`/api/elements/${image.id}/download`)} download>下载原图</a>
      </div>
    </div>
  </article>;
}
