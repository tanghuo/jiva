import { literalMatches } from "./libraryText.js";

// Card previews are short. Never build an unbounded tree for a repeated character.
export default function MarkedText({ text, query, active, matchRef }) {
  const matches = active === undefined ? literalMatches(text, query, 16) : [active];
  if (!matches.length) return text;
  let cursor = 0;
  const output = [];
  for (const start of matches) {
    output.push(text.slice(cursor, start));
    cursor = start + query.length;
    output.push(<mark className="wiki-match" key={start} ref={matchRef}>{text.slice(start, cursor)}</mark>);
  }
  output.push(text.slice(cursor));
  return output;
}
