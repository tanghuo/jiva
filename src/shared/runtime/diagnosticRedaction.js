const sensitiveKey = /^(?:cookie|set-cookie|authorization|proxy-authorization|credential|credentials|password|passwd|token|access_token|refresh_token|sign|signature|secret|UID|CID|SEID)$/i;

export function redactDiagnostic(value, secrets = [], seen = new WeakSet()) {
  if (typeof value === 'string') {
    let text = value;
    for (const secret of secrets.filter(s => typeof s === 'string' && s.length >= 3).sort((a, b) => b.length - a.length)) text = text.split(secret).join('[REDACTED]');
    return text
      .replace(/\b(?:Cookie|Set-Cookie|Authorization|Proxy-Authorization)\s*:[^\r\n]*/gi, match => `${match.split(':')[0]}: [REDACTED]`)
      .replace(/\b(UID|CID|SEID|access_token|refresh_token|token|password|signature|secret)\s*[=:]\s*[^\s;,"'<>]+/gi, '$1=[REDACTED]')
      .replace(/https?:\/\/[^\s"'<>]+/gi, match => {
        try { const u = new URL(match); u.username = ''; u.password = ''; if (u.search) u.search = '?[REDACTED]'; u.hash = ''; return u.href; } catch { return match; }
      });
  }
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map(item => redactDiagnostic(item, secrets, seen));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sensitiveKey.test(key) ? '[REDACTED]' : redactDiagnostic(item, secrets, seen)]));
  } finally { seen.delete(value); }
}

export function diagnosticError(error, seen = new WeakSet()) {
  if (!error || typeof error !== 'object') return { message: redactDiagnostic(String(error)) };
  if (seen.has(error)) return { message: '[Circular error cause]' };
  seen.add(error);
  const detail = { name: error.name, message: error.message, stack: error.stack, ...error };
  if (error.cause) detail.cause = diagnosticError(error.cause, seen);
  if (error instanceof AggregateError) detail.errors = error.errors.map(e => diagnosticError(e, seen));
  return redactDiagnostic(detail);
}
