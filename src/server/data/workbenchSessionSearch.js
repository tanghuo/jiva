// Stream each turn's visible reply text in order. Older engines omitted message
// IDs, so intervening tool activity or reasoning also marks a reply boundary.
function* replies(events) {
  let parts = [], messageId, phase;
  for (const event of events) {
    const message = event.data && JSON.parse(event.data);
    if (parts.length && (!message || message.messageId !== messageId || message.phase !== phase)) {
      yield parts.join('');
      parts = [];
    }
    if (message) {
      parts.push(message.text);
      messageId = message.messageId;
      phase = message.phase;
    }
  }
  if (parts.length) yield parts.join('');
}

function snippet(text, pattern) {
  const hit = pattern.exec(text);
  if (!hit) return null;
  const start = Math.max(0, hit.index - 14), end = hit.index + hit[0].length;
  return {
    before: (start ? '…' : '') + text.slice(start, hit.index),
    match: hit[0],
    after: text.slice(end, end + 48) + (text.length > end + 48 ? '…' : ''),
  };
}

export function searchWorkbenchSessions(db, query, before) {
  const results = [];
  if (!query) return { results, nextBefore: null };
  const pattern = new RegExp(RegExp.escape(query), 'iu');
  const sessions = db.prepare(`SELECT id, data->>'$.title' AS title FROM agent_sessions
    WHERE purpose=0 AND id < ? ORDER BY id DESC`);
  const turns = db.prepare(`SELECT id, input->>'$.text' AS prompt FROM agent_turns
    WHERE session_id=? ORDER BY id DESC`);
  const events = db.prepare(`SELECT CASE WHEN type='message.delta' THEN data END AS data FROM agent_events
    WHERE turn_id=? AND type IN ('message.delta','reasoning.delta','reasoning.updated','tool.updated','command.output','plan.updated')
    ORDER BY seq`);

  function findMatch(sessionId) {
    for (const turn of turns.iterate(sessionId)) {
      const prompt = snippet(turn.prompt || '', pattern);
      if (prompt) return { turnId: turn.id, role: 'user', snippet: prompt };
      for (const reply of replies(events.iterate(turn.id))) {
        const answer = snippet(reply, pattern);
        if (answer) return { turnId: turn.id, role: 'assistant', snippet: answer };
      }
    }
    return null;
  }

  for (const session of sessions.iterate(before)) {
    const match = findMatch(session.id);
    if (!match) continue;
    if (results.length === 30) return { results, nextBefore: results.at(-1).id };
    results.push({ id: session.id, title: session.title || '新会话', ...match });
  }
  return { results, nextBefore: null };
}
