# Database Design (MongoDB / Mongoose)

Conventions: `timestamps: true`; money = integer paise; `restaurant`/`branch` ObjectId refs on every tenant
document; soft-delete via `isActive`/`deletedAt` where history matters; compound indexes always lead with tenant keys.

```mermaid
erDiagram
  Restaurant ||--o{ Branch : has
  Restaurant ||--o{ User : employs
  Restaurant ||--o{ Role : defines
  Branch ||--o{ Table : has
  Table ||--o{ TableSession : hosts
  Branch ||--o{ Category : has
  Category ||--o{ MenuItem : contains
  MenuItem ||--o{ MenuVariant : "sizes/add-ons"
  TableSession ||--o{ Order : places
  Order ||--o{ OrderItem : contains
  Order ||--o{ KitchenTicket : "split by station"
  Order ||--o{ Payment : "paid by"
  Payment ||--o{ Refund : refunded
  Order ||--o| Invoice : billed
  MenuItem ||--o| Recipe : "consumes"
  Recipe }o--o{ Ingredient : uses
  Ingredient ||--o{ Inventory : "stock per branch"
  Supplier ||--o{ Purchase : supplies
  User ||--o| Employee : profile
  Employee ||--o{ Attendance : logs
  Employee ||--o{ Shift : works
  Customer ||--o{ Order : places
  Customer ||--o{ LoyaltyTransaction : earns
  Customer ||--o{ Review : writes
  Branch ||--o{ Reservation : books
  Branch ||--o{ Expense : incurs
  User ||--o{ Session : "login sessions"
```

| Collection | Key fields | Important indexes / constraints |
|---|---|---|
| Restaurant | name, slug, owner, gstin, fssai, logo, plan | `slug` unique |
| Branch | restaurant, name, code, address, timezone | `(restaurant, code)` unique |
| User | restaurant, branches[], role, email, passwordHash, isActive | `email` unique; `(restaurant, role)` |
| Role | restaurant, key, name, permissions[] | `(restaurant, key)` unique |
| Session | user, tokenHash, family, userAgent, ip, expiresAt, revokedAt | `tokenHash` unique; TTL on `expiresAt` |
| Table | branch, number, capacity, status, qrToken, qrVersion | `(branch, number)` unique; `qrToken` unique |
| TableSession | table, branch, status, guests, startedAt, closedAt | partial unique `(table)` where status=active |
| Category / MenuItem / MenuVariant | tree via `parent`; item price, veg, station, allergens, available | text index on name; `(branch, category)` |
| Order | branch, session, orderNo, type, status, paymentStatus, totals, idempotencyKey | `(branch, orderNo)` unique; `idempotencyKey` unique sparse |
| OrderItem | order, menuItem, variant, addOns, qty, unitPrice, status, station | `(order)` |
| KitchenTicket | order, station, items[], status, seq, timers | `(branch, station, status)` |
| Payment | order/session, provider ids, method, amount, status, idempotencyKey | `providerPaymentId` unique sparse |
| Refund | payment, amount, reason, status, providerRefundId | `(payment)` |
| Invoice | order(s), invoiceNo, lines snapshot, taxes, type (invoice/credit_note) | `(restaurant, invoiceNo)` unique |
| Customer | restaurant, phone, name, loyaltyPoints, tier | `(restaurant, phone)` unique sparse |
| Coupon | restaurant, code, type, value, rules, validity, usageLimit, usedCount | `(restaurant, code)` unique |
| Ingredient / Inventory | unit, stock per branch, reorderLevel, expiry batches | `(branch, ingredient)` unique; stock `min: 0` |
| Recipe | menuItem, lines[{ingredient, qty}] | `menuItem` unique |
| Supplier / Purchase | supplier, lines, status, received | |
| Employee / Attendance / Shift | user, salary, leave | `(employee, date)` unique |
| Reservation | branch, table, name, phone, start, end, guests, status | overlap check in service; `(table, start)` |
| Expense | branch, category, amount, date | `(branch, date)` |
| Review / LoyaltyTransaction | | |
| Notification | restaurant, branch, audience, type, payload, readBy | TTL optional |
| Settings | restaurant, tax rules, invoice prefix, hours, printer, voice lang | `restaurant` unique |
| AuditLog | actor, action, entity, before/after, ip | `(restaurant, createdAt)` |

Transactions (replica set required — Atlas or `docker-compose` single-node replset) are used for: order creation
+ number allocation, payment capture + order release, inventory deduction, refunds, session close.
