import { useLayoutEffect, useRef } from "react";

export default function AlbumProgress({ count, index, onSeek }) {
  const input = useRef(null);
  const current = useRef(null);
  current.current = { count, index, onSeek };
  useLayoutEffect(() => {
    const node = input.current;
    const onWheel = (event) => {
      if (!event.deltaY || event.deltaX || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      const value = current.current;
      value.onSeek(Math.max(0, Math.min(value.count - 1, value.index + Math.sign(event.deltaY))));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, []);
  return <div className="wiki-album-global-progress">
    <input ref={input} type="range" min={0} max={Math.max(0, count - 1)} step={1} value={index}
      aria-label="图集全局进度" aria-valuetext={`第 ${index + 1} 张，共 ${count} 张`} aria-orientation="vertical"
      disabled={count <= 1} title={`${index + 1} / ${count} · 拖动定位，滚轮逐张翻阅`}
      onChange={(event) => onSeek(Number(event.target.value))} />
  </div>;
}
