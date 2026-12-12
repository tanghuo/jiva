import { useRef } from 'react';
import { ArrowUp, ListChecks, NotebookPen, Paperclip, Plus, TextSearch } from 'lucide-react';
import WorkbenchModelPicker from './WorkbenchModelPicker.jsx';
import WorkbenchProjectPicker from './WorkbenchProjectPicker.jsx';
import WorkbenchApprovalPicker from './WorkbenchApprovalPicker.jsx';
import WorkbenchLibraryPicker from './WorkbenchLibraryPicker.jsx';
import { usesImageTask } from '../../../../shared/domain/agentWorkbench/contracts.js';
import useWorkbenchTextarea from './useWorkbenchTextarea.js';
import { maxWorkbenchAttachments, maxImageConversationReferences, imageReferenceLimit, attachmentEvents, attachmentKind } from './workbenchAttachments.js';
import { Button } from '../../ui/Button.jsx';
import { Segmented } from '../../ui/Tabs.jsx';
import Landscape from '../../ui/Landscape.jsx';
import { clipboardMedia } from '../../contentDrafts.js';
import WorkbenchReferenceImage from './WorkbenchReferenceImage.jsx';
import WorkbenchImageEngine from './WorkbenchImageEngine.jsx';

const starters = [
  { icon: TextSearch, label: '提炼要点', prompt: '请提炼以下资料的核心观点，列出关键证据和仍需核实的地方。\n\n' },
  { icon: NotebookPen, label: '润色文字', prompt: '请保留原意和我的语气，精简下面这段文字，让表达更清楚。\n\n' },
  { icon: ListChecks, label: '拆解任务', prompt: '请把下面的目标拆成可执行的步骤，标明优先级和每一步的完成标准。\n\n' },
];

export function FirstContent({ onAdd, busy }) {
  if (!onAdd) return null;
  return <button type="button" className="workbench-first-content" disabled={busy}
    title="点击添加，或将文件拖入、粘贴到这里" onClick={() => onAdd({})}
    onPaste={event => {
      const files = clipboardMedia(event.clipboardData), text = event.clipboardData.getData('text/plain');
      if (files.length || text) { event.preventDefault(); onAdd({ files, text }); }
    }}
    onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault();
      const entries = Array.from(event.dataTransfer.items || []).map(item => item.webkitGetAsEntry?.()).filter(Boolean);
      onAdd({ files: [...event.dataTransfer.files], directories: entries.some(item => item.isDirectory) ? entries : [], text: event.dataTransfer.getData('text/plain') });
    }}><Plus size={16} />添加第一份资料</button>;
}

export default function WorkbenchStart({ parameterControl, refinerModels, mixerMemory, firstContent, spaceId, addLibraryImages, imageConversation, imageEngine, imageEngines, selectImageEngine, settings, change, projects, engines, models, modelState, retryModels, text, setText, busy, create, createProject, selectEngine, loadModels, connectAntigravity, files, addFiles, removeFile }) {
  const { kind, projectId, projectName, engine, model, effort, nativeReadAccepted } = settings;
  const form = useRef(null), fileInput = useRef(null);
  const { ref: textarea, element } = useWorkbenchTextarea(text);
  const qwen = imageConversation && imageEngine === 'comfyui-qwen';
  const ready = !busy && text.trim() && (imageConversation || model) && (!qwen || files.length > 0);
  const attachmentLimit = imageConversation ? imageReferenceLimit(imageEngine) : maxWorkbenchAttachments;
  const sendLabel = imageConversation && usesImageTask(imageEngine) ? (qwen || files.length ? '修改图片' : '生成图片') : '发送';
  const needsModel = !imageConversation && !model;
  const modelHint = modelState?.loading ? '正在读取模型…' : modelState?.error ? '模型暂不可用，打开模型菜单可重试或切换引擎。' : '请选择模型后发送。';
  const attachmentLabel = imageConversation ? '添加参考图' : '添加附件';
  function submit(event) {
    event.preventDefault();
    if (!ready) return;
    create({ trusted: true, nativeReadAccepted: ['codex-cli', 'antigravity-acp'].includes(engine) });
  }
  return <div className={imageConversation ? 'workbench-start workbench-image-start' : 'workbench-start'}>
    <div className="workbench-welcome">
      <h2>{imageConversation ? '想生成什么图片？' : '今天想完成什么？'}</h2>
      {!imageConversation && <Landscape />}
    </div>
    <form ref={form} className="workbench-launcher" onSubmit={submit} {...attachmentEvents(addFiles)}>
      {!!files.length && <div className="workbench-pending-images">{files.map(attachment => {
        const isImage = Boolean(attachment.original) || attachmentKind(attachment.file) === 'image';
        const name = attachment.file?.name || attachment.name || `参考图 ${attachment.imageId ?? attachment.artifactId}`;
        return <button type="button" className={isImage ? 'workbench-image-chip' : 'workbench-file-chip'} key={attachment.key}
          aria-label={isImage ? '移除参考图' : `移除附件 ${name}`} title={name} disabled={busy} onClick={() => removeFile(attachment.key)}>
          {isImage ? <WorkbenchReferenceImage reference={attachment} alt={name} /> : <span>{name}</span>}
          <span className="workbench-image-remove" aria-hidden="true">×</span>
        </button>;
      })}</div>}
      <textarea ref={textarea} aria-label="任务内容" placeholder={imageConversation ? '描述你想生成或修改的图片…' : '描述任务，也可拖入或粘贴图片、代码、TXT、PDF…'} value={text} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (ready) form.current.requestSubmit(); } }} rows={3} disabled={busy} autoFocus />
      <div className="workbench-launcher-toolbar">
        <button type="button" className="icon-only" aria-label={attachmentLabel} title={imageConversation ? attachmentLabel : '添加图片、文本、代码或 PDF'} disabled={busy || files.length >= attachmentLimit} onClick={() => fileInput.current?.click()}>{imageConversation ? <Plus size={19} /> : <Paperclip size={18} />}</button>
        <input ref={fileInput} aria-label="选择附件文件" hidden type="file" multiple accept={imageConversation ? 'image/png,image/jpeg,image/webp' : undefined} disabled={busy || files.length >= attachmentLimit} onChange={event => { const files = [...event.target.files]; event.target.value = ''; if (files.length) addFiles(files); }} />
        {imageConversation && <Segmented className="workbench-image-engines" label="生图引擎" value={imageEngine} onChange={selectImageEngine}
          disabled={busy} items={imageEngines.map(engine => {
            const limit = imageReferenceLimit(engine.id);
            const disabled = files.length > limit;
            return { value: engine.id, label: <WorkbenchImageEngine engine={engine.id} label={engine.label} compact />, ariaLabel: engine.label, disabled, title: disabled ? `${engine.label} 最多支持 ${limit} 张参考图` : engine.label };
          })} />}
        {qwen && parameterControl}
        {!imageConversation && <>
          <WorkbenchProjectPicker projects={projects} kind={kind} projectId={projectId} projectName={projectName} busy={busy} engine={engine} nativeReadAccepted={nativeReadAccepted} onAcceptNative={value => change({ nativeReadAccepted: value })} onSelect={project => change({ kind: 'project', projectId: project.id, projectPath: project.path, projectName: project.name })} onClear={() => change({ kind: 'scratch', projectId: null, projectPath: '', projectName: '' })} onCreate={createProject} />
          <WorkbenchModelPicker engine={engine} model={model} effort={effort} engines={engines} models={models} modelState={modelState} retryModels={retryModels} busy={busy} change={change} selectEngine={selectEngine} loadModels={loadModels} connectAntigravity={connectAntigravity} />
          <WorkbenchApprovalPicker mode={settings.approvalMode} engine={engine} disabled={busy} onChange={approvalMode => change({ approvalMode })} />
        </>}
        <Button variant="primary" type="submit" aria-label={sendLabel} title={qwen && !files.length ? '先添加参考图' : !text.trim() ? '先填写任务内容' : needsModel ? modelHint : sendLabel} disabled={!ready} className="icon-only workbench-launch-send"><ArrowUp size={19} /></Button>
      </div>
    </form>
    {imageConversation && <aside className="workbench-start-library" aria-label="生图素材">
      <WorkbenchLibraryPicker key={spaceId} spaceId={spaceId} textarea={element} draft={text} setText={setText} disabled={busy}
        references={files} refinerModels={refinerModels} mixerMemory={mixerMemory} remaining={attachmentLimit - files.length} attachedIds={files.map(item => item.imageId)} onImages={addLibraryImages} />
    </aside>}
    {!imageConversation && <div className="workbench-start-actions">
      {!text ? <div className="workbench-starters" role="group" aria-label="填入任务示例">
        {starters.map(({ icon: Icon, label, prompt }) => <button key={label} type="button" disabled={busy}
          title={prompt.trim()} onClick={() => {
            setText(prompt);
            element.current?.focus();
          }}><Icon size={15} aria-hidden="true" />{label}</button>)}
      </div> : <span className="workbench-send-hint">Enter 发送 · Shift + Enter 换行</span>}
      <FirstContent onAdd={firstContent} busy={busy} />
    </div>}
    {needsModel && text.trim() && <p className="workbench-muted" role="status">{modelHint}</p>}
    {qwen && <p className="workbench-muted">添加 1–6 张参考图，按顺序用 &lt;image1&gt;、&lt;image2&gt; 指定每张图的用途。由 ComfyUI 生成。</p>}
    {imageConversation && imageEngine === 'codex-direct' && <p className="workbench-muted">直接使用 Codex 的 ChatGPT 登录和额度。每轮只发送当前描述和最多 {maxImageConversationReferences} 张参考图，生成结果会成为下一轮的参考图。</p>}
    {!imageConversation && engine === 'codex-cli' && <p className="workbench-muted">发送即确认使用 Codex 原生文件访问：可读取工作目录以外的文件。所选审批模式从这一轮生效，网络访问保持关闭。</p>}
    {!imageConversation && engine === 'antigravity-acp' && <p className="workbench-muted">发送即确认使用 Antigravity 已有配置、插件和工具；它以当前用户权限访问文件和执行命令，原生请求在此审批，工作目录不构成系统沙箱。</p>}
  </div>;
}
