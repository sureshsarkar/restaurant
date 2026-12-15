# Smart Restaurant Management System (MERN)

QR-based table ordering, kitchen display with Hindi/English voice alerts, Razorpay payments, billing, inventory,
staff, analytics and multi-branch support — built **phase by phase**. See [docs/ROADMAP.md](docs/ROADMAP.md) for exactly
what is done and what is not.

## Status
**Phases 1 – 9 built; 364 server tests pass.**
- Phase 1: monorepo, all Mongoose schemas, authentication (refresh rotation with reuse detection, reset, lockout, sessions), RBAC with per-restaurant overrides, staff accounts, audit log, authenticated Socket.IO.
- Phase 2: restaurant profile, branches, configurable GST rules and kitchen stations, categories and menu (sizes, add-ons, offers, veg/allergens, instant out-of-stock), tables with a colour-coded floor view, unique revocable QR per table (PNG, branded PDF card, bulk A4 print), image uploads.
- Phase 3: scanning a table QR opens the mobile menu at `/m/{token}`; guests customise items, get server-calculated GST/discount/tip totals, apply coupons, place and track orders live, cancel before cooking, and call staff. Staff get an Orders page and a Coupons page. Online payment arrives in Phase 5.

- Phase 4: live kitchen display at `/kitchen` (stations, timers, priorities, KOT printing, TV mode) with Hindi/English voice announcements, chime, on-screen alerts, delayed-order alerts and recovery of orders missed during a network drop. Spoken Hindi needs a Hindi voice installed on the kitchen device.

- Phase 5: online payment (Razorpay, with a labelled test gateway when no keys are set) with server-side amounts, signature verification, webhooks, duplicate-safe capture and automatic recovery of unconfirmed payments; part payments and split bills; cash/UPI/card taken at the counter; full and partial refunds with credit notes; automatic GST invoices (A4, 80 mm and 58 mm PDFs), email, WhatsApp/link sharing; payments, refunds and reconciliation screens.

- Phase 6: live floor plan (transfer, merge, close, cleaning, claim a table), a mobile waiter dashboard (ready-to-serve, guest requests, service history), a POS for dine-in / takeaway / counter / delivery with server-priced carts and permission-checked discounts, a cash register (open, pay in/out, count and close, shift reports, daily reconciliation) and a header notification bell.

- Phase 7: inventory (ingredients, stock ledger, suppliers, purchase orders with receiving, wastage, expiry and low-stock alerts, recipes that deduct stock automatically as dishes are prepared, usage reports), employees (profiles, check-in/out, shifts, leave requests and approval, monthly payroll preview and salary payment booked as an expense, performance), customers & loyalty (phone-based profiles, points earned on paid orders and redeemed at the POS, membership tiers with automatic discounts, birthday bonus, guest ratings and dish reviews, repeat-customer analytics, delete-personal-data) and reservations (overlap-proof bookings, walk-ins, waiting list, no-show release, reserved colour on the floor plan). Loyalty and reservation rules are configured in Settings → Loyalty & reservations.

- Phase 8: analytics dashboard (KPIs, previous-period comparison, charts, branch comparison, "All branches" for owners), expenses (manual, plus salary and purchase receipts booked automatically), reports (sales, items, categories, payments, expenses, GST, profit & loss) exported as CSV, Excel and PDF.

- Browser end-to-end tests (Playwright, `npm run test:e2e`): starts its own throwaway database, API (:5002) and web app (:5175), then drives real Chrome through a guest QR order → kitchen → cashier payment → invoice, plus login, access and expense checks. Uses the Chrome already installed (set `E2E_BROWSER=msedge` for Edge); no browser download.
- Phase 9: API reference (Swagger UI at `/api/docs`, generated from the mounted routes; on by default outside production), installable web app (manifest and a small offline-shell service worker), stricter production start-up checks (secret length, webhook secret), hardened Docker/nginx files, and a [deployment guide](docs/DEPLOYMENT.md) (Atlas, Vercel, Razorpay test mode, Cloudinary, backups).

**Before going live, work through [docs/MANUAL-CHECKS.md](docs/MANUAL-CHECKS.md).**

**Not done / not verified:** the Docker files have never been run; Redis/BullMQ are unused (jobs run in the API process); PWA icons are SVG only (no PNG), and the service worker was not exercised on a real device; the OpenAPI document lists paths and methods but not request/response schemas.

Dev tip: if port 5000 is taken, start the API with `PORT=5001` and the client with `API_PORT=5001`.

## Docs
[Architecture](docs/ARCHITECTURE.md) · [Database & relationships](docs/DATABASE.md) · [Roadmap](docs/ROADMAP.md)

## Quick start (no MongoDB install needed)
Requires Node 20+.
```powershell
npm install
copy .env.example .env          # optional; dev defaults work without it
npm run dev:db -w server        # terminal 1: local persistent MongoDB (replica set) on :27017
npm run seed                    # terminal 2: sample restaurant, menu, tables, stock, recipes and customers + one account per role
npm run dev:server              # terminal 2: API on http://localhost:5000
npm run dev:client              # terminal 3: UI on http://localhost:5173
```
The dev DB uses the `?replicaSet=testset` URI printed by `dev:db`; set it as `MONGO_URI` in `.env`
(`mongodb://127.0.0.1:27017/restaurant_rms?replicaSet=testset`). With your own MongoDB/Atlas, just set `MONGO_URI`.

Seeded logins (password `Password@123` — change after first login, never seed production):
`owner@`, `manager@`, `chef@`, `waiter@`, `cashier@spicegarden.local`, `superadmin@rms.local`.

## Tests
```powershell
npm test        # 53 API integration tests against an in-memory MongoDB replica set
```
The first run downloads a MongoDB 7.0 binary (~700 MB). Tests: login/lockout/injection, refresh rotation & reuse detection,
password reset, RBAC rank rules, tenant isolation, role customisation, audit logs, branch scoping.

## External services (needed in later phases)
| Service | Needed from | How |
|---|---|---|
| MongoDB Atlas | production | Create a cluster (M10+ for backups), add DB user + IP allow-list, put the SRV string in `MONGO_URI` |
| Razorpay (test mode) | Phase 5 | Dashboard → Settings → API Keys (test) → `RAZORPAY_KEY_ID/SECRET`. Webhooks → add `https://<your-api>/api/webhooks/razorpay`, events `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`; the secret you choose there → `RAZORPAY_WEBHOOK_SECRET`. Also set `API_PUBLIC_URL` |
| Cloudinary | production (images) | `CLOUDINARY_URL=cloudinary://key:secret@cloud`. Without it, dev stores images in `server/uploads/`; production refuses uploads |
| QR base URL | production | `PUBLIC_APP_URL=https://your-app.example` - this is what gets printed into the QR codes. Set it BEFORE printing |
| SMTP | optional | `SMTP_*`; without it emails are logged to the server console (reset links appear there) |
| Redis | Phase 5+ | `REDIS_URL` for BullMQ jobs |

## Deployment (target)
Frontend → Vercel (set `VITE_API_URL`). Backend → Render/Railway/Fly/VPS with persistent WebSockets; set `CLIENT_URLS`,
`COOKIE_SECURE=true`, `COOKIE_SAMESITE=none` if client and API are on different sites, and strong `JWT_*` secrets.
`docker-compose.yml` is provided but **has not been run yet** (no Docker daemon in the dev environment).

## Layout
`client/` React+Vite+Tailwind · `server/` Express+Mongoose+Socket.IO · `shared/` roles/permissions/money · `docs/` · `tests/` (e2e suite arrives in Phase 9).
