# Aura Agent waitlist

The website uses a small Node.js server for waitlist signups and contact email. Cloud Functions and the Firebase Blaze plan are not required for this server. Firestore is still used for storage and its own usage limits and pricing apply.

## Local setup

Use Node.js 22 or newer.

1. In Firebase Console, create the Firestore database in production mode. Under **Project settings → Service accounts**, generate a new private key. Store the downloaded JSON outside this repository.
2. From `wishlist`, run `npm ci` and `npm --prefix server ci`.
3. Copy `server/.env.example` to `server/.env`. Set `GOOGLE_APPLICATION_CREDENTIALS` to the absolute path of your downloaded JSON, and confirm `FIREBASE_PROJECT_ID`.
4. Set `CONTACT_TO`, `MAIL_FROM`, and `SMTP_URL` in `server/.env`. Generate a fresh Google App Password with 2-Step Verification enabled and replace `NEW_APP_PASSWORD` in the example SMTP URL with it, without spaces. Revoke any previously exposed password.
5. Run `npm run server` in one terminal and `npm run dev` in another. Open the Vite URL. Vite proxies `/api` to the Node server on port 3001.

Keep the service-account JSON and SMTP password private. Never put them in a `VITE_` variable or commit them. The Firebase Admin SDK uses privileged credentials and bypasses Firestore Security Rules. Use a service account with only the permissions needed for Firestore access.

## Behavior

- `POST /api/signup` accepts `{ "email": "..." }`. Addresses are trimmed and lowercased. A deterministic document ID prevents duplicate signups in `signups`. New signups queue a confirmation email to the subscriber using `MAIL_FROM` and `SMTP_URL`.
- The server retries failed confirmations every five minutes, up to ten attempts. Firestore records `confirmationStatus` as `pending`, `sending`, `sent`, or `failed`. Older signups are not emailed automatically.
- `POST /api/contact` accepts `{ "email": "...", "message": "..." }`. The server sends plain-text email to `CONTACT_TO` using `MAIL_FROM`. Replies go to the visitor's address.
- Requests are size-limited and rate-limited per IP in memory. The limiter resets on restart and is intended for one server instance. Add shared rate limiting and bot protection before scaling or a public launch.
- The previous Cloud Functions code remains in `functions/` for reference. It is no longer configured for deployment or used by the website.

## Deploy

### Netlify

The repository root contains `netlify.toml`. Connect the repository to Netlify and let it use that file. It sets the base directory to `wishlist`, builds the Vite website into `dist`, and deploys the signup/contact endpoints as Netlify Functions. The Electron app is not built. If the site has a manually configured base or package directory, clear conflicting settings or set the base to `wishlist`.

In Netlify **Project configuration → Environment variables**, add the following values. Set server secrets for the Functions runtime, and `VITE_SITE_URL` for the build. Redeploy after changing them.

| Variable | Value |
| --- | --- |
| `FIREBASE_PROJECT_ID` | `auraagentwaitlist` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Full service-account JSON contents, stored as a secret |
| `SMTP_URL` | Gmail SMTP URL with a fresh app password, stored as a secret |
| `MAIL_FROM` | `Aura Agent <your-email@gmail.com>` |
| `CONTACT_TO` | Your receiving email address |
| `WEBSITE_ORIGIN` | Public site origin, such as `https://your-site.netlify.app` |
| `VITE_SITE_URL` | The same HTTPS origin, for SEO |

Do not set `GOOGLE_APPLICATION_CREDENTIALS` to a Windows file path on Netlify. Do not prefix secrets with `VITE_` or commit them. The service account needs Firestore access. The API sends new signup confirmations to subscribers and contact messages to `CONTACT_TO`. A scheduled function retries queued confirmations every five minutes on production deploys. Function memory limits are per instance, so add durable rate limiting or bot protection before a public launch.

### Standalone Node host

Build the website with `npm run build`, then run `npm run server` on a Node.js host. The server serves `dist/` and the API from the same origin. Set the server environment variables and service-account credentials securely in your host's secret settings. Configure HTTPS at your host or reverse proxy. Use the host's assigned `PORT` if provided.

For a separately hosted website, set `VITE_API_BASE_URL=https://YOUR_API_HOST/api` in the frontend build environment and `WEBSITE_ORIGIN=https://YOUR_WEBSITE_HOST` on the server. Rebuild the website after changing its environment. Firebase Hosting can serve the static website, and the Node API needs its own host.

Deploy the included private Firestore rules with `firebase deploy --only firestore:rules --project YOUR_PROJECT_ID` if using the Firebase CLI. Admin SDK access is controlled by IAM.

## Demo video and customization

The bundled `public/aura-demo.mp4` plays muted when visible. It loads near the viewport and uses `public/aura-demo-poster.jpg`. Override the video with `VITE_DEMO_VIDEO_URL` and optionally `VITE_DEMO_POSTER_URL` in the frontend environment.

Character GIFs live under `public/characters`. Edit the `characters` array in `src/main.jsx` to change the preview and messages. Styles live in `src/styles.css`.

## SEO

Set `VITE_SITE_URL=https://YOUR_PUBLIC_DOMAIN` in the frontend build environment or `.env.local`. Run `npm run build` again. The build pre-renders the page and generates the canonical URL, social sharing metadata, `sitemap.xml`, and `robots.txt`. Without a site URL, the page still pre-renders and includes basic metadata, but the canonical URL and sitemap are omitted.

Optionally set `VITE_SOCIAL_IMAGE_URL` to your preferred sharing image. The default is the demo poster. After deploying, verify your domain in Google Search Console and submit `https://YOUR_PUBLIC_DOMAIN/sitemap.xml`.

## Checks

Run `npm run build` for the frontend and `npm --prefix server test` for email validation tests. Real Firestore and SMTP delivery require your credentials.

[Firebase Admin setup](https://firebase.google.com/docs/admin/setup)
