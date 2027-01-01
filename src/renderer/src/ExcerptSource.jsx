import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, TextQuote } from "lucide-react";
import { request } from "./api.js";

export default function ExcerptSource({ element, disabled, onLocate }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(null);
  const { id, excerptSource } = element;
  const heading = excerptSource.label.trim().split(/\r?\n/, 1)[0].replace(/^#{1,6}\s+/, "") || "原文";
  useEffect(() => () => pending.current?.abort(), [id]);
  async function locate() {
    if (busy || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError("");
    try {
      const result = await request(`/api/elements/${id}/excerpt`, { signal: controller.signal });
      if (!controller.signal.aborted) onLocate(result.element, result.excerpt);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <>
    <button className="text-button excerpt-locate" type="button" disabled={disabled || busy} aria-label="定位摘录原文"
      title={`查看原文 · ${heading}`} onClick={locate}>
      <TextQuote size={15} />摘录自<span>{heading}</span><ArrowUpRight size={14} />
    </button>
    {error && <p className="wiki-error" role="alert">{error}</p>}
  </>;
}
