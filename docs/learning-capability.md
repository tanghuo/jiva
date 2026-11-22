# Learning on a text element

Learning belongs to the original text element. Its ID, body, tags and relations
stay intact. Granting the capability checks intent and clarifies material
ambiguity, then creates a content outline. No sidebar entry, general chat or
project is created.

## Execution and ownership

`learningCapabilities.js` owns validation, request identity, per-element exclusion,
clarification and saved learning state. `learningAgent.js` invokes the existing
`openWorkbenchEngine` entry with the Codex adapter and `gpt-6.1-sol`, retaining the
configured executable, authentication and native approval handling. It does not
invoke `codexStructured`, disable native tools, or select Antigravity ACP for a
Codex model. Native web search is enabled for these calls. Search results and
product candidates support confirmation; they do not establish user intent.

`codexWorkbench.js` supplies the existing native engine lifecycle, resource gate,
policy checks, cancellation and normalized events. Structured output is a turn
option, not a second executor. The element UI polls activity and handles native
approval and cancellation in place.

The old Wiki-template learning-session creation branch is removed. Legacy
learning-template requests fail with `LEARNING_INLINE_ONLY` before creating a
workspace or chat. Existing saved records are not deleted.

Each element has a separate native workspace and session checkpoint under the
neutral runtime's `learning` directory. Before dispatch, the checkpoint is marked
with the request identity and native session ID. A successful element save stores
the same identity in its capability. Native resume is allowed only when both
match. After failure, cancellation, invalid output, conflicting writes or a crash
before saving, the next call starts a fresh native session using the saved element
context. Uncommitted native output cannot silently become learning progress.

## Learning semantics

- Outline entries select content to teach. They do not mark it complete.
- Topic selection is an explicit `topic` operation with a validated step index;
  implementation instructions are never inserted as user-authored dialogue.
- `lessons` points to saved Agent explanations for selected topics. This means an
  explanation exists, not that the learner has read or understood it.
- `steps[].done` is solely the learner's manual completion record, displayed
  separately. Legacy values remain readable; the model never changes them.
- The cumulative memory distinguishes learner statements, model explanations,
  actual answers and unknown understanding. Missing answers do not prove a weak
  point. Continue and topic actions teach; practice is explicitly requested.

## Persistence and restart

The existing capability JSON stores the optional native session checkpoint and
lesson references without a schema migration. Existing cards remain compatible;
they start a native session on their next call. This change never rewrites their
history, completion flags or learning memory in the background.

Writes keep the existing source-snapshot and revision checks. Retries use request
keys and persisted receipts; native failures are not silently replayed. Activity
and pending approval live only for the active request. Restart is rejected while
a request is active, so the learner must stop it first.

The explicit in-card restart confirmation removes only the learning capability
using its revision. The original element remains. It clears clarification,
outline, conversations, memory, completion and native-session association; stale
windows cannot erase newer learning state. No direct database repair is part of
the product flow.

## Validation

Integration tests cover shared-engine invocation, committed native resume,
discarding failed native turns, separate element sessions, topic references,
approvals, cancellation, stale writes, retry receipts and restart. Browser tests
cover the inline flow, persistence, content selection without completion,
completion correction and restart without navigation. Real-model smoke checks
exercise initialization, native session continuity, beginner teaching, continue,
explicit practice and product search.
