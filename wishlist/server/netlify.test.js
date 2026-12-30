import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../netlify/functions/api.js';

test('Netlify signup reports configuration failures without crashing', async () => {
  process.env.FIREBASE_PROJECT_ID = 'demo-aura-test';
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '{invalid';
  const response = await handler({
    path: '/api/signup', httpMethod: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'test@example.com' }),
  });
  assert.equal(response.statusCode, 503);
  assert.match(JSON.parse(response.body).error, /Could not save/);
});

test('Netlify accepts rewritten function paths and validates input', async () => {
  const response = await handler({
    path: '/.netlify/functions/api/contact', httpMethod: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(response.statusCode, 400);
});
