import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

function assetPath(name) {
  const roots = [process.cwd(), process.env.LAMBDA_TASK_ROOT].filter(Boolean);
  for (const root of roots) {
    for (const prefix of ['', 'wishlist']) {
      const path = resolve(root, prefix, 'server', 'assets', name);
      if (existsSync(path)) return path;
    }
  }
  // The standalone server can resolve assets relative to this module.
  try {
    const path = fileURLToPath(new URL(`./assets/${name}`, import.meta.url));
    if (existsSync(path)) return path;
  } catch { /* Bundled functions may not have a module file URL. */ }
  return null;
}

const paragraphs = [
  'Hey there,',
  'Thanks for joining the Aura Agent waitlist! I’m building this project as a solo developer, so seeing people sign up genuinely means a lot to me.',
  'I’m working on making Aura feel like a companion you can actually enjoy having on your desktop. I’ll send you an update when early access is ready.',
  'If you have ideas, questions, or just want to say hi, feel free to reply to this email. I’d love to hear from you.',
  'Thanks again for being here from the beginning!',
  '— The creator of Aura Agent',
];

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function signupConfirmationContent() {
  const logo = assetPath('aura-logo.png');
  const character = assetPath('maomao-waiting.gif');
  const copy = paragraphs.map((paragraph) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#302a3d;">${escapeHtml(paragraph)}</p>`
  ).join('');
  return {
    subject: 'You’re on the Aura Agent waitlist',
    text: paragraphs.join('\n\n'),
    html: `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px 12px;background:#f3f0f8;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;"><tr><td align="center">
    <table role="presentation" width="560" cellspacing="0" cellpadding="0" style="width:100%;max-width:560px;border-collapse:separate;background:#ffffff;border:1px solid #ded7ea;border-radius:16px;overflow:hidden;">
      <tr><td style="padding:18px 24px;background:#30234e;color:#ffffff;">
        ${logo ? '<img src="cid:aura-logo@auraagent" width="36" height="36" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:8px;" />' : ''}
        <span style="display:inline-block;vertical-align:middle;margin-left:10px;font-size:21px;font-weight:bold;">Aura Agent</span>
      </td></tr>
      <tr><td style="padding:24px;background:#e8dfff;text-align:center;">
        ${character ? '<img src="cid:maomao-waiting@auraagent" width="160" alt="Maomao, an Aura Agent character" style="display:block;width:160px;height:auto;margin:0 auto;border:0;" />' : ''}
        <p style="margin:10px 0 0;color:#594579;font-size:13px;font-weight:bold;">Welcome to the waitlist</p>
      </td></tr>
      <tr><td style="padding:26px 24px 12px;">${copy}</td></tr>
    </table>
  </td></tr></table>
</body></html>`,
    attachments: [
      logo && { filename: 'aura-logo.png', path: logo, cid: 'aura-logo@auraagent', contentType: 'image/png' },
      character && { filename: 'maomao-waiting.gif', path: character, cid: 'maomao-waiting@auraagent', contentType: 'image/gif' },
    ].filter(Boolean),
  };
}
