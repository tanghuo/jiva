import { useEffect, useState } from 'react';
import { Images, MessageCircle, RefreshCw } from 'lucide-react';
import { apiUrl, request } from '../../api.js';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import WorkbenchImageEngine from './WorkbenchImageEngine.jsx';
import WorkbenchImagePreview from './WorkbenchImagePreview.jsx';
import './workbenchImageTimeline.css';

const day = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long' });
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
const imageUrl = (image, kind) => apiUrl(`/api/agent/artifacts/${image.id}/${kind}?sessionId=${image.sessionId}`);

function TimelineDialog({ onClose, onChoose, engineLabel, busy }) {
  const [results, setResults] = useState([]);
  const [page, setPage] = useState({ before: null });
  const [nextBefore, setNextBefore] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);

  function load(before) {
    setLoading(true);
    setError('');
    setPage({ before });
  }
  useEffect(() => {
    const controller = new AbortController();
    const { before } = page;
    request('/api/agent/image-results' + (before ? `?before=${before}` : ''), { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        setResults(current => before ? [...current, ...value.results] : value.results);
        setNextBefore(value.nextBefore);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page]);

  const days = Map.groupBy(results, image => day.format(image.createdAt));
  return <>
    <DialogFrame title="生图成果" className="workbench-image-timeline" size="wide" onClose={onClose} closeLabel="关闭生图成果"
      headerContent={<><h2>生图成果</h2><button type="button" className="icon-only timeline-refresh" aria-label="刷新生图成果"
        title="刷新生图成果" disabled={loading} onClick={() => load(null)}><RefreshCw size={16} /></button></>}>
      {Array.from(days, ([date, images]) => <section key={date} aria-label={date}>
        <h3>{date}</h3>
        <ul>{images.map(image => <li key={image.id}>
          <button type="button" className="timeline-thumbnail" aria-label={`查看生成图片：${image.prompt || image.sessionTitle}`}
            onClick={() => setPreview(image)}>
            <img loading="lazy" decoding="async" src={imageUrl(image, 'thumbnail')} alt="" />
          </button>
          <div className="timeline-meta"><time dateTime={new Date(image.createdAt).toISOString()}>{clock.format(image.createdAt)}</time>
            <WorkbenchImageEngine engine={image.engine} label={engineLabel(image.engine)} /></div>
          <p title={image.prompt}>{image.prompt || image.sessionTitle}</p>
          <button type="button" className="text-button timeline-source" title={`查看原会话：${image.sessionTitle}`} disabled={busy}
            onClick={() => { onClose(); onChoose(image.sessionId, 'chat', image.turnId); }}>
            <MessageCircle size={14} aria-hidden="true" />查看原会话
          </button>
        </li>)}</ul>
      </section>)}
      {loading && <p role="status">正在加载生图成果…</p>}
      {!loading && !error && !results.length && <p role="status">还没有生图成果。生图对话生成的图片会显示在这里。</p>}
      {error && <div><p role="alert">{error}</p><button type="button" onClick={() => load(page.before)}>重试</button></div>}
      {!loading && !error && nextBefore && <button type="button" onClick={() => load(nextBefore)}>加载更早的成果</button>}
    </DialogFrame>
    {preview && <WorkbenchImagePreview title="生成图片" closeLabel="关闭生成图片" src={imageUrl(preview, 'content')}
      alt={preview.prompt || '生成图片原图'} dimensions={preview} onClose={() => setPreview(null)} />}
  </>;
}

export default function WorkbenchImageTimeline(props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="workbench-new-chat" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)}><Images size={17} aria-hidden="true" />生图成果</button>
    {open && <TimelineDialog {...props} onClose={() => setOpen(false)} />}
  </>;
}
