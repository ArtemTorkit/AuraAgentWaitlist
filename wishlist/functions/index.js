import { createHmac } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import nodemailer from 'nodemailer';
import { normalizeEmail, signupId } from './validation.js';

initializeApp();
const db = getFirestore();
const rateSecret = defineSecret('RATE_LIMIT_SECRET');
const smtpUrl = defineSecret('SMTP_URL');
const contactTo = defineString('CONTACT_TO');
const mailFrom = defineString('MAIL_FROM');

function emailAddress(value) {
  const email = normalizeEmail(value);
  if (!email) throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  return email;
}

async function limitRequests(request, action, limit) {
  const ip = request.rawRequest.ip;
  if (!ip || !rateSecret.value()) throw new HttpsError('unavailable', 'Please try again later.');
  const key = createHmac('sha256', rateSecret.value()).update(`${action}:${ip}`).digest('hex');
  const ref = db.collection('_rateLimits').doc(key);
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.data();
    const start = current?.startMs && now - current.startMs < windowMs ? current.startMs : now;
    const count = start === current?.startMs ? current.count : 0;
    if (count >= limit) throw new HttpsError('resource-exhausted', 'Too many requests. Please try again later.');
    transaction.set(ref, { startMs: start, count: count + 1, expiresAt: Timestamp.fromMillis(start + windowMs) });
  });
}

export const signup = onCall({ secrets: [rateSecret], maxInstances: 10 }, async (request) => {
  const email = emailAddress(request.data?.email);
  await limitRequests(request, 'signup', 20);
  const id = signupId(email);
  const ref = db.collection('signups').doc(id);
  try {
    await ref.create({ email, createdAt: Timestamp.now() });
  } catch (error) {
    if (error.code !== 6 && error.code !== 'already-exists') throw error;
  }
  // Return the same result for new and existing addresses.
  return { ok: true };
});

export const contact = onCall({ secrets: [rateSecret, smtpUrl], maxInstances: 10 }, async (request) => {
  const email = emailAddress(request.data?.email);
  const message = typeof request.data?.message === 'string' ? request.data.message.trim() : '';
  if (!message || message.length > 5000) {
    throw new HttpsError('invalid-argument', 'Enter a message of up to 5,000 characters.');
  }
  await limitRequests(request, 'contact', 5);
  try {
    const transport = nodemailer.createTransport(smtpUrl.value());
    await transport.sendMail({
      from: mailFrom.value(),
      to: contactTo.value(),
      replyTo: email,
      subject: 'Aura Agent website contact',
      text: `From: ${email}\n\n${message}`,
    });
  } catch {
    throw new HttpsError('unavailable', 'Email delivery is unavailable. Please try again later.');
  }
  return { ok: true };
});
