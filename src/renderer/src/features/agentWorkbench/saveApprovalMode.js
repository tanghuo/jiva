// Finishing a turn increments the session revision. A click that tightens the
// policy can race the final event, before the UI receives the new revision.
export async function saveApprovalMode({ session, turn, mode, save, reload }) {
  try {
    return await save(session.revision);
  } catch (error) {
    if (error.code !== 'STATE_CONFLICT') throw error;
    const { session: latest, turns } = await reload();
    const last = turns.at(-1);
    const tighter = mode === 'ask' || (mode === 'auto' && session.policy.approvalMode === 'allow');
    if (!tighter || !turn || last?.id !== turn.id || last.state !== 'completed' ||
        latest.id !== session.id || latest.generation !== session.generation || latest.state !== 'ready' ||
        latest.revision !== session.revision + 1 || JSON.stringify(latest.policy) !== JSON.stringify(session.policy)) {
      throw error;
    }
    return save(latest.revision);
  }
}
