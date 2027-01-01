import { Children, useLayoutEffect, useRef, useState } from "react";
import WikiGrid from "./WikiGrid.jsx";

// Keep small layout blocks, not every decoded image/video, alive during long browsing.
function GridWindow({ children, masonry, cardWidth, index, blockSizes, scrollMargin = "0px" }) {
  const root = useRef(null);
  const [visible, setVisible] = useState(index === 0);
  const contentKey = children.map((child) => {
    const element = child.props.element;
    return `${child.key}:${element.updatedAt || ""}:${element.image?.width || ""}:${element.image?.height || ""}`;
  }).join("|");
  useLayoutEffect(() => {
    const node = root.current;
    function sizePlaceholder() {
      const width = node.getBoundingClientRect().width;
      if (!width) return;
      const measured = blockSizes.get(index);
      if (measured?.width === width && measured.cardWidth === cardWidth && measured.masonry === masonry && measured.count === children.length) {
        node.style.setProperty("--wiki-block-height", `${measured.height}px`);
        return;
      }
      const columns = Math.max(1, Math.floor((width + 14) / ((masonry ? cardWidth : 220) + 14)));
      const cell = (width - (columns - 1) * 14) / columns;
      const total = children.reduce((sum, child) => {
        const element = child.props.element;
        const ratio = element.image?.width / element.image?.height;
        return sum + (masonry && ratio ? cell / ratio : element.kind === "text" ? 240 : cell * .75) + 16;
      }, 0);
      node.style.setProperty("--wiki-block-height", `${Math.max(140, total / columns)}px`);
    }
    if (!visible) sizePlaceholder();
    const observer = new ResizeObserver(() => {
      if (visible) {
        const rect = node.getBoundingClientRect();
        if (rect.height > 0 && rect.width > 0) {
          blockSizes.set(index, { width: rect.width, height: rect.height, cardWidth, masonry, count: children.length });
          node.style.setProperty("--wiki-block-height", `${rect.height}px`);
        }
      } else sizePlaceholder();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible, cardWidth, masonry, contentKey, index, blockSizes]);
  useLayoutEffect(() => {
    const node = root.current;
    const observer = new IntersectionObserver(([entry]) => {
      // Preserve the focused block, including keyboard navigation and open card menus.
      if (node.getClientRects().length) setVisible(entry.isIntersecting || node.contains(document.activeElement));
    }, { rootMargin: "4000px", scrollMargin });
    observer.observe(node);
    return () => observer.disconnect();
  }, [scrollMargin]);
  return <div ref={root} className="wiki-grid-window" style={visible ? undefined : { height: "var(--wiki-block-height, 1px)" }}>
    {visible && <WikiGrid masonry={masonry} cardWidth={cardWidth}>{children}</WikiGrid>}
  </div>;
}

export default function WindowedWikiGrid({ children, ...props }) {
  const cards = Children.toArray(children), blocks = [];
  for (let index = 0; index < cards.length; index += 36) {
    const group = cards.slice(index, index + 36);
    blocks.push(<GridWindow key={index} {...props} index={index}>{group}</GridWindow>);
  }
  return blocks;
}
