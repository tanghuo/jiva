import { useEffect, useId, useState } from 'react';
import { request } from '../../api.js';
import useWorkbenchModels, { promptRefinerOptions } from './useWorkbenchModels.js';

const engineNames = { 'codex-cli': 'Codex', 'grok-build': 'Grok' };

export default function WorkbenchSettings({ active, disabled, onDirtyChange, registerSave, onConnections }) {
  const [status, setStatus] = useState(null), [edits, setEdits] = useState({});
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const listId = useId();
  useEffect(() => {
    const reload = event => { if (!event.detail && active) setAttempt(value => value + 1); };
    window.addEventListener('jiva-workbench-settings-changed', reload);
    return () => window.removeEventListener('jiva-workbench-settings-changed', reload);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    request('/api/agent/status', { signal: controller.signal }).then(next => {
      if (!controller.signal.aborted) { setStatus(next); setError(''); }
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [active, attempt]);

  const enabled = edits.agentWorkbenchEnabled ?? status?.agentWorkbenchEnabled;
  const chosen = 'promptRefinerDefault' in edits ? edits.promptRefinerDefault : status?.promptRefinerOverride;
  const inherited = status?.workbenchTextModel;
  const engines = (status?.engines || []).filter(engine => engine.id in engineNames);
  const { catalog, load } = useWorkbenchModels(engines.filter(engine => engine.id === chosen?.engine), active, status?.separateRefinerCli);
  const modelList = catalog[chosen?.engine];
  const patch = {};
  if (status && enabled !== status.agentWorkbenchEnabled) patch.agentWorkbenchEnabled = enabled;
  if (status && (chosen?.engine !== status.promptRefinerOverride?.engine || chosen?.model !== status.promptRefinerOverride?.model))
    patch.promptRefinerDefault = chosen;
  const dirty = Object.keys(patch).length > 0;
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  function edit(value) { setEdits(previous => ({ ...previous, ...value })); setError(''); }
  async function save() {
    try {
      const next = await request('/api/agent/settings', { method: 'PUT', body: JSON.stringify(patch) });
      setStatus(next); setEdits({}); setError('');
      window.dispatchEvent(new CustomEvent('jiva-workbench-settings-changed', { detail: next }));
      return true;
    } catch (failure) { setError(failure.message); return false; }
  }
  useEffect(() => { registerSave(dirty ? { save, discard: () => { setEdits({}); setError(''); } } : null); });
  useEffect(() => () => registerSave(null), [registerSave]);

  return <section className="settings-section" aria-label="工作台与提示词">
    <header className="settings-section-header"><h3>工作台与提示词</h3></header>
    {status ? <div className="wiki-form-fields">
      <label className="settings-toggle-row"><span>启用 Agent 工作台</span><input type="checkbox" checked={enabled} disabled={disabled}
        onChange={event => edit({ agentWorkbenchEnabled: event.target.checked })} /></label>
      <fieldset className="settings-group"><legend>生图提示词优化</legend>
        <label>默认文字引擎<select value={chosen?.engine || ''} disabled={disabled} onChange={event => {
          const engine = event.target.value;
          edit({ promptRefinerDefault: engine ? { engine, model: engines.find(item => item.id === engine)?.model || '' } : null });
        }}>
          <option value="">跟随工作台 · {inherited?.model || engineNames[inherited?.engine]}</option>
          {engines.map(({ id }) => <option key={id} value={id}>{engineNames[id]}</option>)}
          {chosen && !engines.some(item => item.id === chosen.engine) && <option value={chosen.engine}>{engineNames[chosen.engine] || chosen.engine}</option>}
        </select></label>
        {chosen && <><label>默认优化模型<input value={chosen.model} list={listId} maxLength={120} disabled={disabled}
          placeholder="选择或输入模型 ID，留空沿用该引擎配置" onChange={event => edit({ promptRefinerDefault: { engine: chosen.engine, model: event.target.value } })} /></label>
          <datalist id={listId}>{Array.from(promptRefinerOptions(chosen.engine, modelList?.models), ([id, label]) =>
            <option key={id} value={id}>{label}</option>)}</datalist></>}
        {modelList?.error && <p className="wiki-muted">模型列表读取失败，可直接填写模型 ID。 <button type="button" className="text-button" disabled={disabled} onClick={() => load(chosen.engine, true)}>重试读取模型</button></p>}
        <p className="wiki-muted">生图输入框的「优化模型」选「默认」时使用这里的配置。单独选过的模型优先。</p>
        <button type="button" className="text-button" disabled={disabled} onClick={onConnections}>设置工作台共用文字模型</button>
      </fieldset>
    </div> : !error && <p role="status">正在读取工作台设置…</p>}
    {error && <p role="alert" className="wiki-error">{error} {!status && <button type="button" onClick={() => setAttempt(value => value + 1)}>重新读取设置</button>}</p>}
  </section>;
}
