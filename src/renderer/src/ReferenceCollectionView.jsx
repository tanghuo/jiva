import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { referenceGroups, referenceSelectionKey } from '../../shared/domain/referenceCollections.js';
import { readReferencePreferences, saveReferencePreferences } from './referenceCollectionPreferences.js';
import ReferenceGroupCard from './ReferenceGroupCard.jsx';
import './referenceCollections.css';

const AlbumViewer = lazy(() => import('./AlbumViewer.jsx'));

export default function ReferenceCollectionView({ album, items, reference, readOnly, onBack, onDetail, onAddReference, onContentContextMenu, onGrid, onDefault }) {
  const [preferences, setPreferences] = useState(() => readReferencePreferences(album.spaceId, album.id));
  const [viewer, setViewer] = useState(null);
  const scroller = useRef(null), restore = useRef(preferences.scroll);
  const images = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  const records = useMemo(() => reference.records.filter(record => images.has(record.imageId)), [reference.records, images]);
  const fields = reference.fields || [];
  const facetOptions = useMemo(() => Object.fromEntries(fields.map(field => [field.key, [...new Set(records.map(record => record.facets[field.key]))].sort()])), [fields, records]);
  const facets = Object.fromEntries(fields.map(field => {
    const value = preferences.facets[field.key];
    return [field.key, typeof value === 'string' && (field.type === 'text' || facetOptions[field.key].includes(value)) ? value : ''];
  }));
  const groups = referenceGroups(records, { ...preferences, facets, fields });
  const selections = Object.fromEntries(groups.map(group => [group.key, referenceSelectionKey(group.selected)]));
  function update(patch) {
    const next = { ...preferences, facets, selections, ...patch };
    setPreferences(next);
    saveReferencePreferences(album.spaceId, album.id, next);
  }
  useEffect(() => {
    // Drop deleted members and stale selections after a library mutation.
    const valid = new Set(records.map(referenceSelectionKey));
    const next = Object.fromEntries(Object.entries(preferences.selections).filter(([, value]) => valid.has(value)));
    saveReferencePreferences(album.spaceId, album.id, { facets, selections: next });
  }, [records, album.spaceId, album.id]);
  useLayoutEffect(() => {
    if (restore.current === null || !scroller.current) return;
    scroller.current.scrollTop = restore.current;
    restore.current = null;
  }, []);
  const shownImages = groups.map(group => ({ ...images.get(group.selected.imageId), referenceKey: group.key }));
  const selectedRecord = viewer === null ? null : groups[viewer]?.selected;
  const selectedImage = viewer === null ? null : shownImages[viewer];
  function detail(image) { setViewer(null); onDetail?.(image.id); }
  return <section className="wiki-album-page reference-collection" data-c-surface="album">
    <header className="page-header wiki-album-header"><div className="page-header-row"><div className="page-header-text">
      <button type="button" data-gesture-back className="text-button wiki-album-back" onClick={onBack} aria-label="返回库"><ArrowLeft size={16} /></button><h1>{album.album.title}</h1>
    </div><div className="page-header-actions">
      <button type="button" aria-pressed="true">参考图集</button><button type="button" onClick={onGrid}>普通网格</button>
      {!readOnly && album.album.displayType !== 'reference' && <button type="button" onClick={() => onDefault('reference')}>设为默认视图</button>}
    </div></div></header>
    <div className="reference-filters">
      <label>搜索名称<input type="search" maxLength={200} value={preferences.q} onChange={event => { update({ q: event.target.value, scroll: 0 }); scroller.current.scrollTop = 0; }} /></label>
      {fields.map(field => <label key={field.key}>{field.label}{field.type === 'enum'
        ? <select aria-label={field.label} value={facets[field.key]} onChange={event => { update({ facets: { ...facets, [field.key]: event.target.value }, scroll: 0 }); scroller.current.scrollTop = 0; }}>
          <option value="">全部</option>{facetOptions[field.key].map(value => <option key={value}>{value}</option>)}
        </select>
        : <input value={facets[field.key]} onChange={event => update({ facets: { ...facets, [field.key]: event.target.value }, scroll: 0 })} />}</label>)}
      <span role="status">{groups.length} 组 · {new Set(groups.flatMap(group => group.members.map(member => member.imageId))).size} 张</span>
      <button type="button" onClick={() => { update({ q: '', facets: {}, scroll: 0 }); scroller.current.scrollTop = 0; }}>清除筛选</button>
    </div>
    <div className="reference-group-scroller" ref={scroller} onScroll={event => saveReferencePreferences(album.spaceId, album.id, { scroll: event.currentTarget.scrollTop })}>
      <div className="reference-group-grid">{groups.map((group, index) => <ReferenceGroupCard key={group.key} group={group}
        image={images.get(group.selected.imageId)} onContentContextMenu={onContentContextMenu} readOnly={readOnly} onAddReference={onAddReference}
        onSelect={value => update({ selections: { ...preferences.selections, ...selections, [group.key]: value }, scroll: scroller.current.scrollTop })}
        onView={() => setViewer(index)} onDetail={() => detail(images.get(group.selected.imageId))} />)}</div>
      {!groups.length && <p className="wiki-muted">没有匹配的参考组，试试清除筛选。</p>}
    </div>
    {selectedImage && <Suspense fallback={null}><AlbumViewer items={shownImages} index={viewer} onIndexChange={setViewer} album={album}
      readOnly={readOnly} onAddReference={onAddReference} onContentContextMenu={onContentContextMenu} onDetail={() => detail(selectedImage)} onClose={() => setViewer(null)}
      referenceRecord={selectedRecord} /></Suspense>}
  </section>;
}
