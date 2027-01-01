import { useLayoutEffect, useRef, useState } from 'react';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { Button } from '../../ui/Button.jsx';
import { grokVideoDurations, grokVideoResolutions } from '../../../../shared/domain/grokVideo.js';

export default function WorkbenchVideoDialog({ src, initialOptions, onGenerate, onClose }) {
  const [duration, setDuration] = useState(initialOptions?.duration ?? grokVideoDurations[0]);
  const [resolution, setResolution] = useState(initialOptions?.resolution ?? grokVideoResolutions[0]);
  const [prompt, setPrompt] = useState(initialOptions?.prompt ?? '');
  const [submitting, setSubmitting] = useState(false), [error, setError] = useState('');
  const lastRequest = useRef(null), inFlight = useRef(false);
  const promptField = useRef(null);
  useLayoutEffect(() => {
    const field = promptField.current;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true); setError('');
    const options = { prompt: prompt.trim(), duration, resolution }, signature = JSON.stringify(options);
    if (lastRequest.current?.signature !== signature) lastRequest.current = { signature, operationId: crypto.randomUUID() };
    try {
      await onGenerate({ ...options, operationId: lastRequest.current.operationId });
      onClose();
    } catch (failure) { setError(failure.message); }
    finally { inFlight.current = false; setSubmitting(false); }
  }
  return <DialogFrame title="生成视频" closeLabel="关闭视频设置" className="workbench-video-dialog" busy={submitting}
    onClose={onClose} onSubmit={submit} footer={<><Button disabled={submitting} onClick={onClose}>取消</Button><Button type="submit" variant="primary" busy={submitting} busyLabel="正在提交…">开始生成</Button></>}>
      <figure><img src={src} alt="视频首帧" /><figcaption>{initialOptions ? '首帧不变，已有视频会保留。' : '画面比例沿用这张图'}</figcaption></figure>
      <label>动作提示词（可选）<textarea ref={promptField} rows={5} maxLength={12000} value={prompt} disabled={submitting} onChange={event => setPrompt(event.target.value)} placeholder="例如：镜头缓慢拉远，树叶随风摆动" /></label>
      <div className="workbench-video-options">
        <label>时长<select value={duration} disabled={submitting} onChange={event => setDuration(Number(event.target.value))}>{grokVideoDurations.map(seconds => <option value={seconds} key={seconds}>{seconds} 秒</option>)}</select></label>
        <label>分辨率<select value={resolution} disabled={submitting} onChange={event => setResolution(event.target.value)}>{grokVideoResolutions.map(value => <option key={value}>{value}</option>)}</select></label>
      </div>
      <small>使用本机 Grok Build 账号生成，可能消耗账号额度。</small>
      {error && <p role="alert">{error}</p>}
  </DialogFrame>;
}
