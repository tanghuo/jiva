import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactDiagnostic, diagnosticError } from '../../src/shared/runtime/diagnosticRedaction.js';

test('error details and causes remain complete while credentials and signed queries are redacted', () => {
  const error = Object.assign(new Error('真实故障原因\nCookie: secret-cookie\n详情 https://example.test/download?token=private'), { cause: new Error('底层原因'), diagnostic: { error_msg: '完整上游原因', SEID: 'private-id', extra: { token: 'private-token', details: '不能丢失的说明' } } });
  const log = diagnosticError(error);
  assert.match(log.message, /真实故障原因/);
  assert.match(log.stack, /真实故障原因/);
  assert.equal(log.cause.message, '底层原因');
  assert.equal(log.diagnostic.extra.details, '不能丢失的说明');
  assert.doesNotMatch(JSON.stringify(log), /secret-cookie|private-id|private-token|token=private/);
  assert.equal(redactDiagnostic({ message: 'actual-value is not safe' }, ['actual-value']).message, '[REDACTED] is not safe');
});

test('cyclic errors do not prevent recording the original error', () => {
  const error = new Error('original'); error.cause = error;
  assert.equal(diagnosticError(error).message, 'original');
  assert.doesNotThrow(() => JSON.stringify(diagnosticError(error)));
});
