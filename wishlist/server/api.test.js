import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('API rejects invalid input and unapproved origins without contacting external services', async (t) => {
  const env = { ...process.env, PORT: '0', FIREBASE_PROJECT_ID: 'demo-aura-test' };
  for (const key of ['GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'SMTP_URL', 'WEBSITE_ORIGIN', 'TRUST_PROXY']) delete env[key];
  const child = spawn(process.execPath, ['index.js'], { cwd: new URL('.', import.meta.url), env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const port = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Server did not start')), 15000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/listening on port (\d+)/);
      if (match) { clearTimeout(timer); resolve(Number(match[1])); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Server exited: ${code}`)); });
  });
  const post = (path, body, origin) => fetch(`http://127.0.0.1:${port}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify(body),
  });
  assert.equal((await post('signup', { email: 'invalid' })).status, 400);
  assert.equal((await post('contact', { email: 'a@example.com', message: '' })).status, 400);
  assert.equal((await post('signup', { email: 'a@example.com' }, 'https://untrusted.example')).status, 403);
  assert.equal((await post('missing', {})).status, 404);
});
