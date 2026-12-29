import { createServer, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const env = loadEnv('production', root, 'VITE_');
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
let site;
if (env.VITE_SITE_URL) {
  const parsed = new URL(env.VITE_SITE_URL);
  if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error('VITE_SITE_URL must be an HTTPS origin, for example https://example.com');
  }
  site = parsed.origin + '/';
}
const image = site ? new URL(env.VITE_SOCIAL_IMAGE_URL || '/aura-demo-poster.jpg', site).href : undefined;
const schema = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Aura Agent',
  description: 'An animated AI desktop companion with voice interaction and customizable characters.',
  applicationCategory: 'ProductivityApplication',
  ...(site ? { url: site } : {}),
};
const metadata = [
  ...(site ? [
    `<link rel="canonical" href="${escape(site)}" />`,
    `<meta property="og:url" content="${escape(site)}" />`,
    `<meta property="og:image" content="${escape(image)}" />`,
    `<meta name="twitter:image" content="${escape(image)}" />`,
  ] : []),
  `<script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>`,
].join('\n    ');

const vite = await createServer({
  configFile: false, root, plugins: [react()], appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
});
try {
  const { App } = await vite.ssrLoadModule('/src/main.jsx');
  const preloads = [];
  const markup = renderToString(React.createElement(App)).replace(/<link rel="preload"[^>]*\/>/g, (tag) => {
    preloads.push(tag);
    return '';
  });
  const output = resolve(root, 'dist/index.html');
  const html = await readFile(output, 'utf8');
  if (!html.includes('<div id="root"></div>')) throw new Error('Could not locate the root element.');
  await writeFile(output, html.replace('<div id="root"></div>', `<div id="root">${markup}</div>`).replace('</head>', `    ${preloads.join('\n    ')}\n    ${metadata}\n  </head>`));
  await writeFile(resolve(root, 'dist/robots.txt'), `User-agent: *\nAllow: /\n${site ? `\nSitemap: ${site}sitemap.xml\n` : ''}`);
  if (site) {
    await writeFile(resolve(root, 'dist/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${escape(site)}</loc></url></urlset>\n`);
  } else console.log('Set VITE_SITE_URL to generate a canonical URL and sitemap.');
  console.log('Pre-rendered the Aura Agent landing page.');
} finally {
  await vite.close();
}
