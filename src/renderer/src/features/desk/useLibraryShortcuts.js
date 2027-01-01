import { useRef, useState } from "react";
import { deskPath, deskRequest } from "./deskApi.js";
import useWikiResource from "../../useWikiResource.js";

export default function useLibraryShortcuts(spaceId, revision, notice, report) {
  const [change, setChange] = useState(0);
  const lock = useRef(false);
  const shortcuts = useWikiResource(spaceId ? deskPath(spaceId, "/shortcuts") : null, revision + change, 0, 0, { retain: true });
  function refresh(message) {
    setChange(n => n + 1);
    if (message) notice(message);
  }
  function pinAction(id) {
    if (!spaceId || !id || !shortcuts.data) return null;
    const pinned = shortcuts.data.pinIds.includes(id);
    return {
      label: pinned ? "取消书桌固定" : "固定到书桌",
      async run() {
        if (lock.current) return;
        lock.current = true;
        try {
          await deskRequest(spaceId, "/pins/" + id, pinned ? "DELETE" : "PUT");
          refresh(pinned ? "已取消固定" : "已固定到书桌");
        } catch (error) { report(error.message); refresh(); }
        finally { lock.current = false; }
      },
    };
  }
  return { shortcuts, refresh, pinAction };
}
