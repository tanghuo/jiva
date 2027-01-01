import ContextMenu from "./ui/ContextMenu.jsx";
import { copyImageToClipboard } from "./copyImage.js";
import { ArrowLeft, Copy, Download, ImagePlus, Pencil, Pin, Plus, Tag } from "lucide-react";
import { attachmentError } from "../../shared/domain/agentWorkbench/attachments.js";
import { apiUrl, request } from "./api.js";
import { recordElementUsage } from "./elementUsage.js";

export default function WikiContextMenu({ menu, pinAction, onClose, onAddReference, onStartImage, onSetMaterial, onEdit, onBack, disabled = false, onNotice, onError }) {
  async function copy() {
    onClose(); onError(""); onNotice("");
    try {
      if (menu.element.kind !== "image") await navigator.clipboard.writeText(menu.element.body);
      else {
        await copyImageToClipboard(request(`/api/elements/${menu.element.id}`).then(detail => apiUrl(detail.image.url)));
      }
      onNotice("已复制");
      recordElementUsage(menu.element.id, "copy");
    } catch (failure) { onError(`复制失败：${failure.message}`); }
  }

  const image = menu.element?.kind === "image" && menu.element.image;
  const imageProblem = image && attachmentError([{ type: image.mimeType, size: image.byteSize }]);
  const startImage = image && onStartImage && !menu.element.deletedAt;
  return <ContextMenu menu={menu} onClose={onClose} label={menu.element ? "内容菜单" : "详情页菜单"}>
    {menu.element ? <>
      {onEdit && menu.element.kind === "text" && !menu.element.record && <button type="button" role="menuitem" disabled={disabled} onClick={() => { onClose(); onEdit(menu.element); }}><Pencil size={16} />编辑文字</button>}
      {menu.element.kind === "video" ? <button type="button" role="menuitem" disabled={disabled} onClick={() => {
        const link = document.createElement("a"); link.href = apiUrl(`/api/elements/${menu.element.id}/download`); link.download = ""; link.click(); onClose();
      }}><Download size={16} />保存原视频</button> : <button type="button" role="menuitem" disabled={disabled} onClick={copy}><Copy size={16} />{image ? "复制图片" : "复制"}</button>}
      {startImage && <button type="button" role="menuitem" disabled={disabled || Boolean(imageProblem)} title={imageProblem || undefined} onClick={() => { onClose(); onStartImage(menu.element); }}><ImagePlus size={16} />用此图生图…</button>}
      {startImage && (onAddReference || onSetMaterial) && <hr />}
      {onAddReference && menu.element.kind !== "video" && <button type="button" role="menuitem" disabled={disabled} onClick={() => { onClose(); onAddReference(menu.element); }}><Plus size={16} />放进资料篮</button>}
      {pinAction && <button type="button" role="menuitem" disabled={disabled} onClick={() => {
        onClose(); void pinAction.run();
      }}><Pin size={16} />{pinAction.label}</button>}
      {onSetMaterial && !menu.element.deletedAt && !menu.element.localOnly && ["text", "image", "video"].includes(menu.element.kind) && <button type="button" role="menuitem" disabled={disabled} onClick={() => { onClose(); onSetMaterial(menu.element); }}><Tag size={16} />{menu.element.material ? "取消资料标记" : "标记为资料"}</button>}
    </> : <button type="button" role="menuitem" disabled={disabled} onClick={onBack}><ArrowLeft size={16} />返回</button>}
  </ContextMenu>;
}
