import { defaultWorkbenchConnectionConfig } from "../../shared/domain/agentWorkbench/connection.js";
export default function WorkbenchConnectionSettings({ value = defaultWorkbenchConnectionConfig(), codexModel, onCodexModel, locked, onChange }) {
  return <fieldset className="settings-group"><legend>工作台共用文字模型</legend>
    <label>共用文字引擎<select value={value.engine} disabled={locked} onChange={event => onChange({ ...value, engine: event.target.value })}>
      <option value="codex">Codex</option><option value="grok-build">Grok</option>
    </select></label>
    <label>Codex 共用模型<input value={codexModel || ''} disabled={locked} placeholder="留空使用 CLI 默认模型" onChange={event => onCodexModel(event.target.value)} /></label>
    <label>Grok 程序路径<input value={value.grokBuild.executable} disabled={locked} onChange={event => onChange({ ...value, grokBuild: { ...value.grokBuild, executable: event.target.value } })} placeholder="grok" /></label>
    <label>Grok 默认模型<input value={value.grokBuild.model} disabled={locked} onChange={event => onChange({ ...value, grokBuild: { ...value.grokBuild, model: event.target.value } })} /></label>
    <p className="wiki-muted">提示词生成器和选择「跟随工作台」的优化器使用共用文字引擎。使用 Grok 前请先在本机运行 grok login。Codex 共用模型也用于选用 Codex 的自动整理任务。</p>
  </fieldset>;
}
