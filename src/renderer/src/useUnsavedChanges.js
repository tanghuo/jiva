import { useEffect } from "react";

// Native reload and window close bypass dialog-level discard confirmations.
export default function useUnsavedChanges(active) {
  useEffect(() => {
    if (!active) return;
    const warn = event => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}
