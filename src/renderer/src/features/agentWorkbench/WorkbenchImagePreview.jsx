import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Plus, X } from 'lucide-react';
import Lightbox from 'yet-another-react-lightbox';
import Inline from 'yet-another-react-lightbox/plugins/inline';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/styles.css';
import Dialog from '../../Dialog.jsx';

const isPreviewBackground = target => !target.closest('img, button, [role="status"], [role="alert"]');

function ZoomControls({ controller }) {
  const { zoom, minZoom, maxZoom, disabled, zoomIn, zoomOut, changeZoom } = controller;
  return <div className="workbench-image-zoom" role="group" aria-label="图片缩放">
    <button type="button" aria-label="缩小" title="缩小" disabled={disabled || zoom <= minZoom} onClick={zoomOut}><Minus size={16} /></button>
    <button type="button" className="workbench-image-zoom-value" aria-label="适应窗口" title="适应窗口" disabled={disabled || zoom <= minZoom} onClick={() => changeZoom(minZoom)}>{zoom > minZoom ? `${Math.round(zoom * 100)}%` : '适应'}</button>
    <button type="button" aria-label="放大" title="放大" disabled={disabled || zoom >= maxZoom} onClick={zoomIn}><Plus size={16} /></button>
  </div>;
}

export default function WorkbenchImagePreview({ title, closeLabel, src, alt, dimensions, onClose, onContextMenu }) {
  const [toolbar, setToolbar] = useState(null);
  const backgroundPress = useRef(null);
  const { width, height } = dimensions || {};
  const sized = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
  const slide = { src, alt, ...(sized && { width, height }) };
  return <Dialog open label={title} onClose={onClose} className="workbench-reference-dialog">
    <div className="workbench-reference-viewer"
      onPointerDownCapture={event => {
        backgroundPress.current = event.isPrimary && event.button === 0 && isPreviewBackground(event.target)
          ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
      }}
      onPointerMoveCapture={event => {
        const press = backgroundPress.current;
        if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) backgroundPress.current = null;
      }}
      onPointerCancelCapture={() => { backgroundPress.current = null; }}
      onClickCapture={event => {
        const press = backgroundPress.current;
        backgroundPress.current = null;
        if (press && event.detail && isPreviewBackground(event.target)) onClose();
      }}>
      <div className="workbench-reference-stage" onContextMenu={event => { if (event.target.closest('img')) onContextMenu?.(event); }}>
        <Lightbox key={src} plugins={[Inline, Zoom]} slides={[slide]}
          inline={{ style: { position: 'absolute', inset: 0 } }} controller={{ aria: false, closeOnEscape: false, touchAction: 'none' }}
          carousel={{ finite: true, preload: 0, padding: 0, imageFit: 'contain' }}
          zoom={{ scrollToZoom: true, maxZoomPixelRatio: 4, wheelZoomDistanceFactor: 400 }}
          toolbar={{ buttons: [] }} styles={{ container: { backgroundColor: 'transparent' } }}
          render={{
            buttonPrev: () => null,
            buttonNext: () => null,
            buttonZoom: controller => toolbar && createPortal(<ZoomControls controller={controller} />, toolbar),
            iconLoading: () => <span className="workbench-reference-status" role="status">正在加载图片…</span>,
            iconError: () => <span className="workbench-reference-status" role="alert">图片加载失败</span>,
          }} />
      </div>
      <div ref={setToolbar} className="workbench-reference-tools" />
      <button type="button" className="workbench-reference-close" aria-label={closeLabel} title={`${closeLabel}（Esc）`} onClick={onClose} autoFocus><X size={20} /></button>
    </div>
  </Dialog>;
}
