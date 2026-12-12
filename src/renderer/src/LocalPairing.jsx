import { useEffect, useState } from 'react';
import PageHeader from './ui/PageHeader.jsx';
import { Button } from './ui/Button.jsx';

const access = document.querySelector('meta[name="wiki-access"]')?.content;
const lanGuest = ['read-only', 'lan-edit'].includes(access);
let authentication;
const invalidCode = '配对码无效、已使用或已过期，请重新获取。';
const connectionError = '无法连接本机服务，请确认 Jiva 正在运行，再重试。';
async function authenticate() {
  if (lanGuest) return true;
  const fragment = /^#local-bootstrap=([\w-]+)$/.exec(location.hash);
  if (fragment) {
    // Remove the code before loading the application, including on failed redemption.
    history.replaceState(null, '', location.pathname + location.search);
    const response = await fetch('/api/auth/bootstrap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: fragment[1] }) });
    if (response.ok) return true;
  }
  if ((await fetch('/api/auth/session')).ok) return true;
  if (window.wikiDesktop?.pairLocal) return Boolean((await window.wikiDesktop.pairLocal()).ok);
  if (fragment) throw new Error(invalidCode);
  return false;
}

export default function LocalPairing({ children }) {
  const [ready, setReady] = useState(lanGuest), [checked, setChecked] = useState(lanGuest);
  const [code, setCode] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    function check() {
      const pending = authentication ||= authenticate();
      pending.then(ok => {
        if (live && authentication === pending) { setReady(ok); setChecked(true); setError(''); }
      }, failure => {
        if (live && authentication === pending) { setError(failure.message === invalidCode ? invalidCode : connectionError); setChecked(true); }
      });
    }
    check();
    const onHash = () => {
      if (!location.hash.startsWith('#local-bootstrap=')) return;
      authentication = null; setChecked(false); check();
    };
    window.addEventListener('hashchange', onHash);
    return () => { live = false; window.removeEventListener('hashchange', onHash); };
  }, []);
  if (ready) return children;
  if (!checked) return <main className="local-pairing"><p role="status"><span className="spinner" aria-hidden="true" /> 正在连接本机 Jiva…</p></main>;
  return <main className="local-pairing"><form onSubmit={async event => {
    event.preventDefault(); if (busy || !code.trim()) return;
    setBusy(true); setError('');
    try {
      const input = code.trim();
      const value = input.split('#local-bootstrap=').at(-1);
      const response = await fetch('/api/auth/bootstrap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: value }) });
      if (!response.ok) throw new Error(response.status >= 500 ? connectionError : invalidCode);
      authentication = Promise.resolve(true); setCode(''); setReady(true);
    } catch (failure) { setError(failure.message === invalidCode ? invalidCode : connectionError); } finally { setBusy(false); }
  }}>
    <img src="./brand/jiva-small.svg" width="44" height="44" alt="" />
    <PageHeader title="连接本机 Jiva" subtitle={<>使用本机启动器打开，或在本机运行 <code>jiva pair</code> 获取一次性配对链接。</>} />
    <label>一次性配对码或链接<input value={code} disabled={busy} onChange={event => { setCode(event.target.value); setError(''); }} aria-invalid={error === invalidCode || undefined} aria-describedby={error ? 'pairing-error' : undefined} placeholder="粘贴配对码或完整链接" autoComplete="off" spellCheck={false} required /></label>
    {error && <p id="pairing-error" role="alert">{error}</p>}
    <Button variant="primary" type="submit" busy={busy} busyLabel="正在连接…" disabled={!code.trim()} title={!code.trim() ? '请先填写一次性配对码或链接' : undefined}>连接</Button>
  </form></main>;
}
