import { Readable } from 'node:stream';
import { comfyuiImageExecutor, loadComfyuiWorkflow, recoverComfyuiImage, generateAntigravityImage, generateDirectImage, grokBuildImageExecutor, recoverGrokBuildImage, generateGrokBuildVideo, recoverGrokBuildVideo } from '../executorsPort.js';
import { validGrokVideoOptions, maxGeneratedVideoBytes } from '../../../shared/domain/grokVideo.js';
import { applyQwenParameters, qwenParameterSchema } from '../../../shared/domain/workflow/qwenChatParameters.js';
import { qwenReferenceMapping, qwenReferencePath } from '../../../shared/domain/workflow/qwenMultiReference.js';
import { defaultComfyuiConfig } from '../../../shared/domain/comfyui.js';
import { imageReferenceLimit } from '../../../shared/domain/agentWorkbench/attachments.js';
import { grokBuildConfig, grokAspectRatios } from '../../../shared/domain/imageGeneration.js';
import { agentError, requestKey } from '../../../shared/domain/agentWorkbench/contracts.js';
import { workflowCallChain } from '../../../shared/domain/agentWorkbench/workflow.js';
import { outputType, isRuntimeElement } from '../../../shared/domain/workflow/contracts.js';
import { createWorkflowTaskBridge } from './workflowBridge.js';

export function createAgentTaskService({ repo, sessions, store, wiki, workflow, executionConfig, enabled = () => true, imageConversationsEnabled = enabled, imageExecutor = grokBuildImageExecutor }) {
  const readBytes = async artifact => artifact.producer === 'workflow-ref'
    ? (await workflow.artifact(artifact.metadata.sourceArtifactId, artifact.metadata.sourceRunId, true)).bytes
    : store.read(artifact);
  const thisContent = async (id, sessionId) => { const artifact = repo.artifact(Number(id), Number(sessionId)); return { artifact, bytes: await readBytes(artifact) }; };
  const active = new Map(); let closing = false;
  repo.recover();
  const workflowBridge = workflow && createWorkflowTaskBridge({ repo, workflow, store });
  const expiryTimer = setInterval(() => repo.expire(), 30000); expiryTimer.unref();
  function owner(taskId, sessionId) { const task = repo.task(Number(taskId)); if (task.sessionId !== Number(sessionId)) throw agentError('TASK_DENIED', '任务不属于此会话', 404); return task; }
  function qwenConnection() {
    return { baseUrl: executionConfig().imageGeneration?.comfyui?.baseUrl || defaultComfyuiConfig().baseUrl };
  }
  async function loadQwen(connection, signal) {
    try {
      return await loadComfyuiWorkflow(connection, { path: qwenReferencePath }, { signal });
    } catch (error) {
      signal?.throwIfAborted();
      throw new Error(`无法从 ${connection.baseUrl} 读取 ${qwenReferencePath}。请确认 ComfyUI 已启动且工作流已保存。${error.message}`, { cause: error });
    }
  }
  async function generate(task, op, context) {
    const references = [];
    if (task.executor.id === 'codex-direct') {
      for (const id of op.input.referenceArtifactIds) {
        const { artifact, bytes } = await thisContent(id, task.sessionId);
        references.push(await store.imageReference(bytes, artifact.mimeType));
      }
      return generateDirectImage({ prompt: op.input.prompt, model: task.executor.settings.model, references }, context);
    }
    const directory = await store.attemptDirectory(task.attemptId);
    for (const id of op.input.referenceArtifactIds) references.push(await store.materializeBytes((await thisContent(id, task.sessionId)).bytes, directory));
    if (task.executor.id === 'antigravity-image') {
      return generateAntigravityImage({ prompt: op.input.prompt, referencePaths: references }, { ...context, workspace: directory });
    }
    if (task.executor.id === 'comfyui-qwen') {
      const loaded = await loadQwen(context.config, context.signal);
      const config = { ...context.config, ...qwenReferenceMapping(applyQwenParameters(loaded, op.input.qwenParameters)) };
      return comfyuiImageExecutor.generate({ prompt: op.input.prompt, referencePaths: references }, { ...context, config, workspace: directory });
    }
    if (task.kind === 'video.generate') {
      const { prompt, duration, resolution } = op.input;
      return generateGrokBuildVideo({ image: references[0], prompt, duration, resolution }, { ...context, workspace: directory });
    }
    return imageExecutor.generate({ prompt: op.input.prompt, referencePaths: references, aspectRatio: op.input.aspectRatio }, { ...context, workspace: directory });
  }
  function saveResult(task, op, bytes, metadata) {
    if (task.kind !== 'video.generate') return store.saveImage(bytes, metadata);
    const { duration, resolution, referenceArtifactIds, prompt } = op.input;
    return store.saveVideo(bytes, { ...metadata, duration, resolution, sourceArtifactId: referenceArtifactIds[0], prompt });
  }
  async function run(task) {
    const controller = new AbortController(); active.set(task.id, { controller });
    let attempt;
    try {
      task = repo.start(task.id); attempt = task.attemptId;
      const op = repo.taskOperation(task.id);
      if (task.executor.id === 'workflow') { await workflowBridge.start(task, op, controller.signal); return; }
      const result = await generate(task, op, {
        config: task.executor.settings, signal: controller.signal,
        onDispatch(metadata) {
          controller.signal.throwIfAborted(); repo.dispatch(task.id, attempt);
          if (metadata) repo.progress(task.id, attempt, { metadata: { grokBuild: metadata }, remoteId: metadata.sessionId });
        },
        onProgress(value) {
          const remoteId = value.metadata?.comfyui?.promptId || value.metadata?.grokBuild?.sessionId;
          const data = value.type === 'metadata' ? { metadata: value.metadata, ...(remoteId && { remoteId }) } : { progress: String(value.message || '').slice(0, 1000) };
          repo.progress(task.id, attempt, data);
        },
      });
      // A real completion wins a cancellation race. Save before setting succeeded.
      const retrieval = await store.stageResult(attempt, result.bytes, task.kind === 'video.generate' ? maxGeneratedVideoBytes : undefined);
      repo.progress(task.id, attempt, { retrieval });
      const artifact = await saveResult(task, op, result.bytes, { operationId: op.id });
      repo.finish(task.id, attempt, 'succeeded', { saved: true, inWiki: false }, [artifact]);
    } catch (error) {
      if (attempt) {
        const actual = repo.task(task.id);
        const dispatched = actual.state === 'running' || actual.state === 'unknown';
        const state = error.unknown === false ? 'failed' : dispatched ? 'unknown' : controller.signal.aborted ? 'cancelled' : 'failed';
        repo.finish(task.id, attempt, state, { error: error.message, code: error.code || 'TASK_ERROR', progress: '', saved: false });
      }
    } finally { active.delete(task.id); }
  }
  function schedule() {
    if (closing || !imageConversationsEnabled() && !enabled()) return;
    for (const task of repo.queued()) if (!active.has(task.id) && active.size < 2 && (task.executor.imageConversation || task.kind === 'video.generate' ? imageConversationsEnabled() : enabled())) {
      // A worker may wait inside the shared adapter resource gate; dispatch stays
      // false until the adapter's onDispatch callback, immediately before spawn.
      const promise = run(task); const job = active.get(task.id); if (job) job.promise = promise;
      void promise.finally(() => schedule()).catch(() => {});
    }
  }
  return {
    schedule,
    hasActive: () => active.size > 0 || repo.queued().length > 0 || !!workflowBridge?.hasActive(),
    async qwenParameters() {
      if (closing || !imageConversationsEnabled()) throw agentError('WORKBENCH_DISABLED', '工作台已停用', 409);
      const loaded = await loadQwen(qwenConnection());
      qwenReferenceMapping(loaded);
      return qwenParameterSchema(loaded);
    },
    workflowChain: runId => repo.workflowChain(Number(runId)),
    workflowList: () => workflow.list().filter(value => !value.archivedAt),
    workflowRead: id => workflow.get(Number(id)),
    async submitWorkflow(sessionId, turnId, value, assertLive = () => {}) {
      if (!enabled() || closing || !workflow) throw agentError('WORKBENCH_DISABLED', '工作流工作台尚未启用', 409);
      sessionId = Number(sessionId); turnId = Number(turnId);
      if (sessions.turn(turnId).sessionId !== sessionId) throw agentError('OWNER_MISMATCH', '轮次不属于此会话', 403);
      if (value.operationId !== undefined && !/^[a-f0-9-]{36}$/.test(value.operationId)) throw agentError('INVALID_OPERATION', '无效操作标识');
      const submission = structuredClone({ workflowId: value.workflowId, revision: value.revision, inputs: value.inputs || {} });
      if (!Number.isSafeInteger(submission.workflowId) || !Number.isSafeInteger(submission.revision) || JSON.stringify(submission).length > 128000) throw agentError('INVALID_WORKFLOW_INPUT', '工作流标识、版本或输入无效');
      const previous = value.operationId && repo.findOperation(value.operationId);
      if (previous) { if (previous.sessionId !== sessionId || previous.kind !== 'workflow.submit' || JSON.stringify(previous.input.submission) !== JSON.stringify(submission)) throw agentError('STATE_CONFLICT', '同一操作标识对应不同工作流输入', 409); return previous; }
      const parent = sessions.session(sessionId).data.callChain || {};
      const callChain = workflowCallChain(parent, submission.workflowId, parent.parentTaskId);
      const inputs = structuredClone(submission.inputs), definition = workflow.get(submission.workflowId).definition;
      async function image(ref) {
        if (ref && Object.keys(ref).length === 1 && Number.isSafeInteger(ref.agentArtifactId)) {
          const source = await this.content(ref.agentArtifactId, sessionId);
          if (source.artifact.type !== 'image') throw agentError('INVALID_REFERENCES', '工作流图片输入必须引用图片');
          return workflow.addInputImage(source.bytes, 'agent-reference.png');
        }
        return ref;
      }
      for (const node of definition.nodes.filter(isRuntimeElement)) if (Object.hasOwn(inputs, node.config.parameter)) {
        const type = outputType(node), value = inputs[node.config.parameter];
        if (type === 'image') inputs[node.config.parameter] = await image.call(this, value);
        else if (type === 'list<image>' && Array.isArray(value)) { const refs = []; for (const ref of value) refs.push(await image.call(this, ref)); inputs[node.config.parameter] = refs; }
      }
      const snapshot = await workflow.freezeAgentRun(submission.workflowId, submission.revision, inputs);
      assertLive();
      return repo.submit({ operationId: value.operationId, sessionId, turnId, kind: 'workflow.submit', input: { submission, callChain, name: snapshot.name, maxCalls: snapshot.maxCalls, steps: snapshot.definition.nodes.map(node => ({ name: node.name || node.id, type: node.type })) }, executor: { id: 'workflow', snapshot } });
    },
    operations: sessionId => repo.operations(Number(sessionId)),
    list: sessionId => repo.list(Number(sessionId)),
    get: (id, sessionId) => owner(id, sessionId),
    operation(id, sessionId) { const value = repo.operation(id); if (value.sessionId !== Number(sessionId)) throw agentError('OPERATION_DENIED', '付费操作不属于此会话', 404); return value; },
    submitVideo(artifactId, sessionId, value) {
      if (closing || !imageConversationsEnabled()) throw agentError('WORKBENCH_DISABLED', '工作台已停用', 409);
      const source = repo.artifact(artifactId, sessionId);
      if (source.type !== 'image' || !source.turnId || sessions.session(sessionId).purpose !== 'interactive') throw agentError('INVALID_VIDEO_SOURCE', '请选择工作台对话中的图片结果');
      if (!value || typeof value !== 'object' || Object.keys(value).some(key => !['operationId', 'prompt', 'duration', 'resolution'].includes(key)) ||
          !/^[a-f0-9-]{36}$/.test(value.operationId || '') || !validGrokVideoOptions(value)) throw agentError('INVALID_VIDEO_REQUEST', '请检查视频时长、分辨率和动作提示词');
      const previous = repo.findOperation(value.operationId);
      const executor = previous?.executor || { id: 'grok-build', settings: grokBuildConfig(executionConfig().imageGeneration?.grokBuild) };
      const op = repo.submitConfirmed({ operationId: value.operationId, sessionId, turnId: source.turnId, kind: 'video.generate',
        input: { prompt: value.prompt.trim(), duration: value.duration, resolution: value.resolution, referenceArtifactIds: [source.id] }, executor });
      schedule();
      return op;
    },
    createImageTurnTask(turn, session) {
      const prompt = turn.input.text, referenceArtifactIds = turn.input.artifactIds;
      let op;
      if (['codex-direct', 'antigravity-image', 'comfyui-qwen'].includes(session.engine)) {
        if (closing || !imageConversationsEnabled()) throw agentError('WORKBENCH_DISABLED', '工作台已停用', 409);
        const limit = imageReferenceLimit(session.engine);
        if (referenceArtifactIds.length > limit) throw agentError('INVALID_REFERENCES', `参考图最多 ${limit} 张`);
        if (session.engine === 'comfyui-qwen') {
          if (!referenceArtifactIds.length) throw agentError('INVALID_REFERENCES', 'Qwen 多图参考需要至少 1 张参考图');
          if (prompt.length > 12000) throw agentError('INVALID_IMAGE_REQUEST', '修改要求最多 12000 字');
        }
        for (const id of referenceArtifactIds) if (repo.artifact(id, session.id).type !== 'image') throw agentError('NOT_IMAGE', '生图对话只接受图片附件');
        const config = executionConfig();
        const settings = session.engine === 'codex-direct'
          ? { model: session.data.model, codexHome: config.codexCli.codexHome, reuseLocalAuth: config.codexCli.reuseLocalAuth }
          : session.engine === 'comfyui-qwen' ? qwenConnection() : {};
        op = repo.submit({ sessionId: session.id, turnId: turn.id, kind: referenceArtifactIds.length ? 'image.edit' : 'image.generate',
          input: { prompt, referenceArtifactIds, ...(turn.input.qwenParameters && { qwenParameters: turn.input.qwenParameters }) }, executor: { id: session.engine, imageConversation: true, settings } });
      } else {
        op = this.submit(turn.sessionId, turn.id, { prompt, referenceArtifactIds }, true);
      }
      return repo.decide(op.id, { decision: 'allow', hash: op.hash, requestKey: turn.requestKey }).taskId;
    },
    submit(sessionId, turnId, value, imageConversation = false) {
      if (closing || !(imageConversation ? imageConversationsEnabled() : enabled())) throw agentError('WORKBENCH_DISABLED', '工作台已停用', 409);
      const turn = sessions.turn(Number(turnId));
      if (turn.sessionId !== Number(sessionId)) throw agentError('OWNER_MISMATCH', '轮次不属于此会话', 403);
      if (typeof value.prompt !== 'string' || !value.prompt.trim() || value.prompt.length > 12000 || value.executor && value.executor !== 'grok-build') throw agentError('INVALID_IMAGE_REQUEST', '请输入有效图片需求，目前支持 Grok Build 独立任务');
      if (value.operationId !== undefined && (typeof value.operationId !== 'string' || !/^[a-f0-9-]{36}$/.test(value.operationId))) throw agentError('INVALID_OPERATION', '无效的 operationId');
      const referenceArtifactIds = value.referenceArtifactIds || [];
      if (!Array.isArray(referenceArtifactIds) || referenceArtifactIds.length > 8) throw agentError('INVALID_REFERENCES', '参考图最多 8 张');
      for (const id of referenceArtifactIds) if (repo.artifact(id, Number(sessionId)).type !== 'image') throw agentError('INVALID_REFERENCES', '参考产物必须是图片');
      const aspectRatio = value.aspectRatio || executionConfig().imageGeneration?.grokBuild?.aspectRatio || 'auto';
      if (!grokAspectRatios.includes(aspectRatio)) throw agentError('INVALID_RATIO', '不支持的图片比例');
      const settings = grokBuildConfig(executionConfig().imageGeneration?.grokBuild || { executable: 'grok', model: 'grok-4.6', aspectRatio: 'auto' });
      return repo.submit({ operationId: value.operationId, sessionId: Number(sessionId), turnId: Number(turnId), kind: referenceArtifactIds.length ? 'image.edit' : 'image.generate', input: { prompt: value.prompt, referenceArtifactIds, aspectRatio }, executor: { id: 'grok-build', settings, ...(imageConversation && { imageConversation: true }) } });
    },
    decide(id, sessionId, value) { this.operation(id, sessionId); requestKey(value.requestKey); const result = repo.decide(id, value); schedule(); return result; },
    cancel(id, sessionId, value) { const task = owner(id, sessionId); requestKey(value.requestKey); const result = repo.cancel(task.id, value.revision); active.get(task.id)?.controller.abort(); if (task.executor.id === 'workflow') workflowBridge.cancel(result); return result; },
    expireTurn(turnId) { repo.expireTurn(Number(turnId)); },
    async reconcile(id, sessionId, value) {
      requestKey(value.requestKey); const task = owner(id, sessionId);
      if (task.state === 'succeeded') return task;
      if (task.state !== 'unknown' || !task.attemptId || active.has(task.id)) throw agentError('STATE_CONFLICT', '任务未停止或不处于待核查状态', 409);
      if (task.executor.id === 'workflow') return workflowBridge.reconcile(task);
      let bytes;
      const video = task.kind === 'video.generate';
      try { bytes = await store.stagedResult(task.attemptId, task.data.retrieval, video ? maxGeneratedVideoBytes : undefined); }
      catch (error) {
        if (['codex-direct', 'antigravity-image'].includes(task.executor.id) && error.code === 'ENOENT') throw agentError('RESULT_UNAVAILABLE', '本机没有收到完整图片。仅可取回本机暂存的结果，重新发送会发起新的生图请求。', 409);
        if (error.code !== 'ENOENT') throw error;
        if (task.executor.id === 'comfyui-qwen') {
          const ticket = task.data.metadata?.comfyui;
          const promptId = ticket?.promptId || ticket?.requestedPromptId;
          if (!promptId || !ticket.outputNodeId) throw agentError('RESULT_UNAVAILABLE', '缺少 ComfyUI 任务记录，请在 ComfyUI 中查看队列和历史', 409);
          bytes = (await recoverComfyuiImage(task.executor.settings, promptId, { outputNodeId: ticket.outputNodeId })).bytes;
        } else {
          if (!task.data.metadata?.grokBuildOutput) {
            if (video) throw agentError('RESULT_UNAVAILABLE', '本机还没有可取回的视频文件', 409);
            throw error;
          }
          bytes = await (video ? recoverGrokBuildVideo : recoverGrokBuildImage)(task.data.metadata.grokBuildOutput);
        }
      }
      const artifact = await saveResult(task, repo.taskOperation(task.id), bytes, { reconciled: true });
      return repo.finish(task.id, task.attemptId, 'succeeded', { saved: true, reconciled: true, inWiki: false }, [artifact]);
    },
    reexecute(id, sessionId, value) {
      requestKey(value.requestKey); const task = owner(id, sessionId);
      if (task.executor.imageConversation) throw agentError('NEW_TURN_REQUIRED', '请在生图会话中发送新一轮请求', 409);
      if (!/^[a-f0-9-]{36}$/.test(value.operationId || '')) throw agentError('INVALID_OPERATION', '重试需要新的操作标识');
      const previous = repo.findOperation(value.operationId);
      if (previous) {
        if (previous.sessionId !== task.sessionId || previous.kind !== 'task.retry' || previous.input.taskId !== task.id || previous.input.revision !== value.revision) throw agentError('STATE_CONFLICT', '重试标识对应不同操作', 409);
        return previous;
      }
      if (task.revision !== value.revision || !['unknown', 'failed', 'cancelled'].includes(task.state) || active.has(task.id)) throw agentError('STATE_CONFLICT', '任务状态已变化或仍在执行', 409);
      return repo.submit({ operationId: value.operationId, sessionId: task.sessionId, turnId: task.turnId, kind: 'task.retry', input: { ...repo.taskOperation(task.id).input, taskId: task.id, revision: task.revision }, executor: task.executor });
    },
    artifact: (id, sessionId) => repo.artifact(Number(id), Number(sessionId)),
    imageResults(before = null) {
      if (before !== null && (!Number.isSafeInteger(before) || before < 1)) throw agentError('INVALID_CURSOR', '生图成果分页位置无效');
      return repo.imageResults(before);
    },
    async imageThumbnail(artifact) {
      if (artifact.type !== 'image') throw agentError('NOT_IMAGE', '此产物不是图片');
      return store.thumbnail(await readBytes(artifact));
    },
    openVideo: artifact => store.openVideo(artifact),
    artifacts: id => repo.artifacts(Number(id)),
    withReplyReceipts: turns => repo.withReplyReceipts(turns),
    saveReply(id, sessionId, spaceId) {
      const turn = sessions.turn(id);
      if (turn.sessionId !== sessionId || turn.state !== 'completed') throw agentError('INVALID_REPLY', '请选择本会话已完成的回答', 409);
      const key = `reply:${id}`;
      const receipt = repo.wikiReceipt(key);
      if (receipt) return receipt;
      const body = repo.finalReply(id);
      if (!body.trim()) throw agentError('EMPTY_REPLY', '这一轮没有可保存的回答');
      repo.commitWiki(key, () => ({ element: wiki.create({ body, tags: [], spaceId: wiki.resolveSpaceId(spaceId) }, 'chat') }));
      return repo.wikiReceipt(key);
    },
    async saveToWiki(id, sessionId, spaceId) {
      const artifact = repo.artifact(Number(id), Number(sessionId)), receipt = repo.wikiReceipt(artifact.id);
      if (receipt) return receipt;
      if (artifact.type === 'file') throw agentError('UNSUPPORTED_ARTIFACT', '文件附件请下载原件，或让 Agent 读取后生成文字结果再存入 Wiki');
      const { bytes } = await this.content(artifact.id, sessionId);
      const target = wiki.resolveSpaceId(spaceId);
      const commit = write => repo.commitWiki(artifact.id, write);
      if (artifact.type === 'video') await wiki.importVideo(Readable.from([bytes]), `Agent-${artifact.id}.mp4`, [], false, target, commit, 'chat');
      else if (artifact.type === 'text') commit(() => ({ element: wiki.create({ body: bytes.toString('utf8'), tags: [], spaceId: target }, 'chat') }));
      else await wiki.importImage(bytes, `Agent-${artifact.hash.slice(0, 12)}.${artifact.mimeType.split('/')[1]}`, [], false, target, undefined, commit, 'chat');
      return repo.wikiReceipt(artifact.id);
    },
    async upload(id, bytes, file) {
      const session = sessions.session(Number(id));
      if (closing || !(session.data.imageConversation ? imageConversationsEnabled() : enabled())) throw agentError('WORKBENCH_DISABLED', '工作台已停用', 409);
      return repo.publishArtifact(session.id, file ? await store.saveAttachment(bytes, file) : await store.saveImage(bytes, { source: 'user' }));
    },
    prepareUpload: (bytes, elementId) => store.saveImage(bytes, { source: 'wiki-reference', elementId }),
    publishUpload: (id, value) => repo.publishArtifact(id, value),
    async publishCodexImage(sessionId, turnId, { itemId, bytes }, assertLive) {
      const image = await store.saveImage(bytes, { source: 'codex-imagegen', itemId });
      assertLive();
      return repo.publishTurnImage(sessionId, turnId, image);
    },
    async codexImageReferences(ids, sessionId) {
      const references = [];
      for (const id of ids) {
        const { artifact, bytes } = await thisContent(id, sessionId);
        if (artifact.type !== 'image') throw agentError('NOT_IMAGE', '生图对话只接受图片附件');
        references.push(await store.imageReference(bytes, artifact.mimeType));
      }
      return references;
    },
    async modelImage(id, sessionId, size) { const value = await this.content(id, sessionId); if (value.artifact.type !== 'image') throw agentError('NOT_IMAGE', '此产物不是图片'); return store.previewImage(value.bytes, size); },
    async fileReference(id, sessionId) { return store.fileReference(repo.artifact(Number(id), Number(sessionId))); },
    async promptAttachments(ids, sessionId) {
      const images = [], texts = [], files = [];
      for (const id of ids) {
        const artifact = repo.artifact(Number(id), Number(sessionId));
        if (artifact.type === 'file' || artifact.type === 'video') { files.push(await store.fileReference(artifact)); continue; }
        const value = await this.content(id, sessionId);
        if (value.artifact.type === 'image') images.push(await store.previewImage(value.bytes));
        else texts.push(value.bytes.toString('utf8').slice(0, 64000));
      }
      return { images, files, text: texts.join('\n\n') };
    },
    async inspectStorage() { return { unreferenced: await store.unreferenced(repo.storageKeys()) }; },
    content: thisContent,
    async close() { closing = true; clearInterval(expiryTimer); const jobs = [...active.values()]; for (const job of jobs) job.controller.abort(); await Promise.allSettled(jobs.map(job => job.promise)); await workflowBridge?.close(); },
  };
}
