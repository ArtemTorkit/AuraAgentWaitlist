import express from 'express';
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';
import nodemailer from 'nodemailer';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { normalizeEmail, signupId } from './validation.js';
import { signupConfirmationContent } from './signupEmail.js';

let db;
function configError(message) {
  return Object.assign(new Error(message), { code: 'AURA_CONFIG' });
}
function getDb(requireServiceAccount = false) {
  if (db) return db;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw configError('Set FIREBASE_PROJECT_ID on the server.');
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON && process.env.GOOGLE_APPLICATION_CREDENTIALS &&
      !existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
    throw configError('GOOGLE_APPLICATION_CREDENTIALS points to a missing file.');
  }
  let credential;
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try { credential = cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)); }
    catch { throw configError('FIREBASE_SERVICE_ACCOUNT_JSON must contain a valid service-account JSON key.'); }
  } else {
    if (requireServiceAccount || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY === 'true') {
      throw configError('Set FIREBASE_SERVICE_ACCOUNT_JSON for Netlify Functions.');
    }
    credential = applicationDefault();
  }
  initializeApp({ credential, projectId });
  db = getFirestore();
  return db;
}

const app = express();
app.disable('x-powered-by');
// Enable only when deployed behind exactly this many trusted proxy hops.
if (process.env.TRUST_PROXY) {
  const hops = Number(process.env.TRUST_PROXY);
  if (!Number.isInteger(hops) || hops < 1 || hops > 5) throw new Error('Invalid TRUST_PROXY.');
  app.set('trust proxy', hops);
}
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const allowedOrigins = new Set([
  'http://127.0.0.1:5173', 'http://localhost:5173',
  ...(process.env.WEBSITE_ORIGIN ? [process.env.WEBSITE_ORIGIN.replace(/\/$/, '')] : []),
]);
app.use('/api', (req, res, next) => {
  const origin = req.get('origin');
  if (origin) {
    let sameHost = false;
    try {
      const parsed = new URL(origin);
      sameHost = ['http:', 'https:'].includes(parsed.protocol) && parsed.host === req.get('host');
    } catch { /* Invalid origins are rejected below. */ }
    if (!sameHost && !allowedOrigins.has(origin)) return res.status(403).json({ error: 'Origin not allowed.' });
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  if (req.method === 'POST' && !req.is('application/json')) return res.status(415).json({ error: 'Expected JSON.' });
  next();
});

// In-memory limits suit a single small server. Use a shared limiter for multiple replicas.
const limits = new Map();
const windowMs = 15 * 60 * 1000;
const cleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of limits) if (value.expires <= now) limits.delete(key);
}, 60_000);
cleanup.unref();
function rateLimit(action, max) {
  return (req, res, next) => {
    const key = `${action}:${req.ip}`;
    const now = Date.now();
    let entry = limits.get(key);
    if (!entry || entry.expires <= now) {
      if (!entry && limits.size >= 10000) return res.status(503).json({ error: 'Please try again later.' });
      entry = { count: 0, expires: now + windowMs };
      limits.set(key, entry);
    }
    if (++entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.expires - now) / 1000));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}
app.use('/api', express.json({ limit: '16kb' }));

let mailTransport;
function emailConfigured() {
  return Boolean(process.env.SMTP_URL && process.env.MAIL_FROM);
}
function getMailTransport() {
  mailTransport ??= nodemailer.createTransport({
    url: process.env.SMTP_URL, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000,
  });
  return mailTransport;
}

// Claim a lease before sending so concurrent workers do not normally
// send the same confirmation. Failed deliveries remain queued for retry.
async function sendSignupConfirmation(ref) {
  if (!emailConfigured()) return;
  try {
    const signup = await getDb().runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const data = snapshot.data();
      const now = Date.now();
      if (!data || !['pending', 'sending'].includes(data.confirmationStatus) ||
          !data.confirmationNextAttempt || data.confirmationNextAttempt.toMillis() > now) return null;
      const attempts = (data.confirmationAttempts || 0) + 1;
      transaction.update(ref, {
        confirmationStatus: 'sending', confirmationAttempts: attempts,
        confirmationNextAttempt: Timestamp.fromMillis(now + 5 * 60 * 1000),
      });
      return { email: data.email, attempts };
    });
    if (!signup) return;
    try {
      await getMailTransport().sendMail({
        from: process.env.MAIL_FROM, to: signup.email,
        ...signupConfirmationContent(),
      });
    } catch (error) {
      console.error('Signup confirmation SMTP failed:', error.code || 'unknown',
        'SMTP response code:', error.responseCode || 'none');
      await ref.update(signup.attempts >= 10
        ? { confirmationStatus: 'failed', confirmationNextAttempt: FieldValue.delete() }
        : { confirmationStatus: 'pending', confirmationNextAttempt: Timestamp.fromMillis(Date.now() + 5 * 60 * 1000) });
      return;
    }
    await ref.update({
      confirmationStatus: 'sent', confirmationSentAt: Timestamp.now(),
      confirmationNextAttempt: FieldValue.delete(),
    });
    console.log('Signup confirmation sent.');
  } catch (error) {
    console.error('Signup confirmation processing failed:', error.code || 'unknown');
  }
}

let processingConfirmations = false;
async function processConfirmations() {
  if (!emailConfigured()) {
    console.warn('Signup confirmations paused: set SMTP_URL and MAIL_FROM in the server environment.');
    return;
  }
  if (processingConfirmations) return;
  processingConfirmations = true;
  try {
    const pending = await getDb().collection('signups')
      .where('confirmationNextAttempt', '<=', Timestamp.now()).limit(25).get();
    console.log(`Signup confirmation queue: ${pending.size} due.`);
    for (const doc of pending.docs) await sendSignupConfirmation(doc.ref);
  } catch (error) {
    console.error('Signup confirmation queue check failed:', error.code === 'AURA_CONFIG' ? error.message : error.code || 'unknown');
  } finally { processingConfirmations = false; }
}

async function submitSignup(req, res, queueOnly = false) {
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
  try {
    const ref = getDb(queueOnly).collection('signups').doc(signupId(email));
    const now = Timestamp.now();
    await ref.create({
      email, createdAt: now, confirmationStatus: 'pending',
      confirmationAttempts: 0, confirmationNextAttempt: now,
    });
    // Serverless invocations can stop after the response. The scheduled worker
    // sends queued confirmations independently of the signup request.
    if (!queueOnly) void sendSignupConfirmation(ref);
  } catch (error) {
    if (error.code !== 6 && error.code !== 'already-exists') {
      console.error('Firestore signup failed:', error.code === 'AURA_CONFIG' ? error.message : error.code || 'unknown');
      if (error.code === 7) {
        console.error('Check that the Cloud Firestore API is enabled and the service account has Firestore write permissions.');
      } else if (error.code === 5) {
        console.error('Check that the Firestore database exists in FIREBASE_PROJECT_ID.');
      } else if (error.code === 16 || error.code === 'unauthenticated') {
        console.error('Check that the Firebase service-account key is active and belongs to the intended project.');
      } else if (error.code === 14 || error.code === 4) {
        console.error('Firestore was unavailable or timed out. Check the function logs and service availability.');
      }
      return res.status(503).json({ error: 'Could not save your signup. Please try again later.' });
    }
  }
  // Identical response for existing and new addresses.
  return res.json({ ok: true });
}
app.post('/api/signup', rateLimit('signup', 20), (req, res) => submitSignup(req, res));

async function submitContact(req, res) {
  const email = normalizeEmail(req.body?.email);
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!email || !message || message.length > 5000) return res.status(400).json({ error: 'Enter a valid email and a message up to 5,000 characters.' });
  if (!emailConfigured() || !process.env.CONTACT_TO) {
    return res.status(503).json({ error: 'Email delivery is not configured yet.' });
  }
  try {
    await getMailTransport().sendMail({
      from: process.env.MAIL_FROM, to: process.env.CONTACT_TO, replyTo: email,
      subject: 'Aura Agent website contact', text: `From: ${email}\n\n${message}`,
    });
    return res.json({ ok: true });
  } catch (error) {
    console.error('SMTP delivery failed:', error.code || 'unknown');
    return res.status(503).json({ error: 'Email delivery is unavailable. Please try again later.' });
  }
}
app.post('/api/contact', rateLimit('contact', 5), submitContact);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.type === 'entity.too.large' ? 413 : 400;
  return res.status(status).json({ error: 'Invalid request.' });
});

export { app, processConfirmations, submitSignup, submitContact };

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dist = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
  if (existsSync(dist)) app.use(express.static(dist));
  const port = Number(process.env.PORT || 3001);
  const server = app.listen(port, () => console.log(`Aura website API listening on port ${server.address().port}`));
  const notificationTimer = setInterval(() => { void processConfirmations(); }, 60_000);
  notificationTimer.unref();
  if (emailConfigured()) void processConfirmations();
}
