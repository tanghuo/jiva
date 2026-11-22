import { useLayoutEffect, useRef } from 'react';
import { ArrowUp, Plus } from 'lucide-react';
import WorkbenchModelPicker from './WorkbenchModelPicker.jsx';
import WorkbenchProjectPicker from './WorkbenchProjectPicker.jsx';
import WorkbenchApprovalPicker from './WorkbenchApprovalPicker.jsx';
import WorkbenchLibraryPicker from './WorkbenchLibraryPicker.jsx';
import { usesImageTask } from '../../../../shared/domain/agentWorkbench/contracts.js';
import useWorkbenchTextarea from './useWorkbenchTextarea.js';
import { maxWorkbenchAttachments, maxImageConversationReferences, attachmentEvents, attachmentKind } from './workbenchAttachments.js';
import { Button } from '../../ui/Button.jsx';
import { Segmented } from '../../ui/Tabs.jsx';
import { apiUrl } from '../../api.js';

function PendingImage({ file }) {
  const image = useRef(null);
  useLayoutEffect(() => {
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img ref={image} alt="" />;
}

export default function WorkbenchStart({ spaceId, addLibraryImages, imageConversation, imageEngine, imageEngines, selectImageEngine, settings, change, projects, engines, models, modelState, retryModels, text, setText, busy, create, createProject, selectEngine, loadModels, connectAntigravity, files, addFiles, removeFile }) {
  const { kind, projectId, projectName, engine, model, effort, nativeReadAccepted } = settings;
  const form = useRef(null), fileInput = useRef(null);
  const { ref: textarea, element } = useWorkbenchTextarea(text);
  const ready = !busy && text.trim() && (imageConversation || model);
  const attachmentLimit = imageConversation && imageEngine !== 'grok-build' ? maxImageConversationReferences : maxWorkbenchAttachments;
  const sendLabel = imageConversation && usesImageTask(imageEngine) ? (files.length ? '修改图片' : '生成图片') : '发送';
  const attachmentLabel = imageConversation ? '添加参考图' : '添加附件';
  function submit(event) {
    event.preventDefault();
    if (!ready) return;
    create({ trusted: true, nativeReadAccepted: ['codex-cli', 'antigravity-acp'].includes(engine) });
  }
  return <div className="workbench-start">
    <div className="workbench-welcome"><h2>{imageConversation ? '想生成什么图片？' : '今天想完成什么？'}</h2></div>
    <form ref={form} className="workbench-launcher" onSubmit={submit} {...attachmentEvents(addFiles)}>
      {!!files.length && <div className="workbench-pending-images">{files.map(attachment => {
        const isImage = Boolean(attachment.original) || attachmentKind(attachment.file) === 'image';
        const name = attachment.file?.name || attachment.name || `参考图 ${attachment.imageId ?? attachment.artifactId}`;
        return <button type="button" className={isImage ? 'workbench-image-chip' : 'workbench-file-chip'} key={attachment.key}
          aria-label={isImage ? '移除参考图' : `移除附件 ${name}`} title={name} disabled={busy} onClick={() => removeFile(attachment.key)}>
          {attachment.original ? <img src={apiUrl(attachment.thumbnail || attachment.original)} alt={name} /> : isImage ? <PendingImage file={attachment.file} /> : <span>{name}</span>}
          <span className="workbench-image-remove" aria-hidden="true">×</span>
        </button>;
      })}</div>}
      <textarea ref={textarea} aria-label="任务内容" placeholder={imageConversation ? '描述你想生成或修改的图片…' : '描述任务，也可拖入或粘贴图片、代码、TXT、PDF…'} value={text} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (ready) form.current.requestSubmit(); } }} rows={3} disabled={busy} autoFocus />
      {imageConversation && <WorkbenchLibraryPicker key={spaceId} spaceId={spaceId} textarea={element} setText={setText} disabled={busy}
        remaining={attachmentLimit - files.length} attachedIds={files.map(item => item.imageId)} onImages={addLibraryImages} />}
      <div className="workbench-launcher-toolbar">
        <button type="button" className="icon-only" aria-label={attachmentLabel} title={imageConversation ? attachmentLabel : '添加图片、文本、代码或 PDF'} disabled={busy || files.length >= attachmentLimit} onClick={() => fileInput.current?.click()}><Plus size={19} /></button>
        <input ref={fileInput} aria-label="选择附件文件" hidden type="file" multiple accept={imageConversation ? 'image/png,image/jpeg,image/webp' : undefined} disabled={busy || files.length >= attachmentLimit} onChange={event => { const files = [...event.target.files]; event.target.value = ''; if (files.length) addFiles(files); }} />
        {imageConversation && <Segmented className="workbench-image-engines" label="生图引擎" value={imageEngine} onChange={selectImageEngine}
          disabled={busy} items={imageEngines.map(engine => {
            const disabled = engine.id !== 'grok-build' && files.length > maxImageConversationReferences;
            return { value: engine.id, label: engine.label, disabled, title: disabled ? `${engine.label} 最多支持 ${maxImageConversationReferences} 张参考图` : undefined };
          })} />}
        {!imageConversation && <>
          <WorkbenchProjectPicker projects={projects} kind={kind} projectId={projectId} projectName={projectName} busy={busy} engine={engine} nativeReadAccepted={nativeReadAccepted} onAcceptNative={value => change({ nativeReadAccepted: value })} onSelect={project => change({ kind: 'project', projectId: project.id, projectPath: project.path, projectName: project.name })} onClear={() => change({ kind: 'scratch', projectId: null, projectPath: '', projectName: '' })} onCreate={createProject} />
          <WorkbenchModelPicker engine={engine} model={model} effort={effort} engines={engines} models={models} modelState={modelState} retryModels={retryModels} busy={busy} change={change} selectEngine={selectEngine} loadModels={loadModels} connectAntigravity={connectAntigravity} />
          <WorkbenchApprovalPicker mode={settings.approvalMode} engine={engine} disabled={busy} onChange={approvalMode => change({ approvalMode })} />
        </>}
        <Button variant="primary" type="submit" aria-label={sendLabel} title={sendLabel} disabled={!ready} className="icon-only workbench-launch-send"><ArrowUp size={19} /></Button>
      </div>
    </form>
    {imageConversation && imageEngine === 'codex-direct' && <p className="workbench-muted">直接使用 Codex 的 ChatGPT 登录和额度。每轮只发送当前描述和最多 {maxImageConversationReferences} 张参考图，生成结果会成为下一轮的参考图。</p>}
    {!imageConversation && engine === 'codex-cli' && <p className="workbench-muted">发送即确认使用 Codex 原生文件访问：可读取工作目录以外的文件。所选审批模式从这一轮生效，网络访问保持关闭。</p>}
    {!imageConversation && engine === 'antigravity-acp' && <p className="workbench-muted">发送即确认使用 Antigravity 已有配置、插件和工具；它以当前用户权限访问文件和执行命令，原生请求在此审批，工作目录不构成系统沙箱。</p>}
  </div>;
}
