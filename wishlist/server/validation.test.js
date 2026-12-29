import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmail, signupId } from './validation.js';

test('normalizes email and produces a stable signup ID', () => {
  const first = normalizeEmail('  Person@Example.com ');
  const second = normalizeEmail('person@example.com');
  assert.equal(first, second);
  assert.equal(signupId(first), signupId(second));
  assert.notEqual(signupId(first), signupId('other@example.com'));
});

test('rejects invalid addresses and header injection', () => {
  for (const value of [null, '', 'not-an-email', 'a@b', 'a@example.com\nBcc: other@example.com', 'a,b@example.com', 'a'.repeat(255) + '@example.com']) {
    assert.equal(normalizeEmail(value), null);
  }
});
