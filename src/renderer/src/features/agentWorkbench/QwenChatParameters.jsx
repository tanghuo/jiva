import { useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { request } from '../../api.js';
import { DialogFrame } from '../../ui/ConfirmDialog.jsx';
import { Button } from '../../ui/Button.jsx';
import { WorkflowParameter } from '../modelAdapters/ComfyuiConfiguration.jsx';
import { validateQwenParameters } from '../../../../shared/domain/workflow/qwenChatParameters.js';

function SizeFields({ schema, value, onChange }) {
  const mode = schema.modes.find(m => m.name === value?.mode);
  function choose(name) {
    const choice = schema.modes.find(item => item.name === name);
    if (!choice) return onChange(undefined);
    const next = { mode: name };
    if (choice.sizes) next.preset = choice.default || choice.sizes[0];
    if (choice.width) { next.width = choice.width.default; next.height = choice.height.default; }
    onChange(next);
  }
  return <section className="comfyui-section"><h3>输出尺寸</h3><div className="comfyui-parameter-grid">
    <label>画幅<select aria-label="画幅" value={value?.mode || ''} onChange={e => choose(e.target.value)}>
      <option value="">工作流默认（{schema.current}）</option>
      {schema.modes.map(m => <option key={m.name}>{m.name}</option>)}
    </select></label>
    {mode?.sizes && <label>分辨率<select aria-label="分辨率" value={value.preset} onChange={e => onChange({ ...value, preset: e.target.value })}>
      {mode.sizes.map(s => <option key={s}>{s}</option>)}</select></label>}
    {mode?.width && ['width', 'height'].map(k => <WorkflowParameter key={k} field={{ ...mode[k], input: k, type: 'INT', label: k === 'width' ? '宽度' : '高度' }}
      value={value[k]} onChange={v => onChange({ ...value, [k]: v })} />)}
  </div></section>;
}

function Editor({ initial, apply, close }) {
  const [edits, setEdits] = useState(initial || {}), [schema, setSchema] = useState(null);
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [reset, setReset] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request('/api/agent/engines/comfyui-qwen/parameters', { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setSchema(data); })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [attempt]);
  function change(key, value) {
    setError('');
    setEdits(current => {
      const next = { ...current };
      if (value === undefined) delete next[key]; else next[key] = value;
      return next;
    });
  }
  function save(event) {
    const bad = event.currentTarget.closest('dialog').querySelector('[aria-invalid="true"]');
    if (bad) { bad.focus(); setError('请检查标记的数值。'); return; }
    try { validateQwenParameters(schema, edits); apply(edits); close(); }
    catch (failure) { setError(failure.message); }
  }
  return <DialogFrame bare title="Qwen 生图参数" onClose={close} closeLabel="关闭生图参数" onKeyDown={event => event.stopPropagation()}
    className="comfyui-dialog" headerClassName="comfyui-dialog-header" footerClassName="comfyui-dialog-footer"
    footer={<>{schema && <button type="button" onClick={() => { setEdits({}); setReset(n => n + 1); setError(''); }}>恢复工作流默认</button>}
      <button type="button" onClick={close}>取消</button><Button variant="primary" disabled={!schema} onClick={save}>应用参数</Button></>}>
    <div className="comfyui-dialog-body">
      {error && <p role="alert">{error} {!schema && <button type="button" onClick={() => setAttempt(n => n + 1)}>重新读取</button>}</p>}
      {!schema && !error && <p role="status">正在读取 ComfyUI 工作流参数…</p>}
      {schema && <div key={reset} className="qwen-chat-parameters">
        {schema.size && <SizeFields schema={schema.size} value={edits.size} onChange={v => change('size', v)} />}
        {[...new Set(['采样', '参考图与提示词', ...schema.fields.map(f => f.group)])].filter(group => schema.fields.some(f => f.group === group)).map(group => <section key={group} className="comfyui-section"><h3>{group}</h3><div className="comfyui-parameter-grid">
          {schema.fields.filter(f => f.group === group).map(f => {
            const mode = f.input === 'seed' && schema.fields.find(field => field.seedMode && field.nodeId === f.nodeId);
            const random = mode && (edits[mode.key] ?? mode.value) !== 'fixed';
            return <WorkflowParameter key={f.key} field={f} displayLabel={f.label} optionLabels={f.seedMode ? { fixed: '固定', randomize: '每次随机' } : undefined}
              disabledReason={random ? '选择固定种子后可编辑' : ''} value={edits[f.key] ?? f.value}
              onChange={v => change(f.key, v === f.value ? undefined : v)} />;
          })}
        </div></section>)}
      </div>}
    </div>
  </DialogFrame>;
}

export default function QwenChatParameters({ value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const count = Object.keys(value || {}).length;
  return <><Button type="button" size="sm" variant="ghost" icon={SlidersHorizontal} aria-label="生图参数" disabled={disabled} onClick={() => setOpen(true)}>
    生图参数{count ? ` · ${count}` : ''}</Button>
    {open && <Editor initial={value} apply={onChange} close={() => setOpen(false)} />}
  </>;
}
