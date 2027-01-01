import { Component, lazy, memo, Suspense } from "react";

const RenderMarkdown = lazy(() => import("./features/agentWorkbench/WorkbenchMarkdown.jsx"));

// Keep a malformed note or a missing formatting chunk local to this block.
class MarkdownBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error("Markdown 排版失败", error); }
  render() {
    if (this.state.failed) return <div className="markdown-source">
      <small role="status">排版暂不可用，显示原文。</small>
      <pre>{this.props.source}</pre>
    </div>;
    return this.props.children;
  }
}

// Long transcripts often re-render when only the input or a single turn changed.
export default memo(function Markdown({ children, localNote = false }) {
  return <MarkdownBoundary source={children}>
    <Suspense fallback={<div className="markdown-source" aria-busy="true"><pre>{children}</pre></div>}>
      <RenderMarkdown localNote={localNote}>{children}</RenderMarkdown>
    </Suspense>
  </MarkdownBoundary>;
});
