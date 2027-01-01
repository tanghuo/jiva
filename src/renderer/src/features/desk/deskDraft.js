import { maxElementBody } from "../../../../shared/domain/elements.js";

export function combinedDraft({ body, other }) {
  if (!body.trim() || !other?.body.trim() || body === other.body) return "";
  const combined = other.body + "\n\n" + body;
  return combined.length <= maxElementBody ? combined : "";
}

// A space can be left before a debounce or network write completes. Keep its pending
// text and revision together in the app shell, with exactly one writer per space.
export function createDeskDraft(send, onSaved) {
  let state = { body: "", ready: false, saving: false, dirty: false, error: "", other: null, savedId: null };
  let confirmed = null, writing = null, reading = null, timer, committing = false;
  const subscribers = new Set();
  function update(patch) {
    state = { ...state, ...patch };
    for (const notify of subscribers) notify();
  }

  async function failure(error) {
    update({ error: error.message || "暂时没有连接到书桌" });
    if (error.status !== 409) return;
    try {
      const other = await send("/draft");
      update({ other });
    } catch { /* Keep the local version and offer retry. */ }
  }
  function load() {
    if (reading || writing || committing || state.dirty || state.other || (confirmed && state.error)) return reading;
    reading = send("/draft").then(draft => {
      // Never let a late foreground refresh replace edits made while reading.
      if (writing || committing || state.dirty || draft.revision < (confirmed?.revision || 0)) return;
      const savedId = draft.revision === confirmed?.revision ? state.savedId : null;
      confirmed = draft;
      update({ body: draft.body, ready: true, error: "", savedId });
    }, error => {
      if (!confirmed) update({ error: error.message });
    }).finally(() => { reading = null; });
    return reading;
  }

  async function drain() {
    try {
      // A previous response might have been lost even if the user has since
      // undone the edit. Confirm the first dirty snapshot with the server.
      do {
        confirmed = await send("/draft", "PUT", { body: state.body, revision: confirmed.revision }, { keepalive: true });
      } while (confirmed.body !== state.body);
      update({ dirty: false, error: "" });
      return true;
    } catch (error) {
      await failure(error);
      return false;
    }
  }
  function flush() {
    clearTimeout(timer);
    if (writing) return writing;
    if (!confirmed || state.other) return Promise.resolve(false);
    if (!state.dirty) return Promise.resolve(true);
    writing = drain().finally(() => { writing = null; });
    return writing;
  }
  function edit(body) {
    if (!confirmed || committing) return;
    clearTimeout(timer);
    // Even typing back to the original value may need a compensating write.
    update({ body, savedId: null, dirty: true });
    if (!state.other && !state.error) timer = setTimeout(flush, 350);
  }
  async function save() {
    if (!confirmed || !state.body.trim() || state.other || committing) return;
    committing = true;
    update({ saving: true, error: "" });
    try {
      if (!await flush()) return;
      const receipt = await send("/notes", "POST", { revision: confirmed.revision });
      confirmed = { body: "", revision: receipt.revision };
      update({ body: "", dirty: false, error: "", savedId: receipt.id });
      onSaved();
    } catch (error) { await failure(error); }
    finally { committing = false; update({ saving: false }); }
  }
  function choose(choice) {
    if (!state.other || writing || committing) return;
    const body = choice === "combine" ? combinedDraft(state) : choice === "replace" ? state.body : state.other.body;
    if (choice === "combine" && !body) return;
    confirmed = state.other;
    const dirty = body !== confirmed.body;
    update({ body, other: null, dirty, error: "", savedId: null });
    if (dirty) void flush();
  }

  return {
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener); },
    snapshot: () => state,
    edit, load, flush, save, choose,
    retry: () => !confirmed ? load() : state.dirty ? flush() : save(),
  };
}
