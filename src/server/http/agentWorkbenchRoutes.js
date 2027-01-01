import { json, text, readJson, readImage, httpError } from './http.js';
import { maxAttachmentBytes } from '../../shared/domain/agentWorkbench/attachments.js';
import { serveVideo } from './videoResponse.js';

export async function handleAgentWorkbenchRoute(service, req, res, url, access, tasks) {
  if (!/^\/api\/agent(?:\/|$)/.test(url.pathname)) return false;
  if (access !== 'local') throw httpError(403, '工作台仅限本机');
  const method = req.method, p = url.pathname.slice('/api/agent'.length), body = () => readJson(req, { maxBytes: 3 * 1024 * 1024 });
  let match, result;
  if (p === '/status' && method === 'GET') result = service.status();
  else if (p === '/engines/comfyui-qwen/parameters' && method === 'GET') result = await tasks.qwenParameters();
  else if (p === '/prompt-pool' && method === 'GET') result = await service.promptPool();
  else if (p === '/prompt-library' && method === 'GET') result = await service.promptLibrary(url.searchParams);
  else if (p === '/prompt-library' && method === 'POST') result = await service.saveQuickPrompt(await readJson(req));
  else if ((match = /^\/prompt-(pool|story|refine|reverse)$/.exec(p)) && method === 'POST') {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    const mode = match[1];
    try {
      const input = await readJson(req, { maxBytes: mode === 'pool' ? 65536 : 6 * 1024 * 1024 });
      result = await service.generatePrompt(mode, input, controller.signal);
    }
    finally { res.off('close', cancel); }
  }
  else if ((match = /^\/engines\/([\w-]+)\/models$/.exec(p)) && method === 'GET') result = await service.models(match[1], url.searchParams.get('purpose') === 'prompt-refine');
  else if (p === '/engines/antigravity-acp/connect' && method === 'POST') result = await service.connectAntigravity();
  else if (p === '/storage-inspection' && method === 'GET') result = await tasks.inspectStorage();
  else if (p === '/settings' && method === 'PUT') result = await service.configure(await body());
  else if (p === '/workspaces' && method === 'GET') result = service.projects();
  else if (p === '/workspaces' && method === 'POST') result = await service.workspace(await body());
  else if (p === '/sessions' && method === 'GET') result = { sessions: service.list() };
  else if (p === '/sessions/archived' && method === 'GET') result = { sessions: service.archivedSessions() };
  else if ((match = /^\/sessions\/(\d+)\/placement$/.exec(p)) && method === 'PUT') result = service.setSessionPlacement(Number(match[1]), await body());
  else if (p === '/image-results' && method === 'GET') {
    const before = url.searchParams.get('before');
    result = tasks.imageResults(before === null ? null : Number(before));
  }
  else if (p === '/sessions/search' && method === 'GET') result = service.searchSessions(url.searchParams.get('q') || '', Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER));
  else if (p === '/sessions/events' && method === 'GET') {
    let closed = false;
    const send = (session, unreadChanged) => {
      if (closed || res.destroyed || !session) return;
      res.write(`data: ${JSON.stringify({ id: session.id, state: session.state, revision: session.revision, seq: session.seq })}\n\n`);
      if (unreadChanged) {
        const result = service.unreadResults(session.id)[0] || null;
        res.write(`event: notification\ndata: ${JSON.stringify({ sessionId: session.id, result })}\n\n`);
      }
      if (res.writableLength > 1024 * 1024) res.end();
    };
    const unsubscribe = service.subscribe(send);
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`event: inbox\ndata: ${JSON.stringify(service.unreadResults())}\n\n`);
    for (const session of service.list()) send(session);
    const heartbeat = setInterval(() => { if (!closed && !res.destroyed) res.write(': heartbeat\n\n'); }, 15000);
    res.once('close', () => { if (closed) return; closed = true; clearInterval(heartbeat); unsubscribe(); });
    return true;
  }
  else if (p === '/sessions' && method === 'POST') result = service.createSession(await body());
  else if (p === '/sessions/image' && method === 'POST') {
    const hasBody = Number(req.headers['content-length']) > 0 || req.headers['transfer-encoding'];
    result = await service.createImageSession(hasBody ? await body() : {});
  }
  else if ((match = /^\/sessions\/(\d+)\/wiki-sources\/(\d+)$/.exec(p)) && method === 'DELETE') result = service.removeWikiSource(Number(match[1]), Number(match[2]), (await body()).revision);
  else if (p === '/wiki-template' && method === 'POST') result = await service.wikiTemplate(await body());
  else if (p === '/learning-capability' && method === 'POST') result = await service.initializeLearning(await body());
  else if ((match = /^\/learning-capability\/(\d+)\/clarify$/.exec(p)) && method === 'POST') result = await service.clarifyLearning(Number(match[1]), await body());
  else if ((match = /^\/learning-capability\/(\d+)\/study$/.exec(p)) && method === 'POST') result = await service.studyLearning(Number(match[1]), await body());
  else if ((match = /^\/learning-capability\/(\d+)\/activity$/.exec(p)) && method === 'GET') result = service.learningActivity(Number(match[1]));
  else if ((match = /^\/learning-capability\/(\d+)\/approval$/.exec(p)) && method === 'POST') result = service.approveLearning(Number(match[1]), await body());
  else if ((match = /^\/learning-capability\/(\d+)\/cancel$/.exec(p)) && method === 'POST') result = service.cancelLearning(Number(match[1]));
  else if ((match = /^\/learning-capability\/(\d+)\/restart$/.exec(p)) && method === 'POST') result = service.restartLearning(Number(match[1]), await body());
  else if ((match = /^\/learning-capability\/(\d+)$/.exec(p)) && method === 'PATCH') result = service.updateLearningStep(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)$/.exec(p)) && method === 'PATCH') result = service.configureSession(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)$/.exec(p)) && method === 'GET') result = service.detail(Number(match[1]));
  else if ((match = /^\/sessions\/(\d+)\/read$/.exec(p)) && method === 'PUT') result = service.markResultRead(Number(match[1]), (await body())?.seq);
  else if ((match = /^\/sessions\/(\d+)\/turns$/.exec(p)) && method === 'POST') result = service.submit(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/image-redraws$/.exec(p)) && method === 'POST') result = service.redrawImages(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/image-iterations$/.exec(p)) && method === 'POST') result = service.startImageIteration(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/image-iterations\/([\w-]{8,120})\/continue$/.exec(p)) && method === 'POST') result = service.startImageIteration(Number(match[1]), await body(), match[2]);
  else if ((match = /^\/sessions\/(\d+)\/image-iterations\/([\w-]{8,120})\/cancel$/.exec(p)) && method === 'POST') result = await service.cancelImageIteration(Number(match[1]), match[2]);
  else if ((match = /^\/sessions\/(\d+)\/resume$/.exec(p)) && method === 'POST') result = await service.resume(Number(match[1]));
  else if ((match = /^\/sessions\/(\d+)\/policy$/.exec(p)) && method === 'PUT') result = await service.policy(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/draft$/.exec(p)) && method === 'PUT') result = service.saveDraft(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/attachments$/.exec(p)) && method === 'POST') {
    let file;
    if (req.headers['x-attachment-name'] !== undefined) {
      let name;
      try { name = decodeURIComponent(req.headers['x-attachment-name']); } catch { throw httpError(400, '附件文件名编码无效'); }
      name = name.split(/[\\/]/).at(-1);
      if (!name || name.length > 255 || /[\x00-\x1f\x7f]/.test(name)) throw httpError(400, '附件文件名无效');
      file = { name, type: (req.headers['content-type'] || '').split(';')[0].toLowerCase() };
    }
    result = await tasks.upload(Number(match[1]), await readImage(req, { maxBytes: maxAttachmentBytes, limitMessage: '附件必须在 25 MiB 以内' }), file);
  }
  else if ((match = /^\/sessions\/(\d+)\/proposals\/(\d+)\/decision$/.exec(p)) && method === 'POST') result = service.decideProposal(Number(match[2]), Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/image-operations$/.exec(p)) && method === 'POST') { const value = await body(); result = tasks.submit(Number(match[1]), Number(value.turnId), value); }
  else if ((match = /^\/operations\/([a-f0-9-]{36})(\/decision)?$/.exec(p))) {
    const sessionId = Number(url.searchParams.get('sessionId'));
    if (method === 'GET' && !match[2]) result = tasks.operation(match[1], sessionId);
    else if (method === 'POST' && match[2]) result = tasks.decide(match[1], sessionId, await body());
    else throw httpError(405, 'Method not allowed');
  }
  else if ((match = /^\/tasks\/(\d+)(\/cancel)?$/.exec(p))) {
    const sessionId = Number(url.searchParams.get('sessionId'));
    if (method === 'GET' && !match[2]) result = tasks.get(Number(match[1]), sessionId);
    else if (method === 'POST' && match[2]) result = tasks.cancel(Number(match[1]), sessionId, await body());
    else throw httpError(405, 'Method not allowed');
  }
  else if ((match = /^\/tasks\/(\d+)\/(reconcile|reexecute)$/.exec(p)) && method === 'POST') {
    const sessionId = Number(url.searchParams.get('sessionId')); result = await tasks[match[2]](Number(match[1]), sessionId, await body());
  }
  else if ((match = /^\/artifacts\/(\d+)\/video$/.exec(p)) && method === 'POST') {
    result = tasks.submitVideo(Number(match[1]), Number(url.searchParams.get('sessionId')), await body());
  }
  else if ((match = /^\/artifacts\/(\d+)(\/content|\/thumbnail)?$/.exec(p)) && method === 'GET') {
    const sessionId = Number(url.searchParams.get('sessionId'));
    const artifact = tasks.artifact(Number(match[1]), sessionId);
    if (!match[2]) result = artifact;
    else {
      if (match[2] === '/thumbnail') text(res, 200, await tasks.imageThumbnail(artifact), 'image/webp');
      else if (artifact.type === 'video') await serveVideo(req, res, await tasks.openVideo(artifact));
      else {
        const value = await tasks.content(artifact.id, sessionId);
        res.setHeader('x-content-type-options', 'nosniff');
        const mimeType = artifact.type === 'file' && artifact.mimeType !== 'application/pdf' ? 'application/octet-stream' : artifact.mimeType;
        text(res, 200, value.bytes, mimeType);
      }
      return true;
    }
  }
  else if ((match = /^\/artifacts\/(\d+)\/wiki$/.exec(p)) && method === 'POST') result = await tasks.saveToWiki(Number(match[1]), Number(url.searchParams.get('sessionId')), url.searchParams.get('spaceId'));
  else if ((match = /^\/turns\/(\d+)\/wiki$/.exec(p)) && method === 'POST') result = tasks.saveReply(Number(match[1]), Number(url.searchParams.get('sessionId')), url.searchParams.get('spaceId'));
  else if ((match = /^\/turns\/(\d+)\/cancel$/.exec(p)) && method === 'POST') result = await service.cancel(Number(match[1]));
  else if ((match = /^\/turns\/(\d+)\/changes$/.exec(p)) && method === 'GET') result = await service.changes(Number(match[1]));
  else if ((match = /^\/turns\/(\d+)\/changes\/undo$/.exec(p)) && method === 'POST') result = await service.undoChanges(Number(match[1]), await body());
  else if ((match = /^\/turns\/(\d+)\/commands\/([a-f0-9-]{36})\/output$/.exec(p)) && method === 'GET') result = await service.commandOutput(Number(match[1]), match[2], Number(url.searchParams.get('offset') || 0));
  else if ((match = /^\/approvals\/(\d+)\/decision$/.exec(p)) && method === 'POST') result = service.decide(Number(match[1]), await body());
  else if ((match = /^\/sessions\/(\d+)\/events$/.exec(p)) && method === 'GET') {
    const id = Number(match[1]); let after = Math.max(Number(url.searchParams.get('after') || 0), Number(req.headers['last-event-id'] || 0));
    if (!Number.isSafeInteger(after) || after < 0) throw httpError(400, '无效事件游标');
    service.detail(id);
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const publish = () => {
      if (res.destroyed) return;
      const events = service.events(id, after);
      for (const event of events) { after = event.seq; res.write(`id: ${after}\ndata: ${JSON.stringify(event)}\n\n`); }
      if (!events.length) res.write(': keepalive\n\n');
      // A slow client resumes by cursor instead of accumulating an unbounded queue.
      if (res.writableLength > 2 * 1024 * 1024) res.end();
    };
    publish(); const timer = setInterval(publish, 300);
    res.once('close', () => clearInterval(timer)); return true;
  } else throw httpError(404, '工作台接口不存在');
  json(res, 200, result); return true;
}
