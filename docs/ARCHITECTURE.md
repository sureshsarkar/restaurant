# System Architecture

QR-based Smart Restaurant Management System — MERN monorepo (npm workspaces).

```
client/ (React+Vite, Vercel)  <--HTTPS REST + WebSocket-->  server/ (Express + Socket.IO, Node host)
                                                              |-- MongoDB (Mongoose, replica set for transactions)
                                                              |-- Redis + BullMQ (jobs: email, PDFs, reports, reconciliation)
                                                              |-- Razorpay (orders, webhooks)  |-- Cloudinary (images)
shared/  roles, permissions, constants, money helpers (imported by both client & server)
```

## Layers (server)
`routes -> middleware (auth, rbac, validate) -> controllers -> services -> models`.
Controllers are thin (HTTP only); business rules live in services; models own schema + indexes.
Cross-cutting: `config/` (env via zod, db, logger), `middleware/` (security, errors), `sockets/`, `jobs/`, `utils/`.

## Multi-tenancy & multi-branch
Every business document carries `restaurant` and (if branch-scoped) `branch`. The auth middleware
resolves `req.user.restaurant` and `req.user.branches[]`; services take a **scope** object and always
filter by it (`utils/scope.js`). Staff may only act on branches in their `branches` list; owners see all
branches of their restaurant; super admins are platform-wide. Customers are anonymous, bound to a
`TableSession` by a signed session token — never to a user account.

## Authentication & RBAC
- Access token (JWT, 15 min) in `Authorization: Bearer`. Refresh token (opaque random, 7 d) in an
  `httpOnly`, `SameSite` cookie; only its SHA-256 hash is stored in `Session`.
- Refresh **rotation with reuse detection**: reusing a rotated token revokes the whole session family.
- Cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) additionally require the
  `X-Requested-With: XMLHttpRequest` header (CSRF defence) plus strict CORS origin allow-list.
- Permissions: default matrix in `shared/src/roles.js`; restaurants can override per role via the `Role`
  collection (`roles:manage`). Authorization is by permission, not by role name.
- Account lockout after repeated failed logins; bcrypt (cost 12); password-reset tokens are hashed, single-use, 1 h.
- Every sensitive action writes an `AuditLog`.

## QR table ordering (Phase 2/3)
Each `Table` has `qrToken` (random 128-bit, revocable, rotatable). QR URL: `https://app/m/{token}`.
Scanning calls `POST /api/table-sessions/join {token}` → finds/creates the active `TableSession`
(one active per table) and returns a signed short-lived **session JWT** (`aud: table-session`).
Order routes accept that token only for its own session. Closing a session or rotating the QR invalidates it.

## Orders, kitchen & real-time (Phase 3/4)
Order total is always computed server-side from DB prices (variants, add-ons, GST rules, coupon, tip).
Prepaid orders stay `placed` + `payment: pending` until Razorpay signature/webhook verification, then are
released to `KitchenTicket`s per station. Postpaid/approved orders release immediately.
Idempotency via client `Idempotency-Key` header stored on Order/Payment with a unique index.

Socket.IO rooms: `restaurant:{id}`, `branch:{id}`, `kitchen:{branchId}:{station}`, `waiter:{userId}`,
`session:{tableSessionId}`. Sockets authenticate with the access token (staff) or table-session token
(customer). Events carry a monotonically increasing `seq` per branch + `eventId` for dedupe;
clients call `GET /api/kitchen/sync?since=seq` after reconnect to recover missed orders.

## Payments (Phase 5)
Server creates Razorpay order → client Checkout → server verifies HMAC signature; independent webhook
(`/api/webhooks/razorpay`, raw-body HMAC verify) is the source of truth. `Payment.providerPaymentId` is unique
(duplicate prevention). Refunds (full/partial) via Razorpay API with `Refund` records and credit notes.
No card data ever touches our servers.

## Money
Integer paise everywhere (`shared/src/money.js`); tax rates in basis points. Rounding done once per line, documented in `services/pricing.service.js`.

## Security checklist
Helmet, strict CORS, rate limits (global + auth), zod validation on every route, NoSQL-operator stripping
(`$`/`.` keys), HPP-style query normalization, body size limits, secure cookies, upload type/size checks,
audit logs, secrets only in env, `/health` + `/ready` probes, structured pino logs with redaction.

## Deployment
Client → Vercel (static). Server → any Node host with persistent WebSockets (Render/Railway/Fly/VPS) behind
sticky sessions or the Redis adapter. MongoDB Atlas (M10+ for backups/transactions). Docker Compose for local/VPS.
