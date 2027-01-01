import { useState } from 'react';
import { ChevronDown, Copy, Pencil, RotateCcw } from 'lucide-react';
import { imageRedrawCounts } from '../../../../shared/domain/agentWorkbench/contracts.js';
import { Button } from '../../ui/Button.jsx';
import Menu from '../../ui/Menu.jsx';
import { GeminiImageHint, ImageEngineSelect, imageEngineOptions } from './WorkbenchImageEngine.jsx';

export default function WorkbenchRedraw({ turn, latest, drawing, busy, generating, disabled, redraw, edit, copy }) {
  const [choice, setChoice] = useState();
  const engine = choice && choice.defaultEngine === drawing.preferredEngine
    ? choice.id : drawing.preferredEngine ?? latest.input.imageEngine ?? drawing.engine;
  const options = imageEngineOptions(drawing.engines, turn.input.artifactIds?.length ?? 0, true);
  const needsLogin = engine === 'antigravity-image' && drawing.account?.authRequired;
  const blocked = disabled || needsLogin || !options.some(option => option.id === engine && !option.disabled);
  const copyInput = () => copy(turn.input.text, turn.input.artifactIds, turn.input.qwenParameters, turn.input.imageEngine, turn.input.iteration);
  return <div className="workbench-redraw" role="group" aria-label="复用本轮输入">
    {generating ? <Button size="sm" variant="ghost" icon={Copy} disabled={busy} onClick={copyInput}>用这组输入新建对话</Button> : <>
      <ImageEngineSelect label="再抽生图引擎" options={options} engine={engine} disabled={disabled}
        onChange={id => setChoice({ id, defaultEngine: drawing.preferredEngine })} />
      <Button size="sm" variant="ghost" icon={RotateCcw} disabled={blocked} onClick={() => redraw(turn, 1, engine)}
        title={turn.input.imageGuide ? '再抽会按所选引擎的参考图上限沿用本轮画面参考' : '用本轮的提示词和参考图在当前对话中再生成一张'}>再抽一张</Button>
      <Menu size="sm" label="选择抽图张数" icon={ChevronDown} disabled={blocked} items={imageRedrawCounts.slice(1).map(count => ({
        label: `再抽 ${count} 张`, disabled: blocked, onSelect: () => redraw(turn, count, engine),
      }))} />
      <Button size="sm" variant="ghost" icon={Pencil} disabled={disabled} onClick={() => edit(turn)}
        title={turn.input.imageGuide ? '只将角色图和可复用提示词填入草稿' : '将这组输入填回当前对话的草稿'}>改一下再抽</Button>
      {copy && <Menu size="sm" label="更多输入操作" icon={ChevronDown} items={[
        { label: '用这组输入新建对话', icon: Copy, disabled: busy, onSelect: copyInput },
      ]} />}
      {needsLogin && <GeminiImageHint account={drawing.account} connect={drawing.connect} busy={busy} />}
    </>}
  </div>;
}
