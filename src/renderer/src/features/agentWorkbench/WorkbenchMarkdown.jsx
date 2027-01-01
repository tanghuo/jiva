import { use, useEffect, useId, useRef, useState } from 'react';
import { Check, CircleAlert, Copy } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';

import { markNoteOffsets } from '../../noteSelection.js';
import { Button } from '../../ui/Button.jsx';
import './workbenchMarkdown.css';

// The cached imports are shared by previews and every turn in a transcript.
let mathModule, highlightModule;
const remarkPlugins = [remarkGfm, remarkMath];
const schema = {
  ...defaultSchema,
  // Every anchor is scoped below, after sanitization and before React creates DOM nodes.
  clobberPrefix: '',
  attributes: {
    ...defaultSchema.attributes,
    code: [['className', /^language-./, 'math-inline', 'math-display']],
  },
};

function scopeAnchors({ prefix }) {
  return tree => {
    function walk(node) {
      const props = node.properties;
      if (props) {
        for (const key of ['id', 'name']) if (props[key]) props[key] = prefix + props[key];
        if (typeof props.href === 'string' && props.href.startsWith('#')) props.href = '#' + prefix + props.href.slice(1);
        for (const key of ['ariaDescribedBy', 'ariaLabelledBy']) {
          if (Array.isArray(props[key])) props[key] = props[key].map(id => prefix + id);
        }
      }
      node.children?.forEach(walk);
    }
    walk(tree);
  };
}

const components = {
  a: ({ children, href, node: _node, ...props }) => <a {...props} href={href} {...(href?.startsWith('#') ? { onClick: event => {
    // The app uses hash routing; footnotes must scroll without changing the route.
    event.preventDefault();
    const target = document.getElementById(href.slice(1));
    if (target) {
      target.scrollIntoView({ block: 'nearest' });
      if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  } } : href ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>,
  table: ({ children, node: _node, ...props }) => <div className="workbench-markdown-table" role="region" aria-label="表格（可横向滚动）" tabIndex={0}><table {...props}>{children}</table></div>,
};

function CopyableBlock({ node, children, ...props }) {
  const pre = useRef(null);
  const [feedback, setFeedback] = useState('');
  const code = node.children[0];
  const language = code?.properties?.className?.find(name => name.startsWith('language-'))?.slice(9);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 2000);
    return () => clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    const text = pre.current.textContent;
    try {
      // Markdown adds one final newline to code blocks. Preserve intentional whitespace.
      await navigator.clipboard.writeText(code?.tagName === 'code' ? text.replace(/\n$/, '') : text);
      setFeedback('已复制');
    } catch {
      setFeedback('复制失败');
    }
  }

  return <div className="workbench-code-block">
    <div className="workbench-code-toolbar">
      {language && <span>{language}</span>}
      <Button variant="ghost" size="sm" icon={feedback === '已复制' ? Check : feedback ? CircleAlert : Copy} onClick={copy}>
        <span aria-live="polite">{feedback || '复制'}</span>
      </Button>
    </div>
    <pre {...props} ref={pre}>{children}</pre>
  </div>;
}

const conversationComponents = { ...components, pre: CopyableBlock };

// Opening a local note (including pasted Markdown) must not contact an image host.
const noteComponents = {
  ...components,
  img: ({ alt, src }) => <span className="wiki-note-image" title={src}>〔图片 · {alt || "外部链接"}〕</span>,
  source: () => null,
};

export default function WorkbenchMarkdown({ children, localNote = false }) {
  const prefix = `workbench-md-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}-`;
  const codeBlock = /`{3}|~{3}|<code\b/i.test(children);
  const math = children?.includes('$') || (codeBlock && /math/i.test(children));
  if (math) mathModule ??= import('./markdownMath.js');
  if (codeBlock) highlightModule ??= import('rehype-highlight');
  const rehypePlugins = [
    rehypeRaw,
    [rehypeSanitize, schema],
    [scopeAnchors, { prefix }],
  ];
  if (localNote) rehypePlugins.push([markNoteOffsets, { body: children }]);
  if (math) rehypePlugins.push([use(mathModule).rehypeKatex, { trust: false, throwOnError: false, maxExpand: 1000 }]);
  if (codeBlock) rehypePlugins.push([use(highlightModule).default, { detect: false, ignoreMissing: true }]);
  return <div className="workbench-markdown"><ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={localNote ? noteComponents : conversationComponents} remarkRehypeOptions={{ footnoteLabel: '脚注', footnoteBackLabel: '返回正文' }}>{children}</ReactMarkdown></div>;
}
