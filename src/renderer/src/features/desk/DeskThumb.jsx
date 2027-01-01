import { useState } from "react";
import { FileText, ImageIcon, Images, Video } from "lucide-react";
import { apiUrl } from "../../api.js";

const icons = { text: FileText, image: ImageIcon, video: Video, album: Images };

export default function DeskThumb({ item, spaceId, pinned = false }) {
  const [failed, setFailed] = useState(false);
  const Icon = icons[item.kind];
  const picture = item.kind === "image" ? item.id : item.album?.cover?.imageId;
  return <span className="desk-item-thumb">
    {picture && !failed ? <img alt="" loading="lazy" decoding="async" onError={() => setFailed(true)}
      src={apiUrl(`/api/elements/${picture}/thumbnail?width=400&spaceId=${spaceId}`)} /> : <Icon size={pinned ? 29 : 21} strokeWidth={1.5} />}
  </span>;
}
