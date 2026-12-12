import { createHash } from 'node:crypto';
import { createPromptLibraryRepository } from './promptLibrary.js';
import { searchWorkbenchSessions, visibleSessionSql } from './workbenchSessionSearch.js';
import { sessionStates, turnStates, approvalStates, agentError, usesImageTask } from '../../shared/domain/agentWorkbench/contracts.js';

export const agentHash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const parse = value => JSON.parse(value || '{}');
const conflict = message => agentError('STATE_CONFLICT', message, 409);
export function createAgentWorkbenchRepository(db) {
  const listeners = new Set();
  let pendingNotes = null;
  function atomic(fn) {
    if (db.isTransaction) return fn();
    const notes = [];
    const previous = pendingNotes;
    pendingNotes = notes;
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      if (result?.then) throw new Error('Database transactions must be synchronous');
      db.exec('COMMIT');
      pendingNotes = previous;
      for (const note of notes) note();
      return result;
    } catch (error) {
      pendingNotes = previous;
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function notifySession(id, unreadChanged = false) {
    const emit = () => {
      let value;
      try { value = session(id); } catch { return; }
      for (const listener of [...listeners]) {
        try { listener(value, unreadChanged); } catch {}
      }
    };
    if (pendingNotes) pendingNotes.push(emit);
    else if (db.isTransaction) queueMicrotask(emit);
    else emit();
  }
  function requireRow(table, id) {
    if (!['agent_sessions', 'agent_turns', 'agent_approvals', 'agent_workspaces'].includes(table)) throw new Error('Invalid repository table');
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
    if (!row) throw agentError('NOT_FOUND', '工作台记录不存在', 404);
    return row;
  }
  function presentWorkspace(row) {
    return { id: row.id, kind: ['project', 'scratch'][row.kind], name: row.name || '', userPath: row.user_path,
      path: row.canonical_path, identity: row.identity, trustedAt: row.trusted_at };
  }
  function presentSession(row) {
    return { id: row.id, workspaceId: row.workspace_id, engine: row.engine, purpose: ['interactive', 'workflow'][row.purpose],
      state: sessionStates[row.state], policy: parse(row.policy), capabilities: parse(row.capabilities),
      engineSessionId: row.engine_session_id, engineVersion: row.engine_version, generation: row.generation,
      revision: row.revision, seq: row.seq, data: parse(row.data), createdAt: row.created_at };
  }
  function presentTurn(row) {
    return { id: row.id, sessionId: row.session_id, requestKey: row.request_key, inputHash: row.input_hash,
      input: parse(row.input), state: turnStates[row.state], delivery: row.delivery, generation: row.generation,
      data: parse(row.data), createdAt: row.created_at, finishedAt: row.finished_at };
  }
  function presentApproval(row) {
    return { id: row.id, sessionId: row.session_id, turnId: row.turn_id, generation: row.generation,
      operationHash: row.operation_hash, policyRevision: row.policy_revision, state: approvalStates[row.state],
      operation: parse(row.operation), decision: row.decision, expiresAt: row.expires_at };
  }
  const workspace = id => presentWorkspace(requireRow('agent_workspaces', id));
  const session = id => presentSession(requireRow('agent_sessions', id));
  const turn = id => presentTurn(requireRow('agent_turns', id));
  const approval = id => presentApproval(requireRow('agent_approvals', id));
  function append(sessionId, turnId, generation, type, data) {
    const { seq } = db.prepare('UPDATE agent_sessions SET seq=seq+1 WHERE id=? RETURNING seq').get(sessionId);
    db.prepare('INSERT INTO agent_events(session_id,seq,turn_id,generation,type,data,created_at) VALUES(?,?,?,?,?,?,?)').run(sessionId, seq, turnId ?? null, generation, type, JSON.stringify(data), Date.now());
    return { sessionId, seq, turnId: turnId ?? null, generation, type, schemaVersion: 1, data };
  }
  function live(turnId, generation) {
    const t = turn(turnId), s = session(t.sessionId);
    if (t.generation !== generation || s.generation !== generation || !['running', 'awaiting_approval'].includes(t.state)) throw conflict('此轮已结束或执行代际已变化');
    return { t, s };
  }
  const hasActiveTurn = sessionId => Boolean(db.prepare('SELECT 1 FROM agent_turns WHERE session_id=? AND state IN(0,1,2,3)').get(sessionId));
  function queueTurns(sessionId, keys, input, onCreate) {
    return atomic(() => {
      const s = session(sessionId);
      const findRequest = db.prepare('SELECT id,input,input_hash FROM agent_turns WHERE session_id=? AND request_key=?');
      const previous = findRequest.get(sessionId, keys[0]);
      if (s.data.imageConversation && usesImageTask(s.engine) && input.artifactIds === undefined) {
        const draft = db.prepare('SELECT attachments FROM agent_drafts WHERE session_id=?').get(sessionId);
        input = { ...input, artifactIds: previous ? parse(previous.input).artifactIds : JSON.parse(draft?.attachments || '[]') };
      }
      if (s.engine === 'comfyui-qwen') {
        const { qwenParameters, ...turnInput } = input;
        const parameters = qwenParameters ?? (previous ? parse(previous.input).qwenParameters : s.data.qwenParameters);
        input = parameters && Object.keys(parameters).length ? { ...turnInput, qwenParameters: parameters } : turnInput;
      }
      const serialized = JSON.stringify(input), hash = agentHash(input);
      if (previous) {
        if (previous.input_hash !== hash) throw conflict('同一请求标识对应不同输入');
        return keys.map(key => ({ ...turn(findRequest.get(sessionId, key).id), reused: true }));
      }
      if (s.state === 'archived' || hasActiveTurn(sessionId)) throw conflict('此会话已有运行轮次或已归档');
      // Every draw in the batch belongs to the same session generation.
      const generation = input.redraw ? s.generation + 1 : 0;
      db.prepare('UPDATE agent_sessions SET state=1,revision=revision+1,generation=? WHERE id=?').run(generation || s.generation, sessionId);
      const insert = db.prepare('INSERT INTO agent_turns(session_id,request_key,input_hash,input,created_at,generation) VALUES(?,?,?,?,?,?)');
      const ids = keys.map(key => Number(insert.run(sessionId, key, hash, serialized, Date.now(), generation).lastInsertRowid));
      if (!input.redraw && (s.engine !== 'comfyui-qwen' || JSON.stringify(input.qwenParameters || {}) === JSON.stringify(s.data.qwenParameters || {}))) {
        db.prepare("UPDATE agent_drafts SET text='',attachments='[]',request_key=NULL,fresh_image_context=0,revision=revision+1 WHERE session_id=? AND request_key=? AND text=? AND attachments=? AND fresh_image_context=?").run(sessionId, keys[0], input.text, JSON.stringify(input.artifactIds || []), Number(input.freshImageContext === true));
      }
      if (s.data.imageConversation && s.data.title === '生图对话' && !db.prepare('SELECT 1 FROM agent_turns WHERE session_id=? AND id<>? LIMIT 1').get(sessionId, ids[0])) {
        const title = input.text.trim().split(/\r?\n/, 1)[0].slice(0, 60);
        db.prepare('UPDATE agent_sessions SET data=? WHERE id=?').run(JSON.stringify({ ...s.data, title }), sessionId);
      }
      for (const id of ids) {
        append(sessionId, id, generation || s.generation, 'turn.queued', { turnId: id });
        onCreate?.(turn(id));
      }
      notifySession(sessionId);
      return ids.map(turn);
    });
  }
  return {
    findTemplate(key, hash) { const row = db.prepare("SELECT result,hash FROM agent_commands WHERE scope='wiki.template' AND request_key=?").get(key); if (row && row.hash !== hash) throw agentError('REQUEST_CONFLICT', '同一请求对应不同资料', 409); return row ? session(JSON.parse(row.result).sessionId) : null; },
    template(key, hash, create) {
      return atomic(() => {
        const previous = db.prepare("SELECT result,hash FROM agent_commands WHERE scope='wiki.template' AND request_key=?").get(key);
        if (previous) { if (previous.hash !== hash) throw agentError('REQUEST_CONFLICT', '同一请求对应不同资料', 409); return session(JSON.parse(previous.result).sessionId); }
        const value = create();
        db.prepare("INSERT INTO agent_commands VALUES('wiki.template',?,?,?)").run(key, hash, JSON.stringify({ sessionId: value.id })); return value;
      });
    },
    workspace, session, turn, approval,
    unreadResults(sessionId) {
      const query = `SELECT u.session_id AS sessionId, u.seq, e.turn_id AS turnId, e.created_at AS createdAt,
        json_extract(e.data, '$.state') AS state, json_extract(s.data, '$.title') AS title,
        json_extract(s.data, '$.imageConversation') AS imageConversation
        FROM agent_session_unread u JOIN agent_events e ON e.session_id=u.session_id AND e.seq=u.seq
        JOIN agent_sessions s ON s.id=u.session_id`;
      return sessionId === undefined ? db.prepare(query + ' ORDER BY e.created_at DESC, u.session_id DESC').all()
        : db.prepare(query + ' WHERE u.session_id=?').all(sessionId);
    },
    markResultRead(id, seq) {
      if (!Number.isSafeInteger(seq) || seq < 1) throw agentError('INVALID_CURSOR', '未读结果序号无效');
      const { changes } = db.prepare('DELETE FROM agent_session_unread WHERE session_id=? AND seq=?').run(id, seq);
      if (changes) notifySession(id, true);
      return { read: changes > 0 };
    },
    promptLibrary: createPromptLibraryRepository(db),
    searchSessions: (query, before) => searchWorkbenchSessions(db, query, before),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    createWorkspace(value) {
      const now = Date.now();
      const result = db.prepare('INSERT INTO agent_workspaces(kind,user_path,canonical_path,identity,name,trusted_at,created_at) VALUES(?,?,?,?,?,?,?)').run(value.kind === 'scratch' ? 1 : 0, value.userPath, value.path, value.identity, value.name || '', now, now);
      return workspace(Number(result.lastInsertRowid));
    },
    projectByIdentity(identity) { const row = db.prepare('SELECT * FROM agent_workspaces WHERE kind=0 AND identity=? ORDER BY id LIMIT 1').get(identity); return row ? presentWorkspace(row) : null; },
    listProjects() {
      return db.prepare(`SELECT w.* FROM agent_workspaces w LEFT JOIN agent_sessions s ON s.workspace_id=w.id AND s.purpose=0
        WHERE w.kind=0 GROUP BY w.id ORDER BY COALESCE(MAX(s.created_at), w.created_at) DESC, w.id DESC`).all().map(presentWorkspace);
    },
    renameProject(id, name) { const current = workspace(id); if (current.kind !== 'project') throw agentError('INVALID_PROJECT', '只能命名项目'); db.prepare('UPDATE agent_workspaces SET name=? WHERE id=?').run(name, id); return workspace(id); },
    createSession(value) {
      return atomic(() => {
        workspace(value.workspaceId);
        const result = db.prepare('INSERT INTO agent_sessions(workspace_id,engine,purpose,policy,data,created_at) VALUES(?,?,?,?,?,?)').run(value.workspaceId, value.engine, value.purpose === 'workflow' ? 1 : 0, JSON.stringify(value.policy), JSON.stringify(value.data || {}), Date.now());
        const id = Number(result.lastInsertRowid); append(id, null, 0, 'session.created', { engine: value.engine }); return session(id);
      });
    },
    list: () => db.prepare(`SELECT s.* FROM agent_sessions s
      WHERE ${visibleSessionSql}
      ORDER BY s.id DESC LIMIT 200`).all().map(presentSession),
    removeWikiSource(id, sourceId, updateDraft) {
      return atomic(() => {
        const s = session(id);
        if (s.data.template !== 'wiki' || db.prepare('SELECT 1 FROM agent_turns WHERE session_id=? LIMIT 1').get(id)) {
          throw conflict('发送后的引用已固定');
        }
        const sources = s.data.wikiSources || [];
        if (!sources.some(source => source.id === sourceId)) return;
        const files = db.prepare(`SELECT a.id, a.metadata FROM agent_artifacts a JOIN agent_artifact_refs r ON r.artifact_id=a.id
          WHERE r.session_id=? AND json_extract(a.metadata,'$.source')='wiki-reference' ORDER BY a.id`).all(id);
        // Older drafts stored the images in source order, without an element ID.
        let imageIndex = 0;
        const mapped = sources.map(source => {
          const kind = source.kind || (db.prepare('SELECT kind FROM elements WHERE id=?').get(source.id)?.kind === 2 ? 'image' : 'text');
          if (kind !== 'image') return source;
          const legacyId = files[imageIndex++]?.id;
          const file = files.find(row => parse(row.metadata).elementId === source.id);
          return { ...source, kind, attachmentId: source.attachmentId || file?.id || legacyId };
        });
        const remaining = mapped.filter(source => source.id !== sourceId);
        const prefix = '{"reference":"wiki:' + sourceId + '"';
        const initialContext = remaining.length ? s.data.initialContext.split('\n').filter(line => !line.startsWith(prefix)).join('\n') : '';
        updateDraft(mapped.find(source => source.id === sourceId).attachmentId);
        db.prepare('UPDATE agent_sessions SET data=?,revision=revision+1 WHERE id=?').run(JSON.stringify({ ...s.data, wikiSources: remaining, initialContext }), id);
        notifySession(id);
      });
    },
    updateSessionModel(id, model, effort) {
      return atomic(() => {
        const s = session(id);
        if (s.purpose === 'workflow') throw agentError('MODEL_LOCKED', '工作流会话的模型已冻结', 409);
        const data = { ...s.data, model, effort };
        db.prepare('UPDATE agent_sessions SET data=? WHERE id=?').run(JSON.stringify(data), id);
        append(id, null, s.generation, 'session.model_changed', { model, effort });
        return session(id);
      });
    },
    updatePolicy(id, revision, policy) {
      return atomic(() => {
        const s = session(id);
        if (s.revision !== revision) throw conflict('会话策略已变化，请刷新');
        db.prepare('UPDATE agent_sessions SET policy=?,revision=revision+1 WHERE id=?').run(JSON.stringify(policy), id);
        db.prepare('UPDATE agent_approvals SET state=3,decision=\'reject\' WHERE session_id=? AND state=0').run(id);
        append(id, null, s.generation, 'session.policy_changed', { revision: revision + 1 }); return session(id);
      });
    },
    // Live mode updates are coordinated by the service. Keep the revision stable
    // so pending requests remain decidable while the engine changes its policy.
    updateApprovalMode(id, revision, approvalMode) {
      return atomic(() => {
        const s = session(id);
        if (s.revision !== revision) throw conflict('会话策略已变化，请刷新');
        const policy = { ...s.policy, approvalMode };
        db.prepare('UPDATE agent_sessions SET policy=? WHERE id=?').run(JSON.stringify(policy), id);
        append(id, null, s.generation, 'session.policy_changed', { revision: s.revision, approvalMode });
        return session(id);
      });
    },
    detail(id) {
      const s = session(id);
      return {
        session: s,
        workspace: workspace(s.workspaceId),
        turns: db.prepare('SELECT * FROM agent_turns WHERE session_id=? ORDER BY id').all(id).map(presentTurn),
        approvals: db.prepare('SELECT * FROM agent_approvals WHERE session_id=? AND state=0 ORDER BY id').all(id).map(presentApproval),
      };
    },
    queueTurn(sessionId, key, input, onCreate) {
      return queueTurns(sessionId, [key], input, onCreate)[0];
    },
    queueImageRedraws(sessionId, key, input, onCreate) {
      const keys = Array.from({ length: input.redraw.count }, (_, index) => `image-redraw-${key}-${index}`);
      return queueTurns(sessionId, keys, input, onCreate);
    },
    startTurn(id, data = {}) {
      return atomic(() => {
        const t = turn(id); if (t.state !== 'queued') throw conflict('轮次不在队列中');
        const s = session(t.sessionId), generation = t.input.redraw ? t.generation : s.generation + 1;
        db.prepare('UPDATE agent_sessions SET generation=?,state=1 WHERE id=?').run(generation, s.id);
        db.prepare('UPDATE agent_turns SET state=1,generation=?,data=? WHERE id=?').run(generation, JSON.stringify(data), id);
        append(s.id, id, generation, 'turn.started', {}); return turn(id);
      });
    },
    connected(turnId, generation, value) {
      return atomic(() => {
        const { s, t } = live(turnId, generation);
        if (!t.input.redraw) db.prepare('UPDATE agent_sessions SET engine_session_id=?,engine_version=?,capabilities=? WHERE id=?').run(value.sessionId, value.version, JSON.stringify(value.capabilities), s.id);
        append(s.id, turnId, generation, 'engine.connected', value);
      });
    },
    resumed(id, value) {
      return atomic(() => {
        const s = session(id);
        if (db.prepare('SELECT 1 FROM agent_turns WHERE session_id=? AND state IN(0,1,2,3)').get(id)) throw conflict('会话正在执行');
        db.prepare('UPDATE agent_sessions SET engine_session_id=?,engine_version=?,capabilities=? WHERE id=?').run(value.sessionId, value.version, JSON.stringify(value.capabilities), id);
        append(id, null, s.generation, 'session.resumed', { version: value.version }); return session(id);
      });
    },
    delivery(id, generation, delivery) { live(id, generation); db.prepare('UPDATE agent_turns SET delivery=? WHERE id=?').run(delivery, id); },
    event(id, generation, type, data) { return atomic(() => { const { s } = live(id, generation); return append(s.id, id, generation, type, data); }); },
    events(id, after = 0, limit = 500) {
      session(id);
      return db.prepare('SELECT * FROM agent_events WHERE session_id=? AND seq>? ORDER BY seq LIMIT ?').all(id, after, Math.min(1000, Math.max(1, limit))).map(row => ({ sessionId: row.session_id, seq: row.seq, turnId: row.turn_id, generation: row.generation, type: row.type, schemaVersion: row.schema_version, data: parse(row.data) }));
    },
    // Zero means no deadline; explicit deadlines on older records still apply.
    requestApproval(id, generation, operation, expiresAt = 0) {
      return atomic(() => {
        const { s } = live(id, generation), hash = agentHash(operation);
        const result = db.prepare('INSERT INTO agent_approvals(session_id,turn_id,generation,operation_hash,policy_revision,operation,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)').run(s.id, id, generation, hash, s.revision, JSON.stringify(operation), expiresAt, Date.now());
        const a = approval(Number(result.lastInsertRowid));
        db.prepare('UPDATE agent_turns SET state=2 WHERE id=?').run(id); append(s.id, id, generation, 'approval.requested', a); return a;
      });
    },
    decide(id, value) {
      return atomic(() => {
        const a = approval(id);
        if (!['allow', 'reject'].includes(value.decision) || value.operationHash !== a.operationHash || value.revision !== a.policyRevision) throw conflict('审批内容或策略版本不匹配');
        if (a.state !== 'pending') { if (a.decision === value.decision) return a; throw conflict('审批已处理或失效'); }
        const { s } = live(a.turnId, a.generation);
        if (s.revision !== a.policyRevision) throw conflict('审批策略已变化');
        const expired = a.expiresAt > 0 && a.expiresAt <= Date.now(), decision = expired ? 'reject' : value.decision;
        const changed = db.prepare('UPDATE agent_approvals SET state=?,decision=? WHERE id=? AND state=0').run(expired ? 3 : decision === 'allow' ? 1 : 2, decision, id);
        if (changed.changes !== 1) throw conflict('审批已被其他操作处理');
        const pending = db.prepare('SELECT 1 FROM agent_approvals WHERE turn_id=? AND state=0').get(a.turnId);
        db.prepare('UPDATE agent_turns SET state=? WHERE id=?').run(pending ? 2 : 1, a.turnId);
        const result = approval(id); append(a.sessionId, a.turnId, a.generation, 'approval.resolved', result); return result;
      });
    },
    syncImageTask(task) {
      const t = turn(task.turnId);
      if (t.data.imageTaskId !== task.id) throw conflict('图片任务与轮次不匹配');
      if (task.state === 'running') return this.delivery(t.id, t.generation, 'attempted');
      const state = task.state === 'succeeded' ? 'completed' : task.state;
      if (!['completed', 'failed', 'cancelled', 'unknown'].includes(state) || state === t.state) return;
      if (state === 'completed') db.prepare("UPDATE agent_turns SET delivery='acknowledged' WHERE id=?").run(t.id);
      const latest = session(t.sessionId).generation === t.generation;
      if (latest && (!t.input.redraw || state === 'completed')) {
        const attachments = state === 'completed' ? task.data.artifactIds : t.input.artifactIds;
        // Preserve a draft that the user already edited in another window.
        db.prepare(`INSERT INTO agent_drafts(session_id,attachments) VALUES(?,?)
          ON CONFLICT(session_id) DO UPDATE SET attachments=excluded.attachments,revision=revision+1
          WHERE request_key IS NULL`).run(t.sessionId, JSON.stringify(attachments || []));
      }
      return this.finish(t.id, state, { imageTaskId: task.id, ...(state !== 'completed' && task.data.error && { error: task.data.error }) });
    },
    finish(id, state, data = {}) {
      if (!['completed', 'failed', 'cancelled', 'unknown'].includes(state)) throw new Error('Invalid final turn state');
      return atomic(() => {
        const t = turn(id);
        const resolved = t.state === 'unknown' && ['completed', 'failed'].includes(state) && t.data.imageTaskId && t.data.imageTaskId === data.imageTaskId;
        if (!resolved && !['queued', 'running', 'awaiting_approval', 'cancelling'].includes(t.state)) return t;
        db.prepare('UPDATE agent_approvals SET state=3,decision=\'reject\' WHERE turn_id=? AND state=0').run(id);
        db.prepare('UPDATE agent_turns SET state=?,data=?,finished_at=? WHERE id=?').run(turnStates.indexOf(state), JSON.stringify(data), Date.now(), id);
        const owner = session(t.sessionId);
        if (t.input.redraw) {
          if (owner.generation === t.generation && !hasActiveTurn(t.sessionId)) {
            const unknown = db.prepare('SELECT 1 FROM agent_turns WHERE session_id=? AND generation=? AND state=?').get(t.sessionId, t.generation, turnStates.indexOf('unknown'));
            db.prepare('UPDATE agent_sessions SET state=?,revision=revision+1 WHERE id=?').run(unknown ? 2 : 0, t.sessionId);
          }
        } else if (!resolved || owner.generation === t.generation) db.prepare('UPDATE agent_sessions SET state=?,revision=revision+1 WHERE id=?').run(state === 'unknown' ? 2 : 0, t.sessionId);
        const event = append(t.sessionId, id, t.generation, 'turn.finished', { state, ...data });
        const unreadChanged = owner.purpose === 'interactive' && state !== 'cancelled';
        if (unreadChanged) db.prepare(`INSERT INTO agent_session_unread(session_id,seq) VALUES(?,?)
          ON CONFLICT(session_id) DO UPDATE SET seq=excluded.seq`).run(owner.id, event.seq);
        notifySession(owner.id, unreadChanged);
        return turn(id);
      });
    },
    cancelling(id) {
      return atomic(() => {
        const t = turn(id); if (!['queued', 'running', 'awaiting_approval'].includes(t.state)) return t;
        db.prepare('UPDATE agent_turns SET state=3 WHERE id=?').run(id);
        db.prepare('UPDATE agent_approvals SET state=3,decision=\'reject\' WHERE turn_id=? AND state=0').run(id);
        append(t.sessionId, id, t.generation, 'turn.cancelling', {}); return turn(id);
      });
    },
    recover() {
      const pending = db.prepare('SELECT id FROM agent_turns WHERE state IN(0,1,2,3)').all();
      for (const row of pending) { const t = turn(row.id); this.finish(t.id, t.delivery === 'not_sent' ? 'cancelled' : 'unknown', { reason: '后端重启，未自动重发' }); }
    },
  };
}
