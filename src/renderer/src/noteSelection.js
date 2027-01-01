// Attach source offsets only after sanitizing, and only to plain Markdown
// text runs we can verify byte for byte. No guessed matches across markup.
export function markNoteOffsets({ body }) {
  return tree => {
    function walk(node) {
      if (node.type === "element" && node.children?.length === 1 && node.children[0].type === "text") {
        const child = node.children[0];
        const start = child.position?.start.offset;
        if (Number.isSafeInteger(start) && body.startsWith(child.value, start)) {
          node.properties.dataNoteStart = start;
        }
      } else node.children?.forEach(walk);
    }
    walk(tree);
  };
}

function rawOffset(root, range, reading) {
  let container = root;
  let base = 0;
  if (reading) {
    const start = range.startContainer;
    const leaf = (start.nodeType === Node.ELEMENT_NODE ? start : start.parentElement)?.closest("[data-note-start]");
    if (!leaf || !root.contains(leaf) || !leaf.contains(range.endContainer)) return null;
    container = leaf;
    base = Number(leaf.dataset.noteStart);
  }
  const before = document.createRange();
  before.selectNodeContents(container);
  before.setEnd(range.startContainer, range.startOffset);
  return base + before.toString().length;
}

export function selectedPassage(root, element, reading) {
  const selection = document.getSelection();
  if (!root || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const raw = reading ? selection.toString() : range.toString();
  const text = raw.trim();
  if (!text) return null;
  const offset = rawOffset(root, range, reading);
  const start = offset === null ? null : offset + raw.length - raw.trimStart().length;
  return { text, start: start !== null && element.body.startsWith(text, start) ? start : null, updatedAt: element.updatedAt };
}
