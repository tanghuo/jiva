export function architectureModel(analysis) {
  const nodes = new Map(analysis.nodes.map(n => [n.id, n]));
  const children = new Map();
  for (const node of nodes.values()) {
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  const descendantsCache = new Map();
  function descendants(id) {
    if (!descendantsCache.has(id)) descendantsCache.set(id, new Set([id, ...(children.get(id) || []).flatMap(child => [...descendants(child.id)])]));
    return descendantsCache.get(id);
  }
  function lineage(id) {
    const result = [];
    for (let node = nodes.get(id); node; node = nodes.get(node.parent)) result.unshift(node);
    return result;
  }
  function childOf(id, scope) { return lineage(id).find(n => n.parent === scope)?.id; }
  function files(id) { return [...new Set([...descendants(id)].map(key => nodes.get(key)?.file).filter(Boolean))]; }
  function links(id) {
    const within = descendants(id);
    return analysis.edges.filter(edge => within.has(edge.source) !== within.has(edge.target)).sort((a,b)=>Number(a.kind==='call')-Number(b.kind==='call'));
  }
  function graph(scope, filter = '') {
    const focus = nodes.get(scope);
    if (!focus) return { nodes: [], edges: [], total: 0 };
    if (focus.kind === 'symbol') {
      const all = analysis.edges.filter(e => e.source === scope || e.target === scope).sort((a,b)=>Number(a.kind==='call')-Number(b.kind==='call'));
      const incoming = [...new Set(all.filter(e => e.target === scope && e.source !== scope).map(e => e.source))];
      const outgoing = [...new Set(all.filter(e => e.source === scope && e.target !== scope).map(e => e.target))];
      const matches = id => !filter || `${nodes.get(id)?.name} ${nodes.get(id)?.file}`.toLowerCase().includes(filter.toLowerCase());
      const left = incoming.filter(matches).slice(0, 6), right = outgoing.filter(id => !left.includes(id) && matches(id)).slice(0, 6);
      const shown = new Set([scope, ...left, ...right]);
      return { nodes: [focus, ...left.map(id => nodes.get(id)), ...right.map(id => nodes.get(id))], edges: all.filter(e => shown.has(e.source) && shown.has(e.target)).map(e => ({ ...e, evidence: [e], count: e.call_sites.length })), total: new Set([scope, ...incoming, ...outgoing]).size, left, right };
    }
    const allNodes = children.get(scope) || [];
    const visible = allNodes.filter(n => !filter || `${n.name} ${n.file || ''} ${n.description}`.toLowerCase().includes(filter.toLowerCase())).slice(0, 24);
    const shown = new Set(visible.map(n => n.id));
    const relations = new Map();
    for (const edge of analysis.edges) {
      const source = childOf(edge.source, scope), target = childOf(edge.target, scope);
      if (!source || !target || source === target || !shown.has(source) || !shown.has(target)) continue;
      const id = `${source}->${target}:${edge.kind}`;
      if (!relations.has(id)) relations.set(id, { id, source, target, kind: edge.kind, label: edge.kind === 'http' ? 'HTTP' : edge.kind === 'binding' ? '服务装配' : '调用', evidence: [], count: 0 });
      const relation = relations.get(id);
      relation.evidence.push(edge); relation.count += edge.call_sites.length;
    }
    return { nodes: visible, edges: [...relations.values()], total: allNodes.length };
  }
  return { nodes, children, descendants, lineage, files, links, graph };
}
