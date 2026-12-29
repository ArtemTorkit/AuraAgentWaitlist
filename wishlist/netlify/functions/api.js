import { submitSignup, submitContact } from '../../server/index.js';

const limits = new Map();
const windowMs = 15 * 60 * 1000;
const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  body: JSON.stringify(body),
});

export async function handler(event) {
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([key, value]) => [key.toLowerCase(), value]));
  const path = event.path.replace(/^\/\.netlify\/functions\/api(?=\/|$)/, '/api');
  const action = path === '/api/signup' ? 'signup' : path === '/api/contact' ? 'contact' : null;
  if (!action) return json(404, { error: 'Endpoint not found.' });
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] || '')) return json(415, { error: 'Expected JSON.' });
  if (headers.origin) {
    let allowed = false;
    try {
      const origin = new URL(headers.origin);
      allowed = ['https:', 'http:'].includes(origin.protocol) &&
        (origin.host === headers.host || headers.origin === process.env.WEBSITE_ORIGIN?.replace(/\/$/, ''));
    } catch { /* Reject malformed origins. */ }
    if (!allowed) return json(403, { error: 'Origin not allowed.' });
  }
  const now = Date.now();
  for (const [key, entry] of limits) if (entry.expires <= now) limits.delete(key);
  const key = `${action}:${headers['x-nf-client-connection-ip'] || 'unknown'}`;
  let entry = limits.get(key);
  if (!entry) {
    if (limits.size >= 10000) return json(503, { error: 'Please try again later.' });
    entry = { count: 0, expires: now + windowMs };
    limits.set(key, entry);
  }
  if (++entry.count > (action === 'signup' ? 20 : 5)) return json(429, { error: 'Too many requests. Please try again later.' });
  const raw = Buffer.from(event.body || '', event.isBase64Encoded ? 'base64' : 'utf8');
  if (raw.length > 16384) return json(413, { error: 'Request too large.' });
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return json(400, { error: 'Invalid request.' }); }
  let statusCode = 200;
  const response = {
    status(code) { statusCode = code; return this; },
    json(value) { return json(statusCode, value); },
  };
  try {
    return action === 'signup' ? await submitSignup({ body }, response, true) : await submitContact({ body }, response);
  } catch (error) {
    console.error('Aura API failed:', error.code || 'unknown');
    return json(503, { error: 'Please try again later.' });
  }
}
