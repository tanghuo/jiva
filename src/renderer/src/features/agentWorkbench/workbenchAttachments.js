import { attachmentError, attachmentKind } from '../../../../shared/domain/agentWorkbench/attachments.js';
import { apiUrl } from '../../api.js';
export { attachmentError, attachmentKind };
export { maxWorkbenchAttachments, maxImageConversationReferences } from '../../../../shared/domain/agentWorkbench/attachments.js';

export function libraryImageReference(element) {
  const original = `/api/elements/${element.id}/image?spaceId=${element.spaceId}`;
  const thumbnail = `/api/elements/${element.id}/thumbnail?width=400&spaceId=${element.spaceId}`;
  return { key: original, original, thumbnail, imageId: element.id, name: element.image.originalName };
}

export async function readReferenceImage(reference) {
  const response = await fetch(apiUrl(reference.original));
  if (!response.ok) throw new Error(reference.name ? `参考图「${reference.name}」读取失败，请重试或移除参考图。` : '参考图原图读取失败，请重试或移除参考图。');
  const bytes = await response.blob();
  const file = new File([bytes], reference.name || `参考图-${reference.imageId ?? reference.artifactId}.${bytes.type.split('/')[1]}`, { type: bytes.type });
  const problem = attachmentError([file]);
  if (problem || attachmentKind(file) !== 'image') throw new Error(problem || '参考图不是可用的图片');
  return file;
}

export function transferFiles(transfer) {
  if (!transfer) return [];
  const files = Array.from(transfer.files || []);
  return files.length ? files : Array.from(transfer.items || []).filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
}

export function attachmentEvents(addFiles) {
  function receive(event, transfer) {
    // Dialogs rendered through a portal sit outside the composer in the DOM.
    if (event.currentTarget && !event.currentTarget.contains(event.target)) return;
    const files = transferFiles(transfer);
    if (!files.length) return;
    event.preventDefault(); event.stopPropagation();
    void addFiles(files);
  }
  return {
    onPaste: event => receive(event, event.clipboardData),
    onDragOver(event) {
      if (event.currentTarget && !event.currentTarget.contains(event.target)) return;
      if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy';
    },
    onDrop: event => receive(event, event.dataTransfer),
  };
}

export const attachmentHeaders = file => ({ 'content-type': file.type || 'application/octet-stream', 'x-attachment-name': encodeURIComponent(file.name || 'attachment') });
