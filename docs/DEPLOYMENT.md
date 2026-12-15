# Deployment guide

The API needs a host that keeps a long-running Node process with WebSockets (Socket.IO). Vercel serverless functions cannot do that, so: **frontend on Vercel (or any static host), API on Render, Railway, Fly.io or a VPS, database on MongoDB Atlas.**

## 1. MongoDB Atlas
1. Create a project and a cluster (M0 works for trying it out; use M10+ for real use, because backups need a paid tier).
2. Database Access → add a user with a long random password and the `readWrite` role on `restaurant_rms`.
3. Network Access → allow only your API host's outgoing IP (avoid `0.0.0.0/0` in production).
4. Connect → Drivers → copy the `mongodb+srv://…` string into `MONGO_URI`, adding the database name (`…mongodb.net/restaurant_rms?retryWrites=true&w=majority`). Atlas clusters are replica sets, which the app needs for transactions.
5. Run `npm run seed` once against it **only for a demo**. For a real restaurant, create the owner through your own process and do not keep the demo accounts (all use `Password@123`).

## 2. API environment (production)
Copy `.env.example` and set at least:

| Variable | Notes |
|---|---|
| `NODE_ENV=production` | Turns on secure cookies and the start-up checks below |
| `MONGO_URI` | Atlas string from above |
| `JWT_ACCESS_SECRET`, `JWT_TABLE_SECRET` | Two **different** random strings, 32+ characters each (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`). The server refuses to start otherwise |
| `CLIENT_URLS` | Your web address(es), comma separated, e.g. `https://app.example.com` (used for CORS) |
| `PUBLIC_APP_URL` | Address printed into table QR codes. **Set before printing cards** |
| `API_PUBLIC_URL` | Public address of the API (invoice links) |
| `COOKIE_SAMESITE=none` | Needed when the web app and the API are on different domains (secure cookies are forced in production) |
| `RAZORPAY_*` | See section 4. With a key id set, `RAZORPAY_WEBHOOK_SECRET` is required |
| `CLOUDINARY_URL` | See section 5. Without it, image uploads are refused in production |
| `SMTP_*` | Needed for password-reset and invoice emails |
| `DOCS_ENABLED=true` | Optional: publishes the API reference at `/api/docs` (off by default in production) |

Health checks: `GET /health` (process is up) and `GET /ready` (database connected, returns 503 otherwise). Point your host's health check at `/ready`.

## 3. Frontend on Vercel
The repo has a `vercel.json` at the top level, so leave **Root Directory empty** (the build needs the `shared` folder too). It already sets the install command (`npm ci -w shared -w client`), build command, output folder (`client/dist`), the single-page-app rewrite for deep links, cache rules and security headers.
1. Vercel → Add New → Project → import the GitHub repo. Framework preset can stay "Other".
2. Environment variable: `VITE_API_URL=https://<your-api>.onrender.com` (no trailing slash). It is baked in at build time, so redeploy after changing it.
3. Deploy, then add the Vercel address to the API's `CLIENT_URLS` and `PUBLIC_APP_URL` (Render) and redeploy the API.
4. Check: open the site, sign in, and place a guest order from a table link (`/m/<token>`); the kitchen screen must update live (this proves WebSockets reach the API directly).

## 4. Razorpay (test mode first)
1. Dashboard → switch to **Test mode** → Settings → API Keys → generate. Put `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in the API environment.
2. Settings → Webhooks → add `https://api.example.com/api/webhooks/razorpay`, choose a secret (this is `RAZORPAY_WEBHOOK_SECRET`) and enable `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`.
3. Pay with Razorpay's published test cards/UPI, check the order releases to the kitchen, then repeat with live keys only after a full run-through. Never put the key secret in the client.

## 5. Cloudinary
Create a free account, copy the **API environment variable** (`cloudinary://key:secret@cloud_name`) from the dashboard into `CLOUDINARY_URL`.

## 6. Docker / VPS
`docker compose up --build` starts MongoDB (single-node replica set), Redis (not used yet), the API on :5000 and the web app on :8080 behind nginx, which proxies `/api` and `/socket.io`. Put a TLS terminator (Caddy, Traefik or a cloud load balancer) in front. **Note:** these Docker files have never been run in the environment this project was built in (no Docker available); do a trial run before relying on them.

## 7. Backups
- **Atlas M10+:** turn on Cloud Backup (continuous or scheduled snapshots) and test a restore into a scratch cluster.
- **Self-hosted:** nightly `mongodump --uri "$MONGO_URI" --gzip --archive=/backups/rms-$(date +%F).gz`, copy it off the machine, keep 14+ days, and test `mongorestore --gzip --archive=… --drop` on a scratch database regularly.
- Uploaded images live in Cloudinary; invoices and reports are generated from the database, so the database is the only thing to back up.

## 8. Before going live
- Change or remove every seeded account; require strong passwords.
- Print one QR card and scan it with a real phone on the real domain.
- Place a test order and payment end to end, then a refund.
- Set GSTIN, FSSAI, tax rules and invoice prefix in Settings.
- Confirm `/ready` is green, logs are collected, and a restore from backup works.
