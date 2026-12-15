# Manual checks before going live

These are the things the automated tests could not cover (no Razorpay keys, no Docker, no real phone or printer in the build environment). Do them in order, on a staging copy first. Tick each box and note the date.

## 1. Razorpay test mode (about 30 minutes)
Setup: [DEPLOYMENT.md](DEPLOYMENT.md) section 4. The API must be reachable from the internet for webhooks (use the deployed staging API, or a tunnel such as ngrok for local runs).

- [ ] API starts with `RAZORPAY_KEY_ID` (a `rzp_test_` key), `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` set. The guest checkout shows "Pay online" as enabled (not the "test gateway" label).
- [ ] **Successful payment:** scan a table QR, place a "pay now" order, pay in the Razorpay popup with a test card/UPI from Razorpay's test-mode documentation. Expect: order moves to Confirmed, the ticket appears in the kitchen **only after** payment, the guest sees "Paid".
- [ ] **Webhook arrives:** Razorpay dashboard → Webhooks → recent deliveries show `200` for `payment.captured`. If you close the popup right after paying (before the page confirms), the order still becomes paid within a minute or two.
- [ ] **Failed payment:** use a test card/UPI that fails. Expect: order stays unpaid and is **not** sent to the kitchen; the guest can retry; no duplicate payment rows in Staff → Payments.
- [ ] **Double tap:** press "Pay" twice quickly. Expect one payment only.
- [ ] **Bad webhook:** in the dashboard, edit the webhook secret to a wrong value and resend an event. Expect a 4xx from the API and no change to the order. Restore the secret.
- [ ] **Part payment and split bill:** pay part of a table bill online, the rest in cash at the counter. Expect "Part paid", then "Paid", and one invoice with both payments listed.
- [ ] **Refund:** refund part of an online payment from Payments & refunds. Expect the Razorpay dashboard to show the refund, a credit note to be issued, and the dashboard revenue to drop by that amount.
- [ ] **Reconciliation:** Payments → reconciliation totals match the Razorpay dashboard for the day.
- [ ] Only after all of the above: switch to live keys, make one real small payment, refund it.

## 2. Docker / VPS (about 20 minutes)
- [ ] `docker compose up --build` completes without errors.
- [ ] `docker compose ps` shows mongo as healthy and the server as healthy (the image has a health check on `/health`).
- [ ] Open `http://localhost:8080`, sign in, place a guest order, watch it reach the kitchen screen (this proves nginx forwards `/api` and the WebSocket on `/socket.io`).
- [ ] Open `http://localhost:5000/ready` and expect `ready`.
- [ ] `docker compose down` then `up` again: your data is still there (the `mongo-data` volume).
- [ ] Reload a deep link such as `/admin/orders` in the browser: it loads (not a 404).
- [ ] Fix whatever failed in `docker-compose.yml`, `server/Dockerfile`, `client/Dockerfile` or `client/nginx.conf`; they have never been run before. Note: the compose file starts a single-node replica set and the `mongo` health check initiates it; if the server restarts before that finishes, it will retry.

## 3. Real phone and printed QR (about 20 minutes)
Set `PUBLIC_APP_URL` to the real public address **before** doing this.

- [ ] Tables & QR → download the PDF card for one table, print it on paper.
- [ ] Scan the printed code with a normal phone camera (not an app, and not on the restaurant's Wi-Fi if guests will use mobile data). It opens the menu on the right table.
- [ ] Add an item with a size and an add-on, add a coupon, place the order, watch the status change on the phone without refreshing.
- [ ] Turn the phone's Wi-Fi off for 20 seconds in the middle of an order, then back on. The page should recover and show the current status.
- [ ] Try the "Call staff" and "Request bill" buttons; the waiter screen should show them.
- [ ] Scan a QR after using **Revoke** on that table. Expect a clear "this code is no longer valid" message, not an order screen.
- [ ] Add the site to the home screen ("Install app" / "Add to Home Screen"). It opens full screen. Note whether the icon looks right: the icons are SVG only, so some phones may show a plain letter instead.
- [ ] Put the phone in airplane mode and open the installed app: the shell should open and show a connection error rather than a blank page.

## 4. Kitchen screen and voice
- [ ] On the real kitchen tablet or TV, open the kitchen screen and press **Enable sound**.
- [ ] Place an order from a phone: you hear the chime and the English announcement. Press Repeat and Test voice.
- [ ] Switch the voice language to Hindi. If it is read in English or with an odd accent, install a Hindi voice on that device (Windows: Settings → Time & language → Speech → Add voices; Android: Settings → Text-to-speech) and test again.
- [ ] Pull the network cable or turn Wi-Fi off for a minute while an order is placed from another device, then reconnect. The missed order appears and is announced once.
- [ ] Leave it running for a few hours at the busiest time. Check it does not go to sleep (set the device to never sleep) and that the volume is right over kitchen noise.

## 5. Printing
- [ ] Print a KOT from the kitchen screen on the real kitchen printer.
- [ ] Print an 80 mm (and 58 mm if you have one) receipt from Billing on the thermal printer. Check the width, that nothing is cut off, and that the rupee amounts print correctly. If PDFs show "Rs.", set `INVOICE_FONT_PATH` to a font file that contains the rupee sign (for example Noto Sans) and restart.
- [ ] Print an A4 invoice. Check the restaurant name, address, GSTIN, FSSAI number and the CGST/SGST split against your accountant's expectations.

## 6. Email and WhatsApp
- [ ] With real `SMTP_*` settings: use Forgot password and "Email invoice". Check both arrive (and not in spam), and the invoice link opens.
- [ ] "Share on WhatsApp" opens WhatsApp with the invoice link prefilled; the link opens the PDF from a different phone.

## 7. Money and tax review (with your accountant)
- [ ] Settings → tax rules match what you actually charge (the app has no built-in GST rates).
- [ ] Place one order per tax rate you use and compare the invoice with a hand calculation.
- [ ] Run Reports → GST report and Profit & loss for a test period and ask your accountant to confirm the definitions (the pages explain them). Profit is an estimate on a cash basis, not an accounting statement.
- [ ] Reports → export one report as CSV, Excel and PDF; open the Excel file in real Excel and check numbers are numbers, and that the PDF is readable.

## 8. Security and operations
- [ ] Sign in with each seeded role and confirm each sees only what it should. Then **delete or change every seeded account** (the demo password is public in the README).
- [ ] Confirm production start-up refuses weak secrets: set a 10-character `JWT_ACCESS_SECRET` and check the API refuses to start. Restore the real value.
- [ ] From another network, open `https://<api>/api/docs`: it should be a 404 unless you set `DOCS_ENABLED=true`.
- [ ] Check cookies in the browser dev tools: the refresh cookie is `HttpOnly` and `Secure`.
- [ ] Take a database backup, restore it into a scratch database and open the app against it ([DEPLOYMENT.md](DEPLOYMENT.md) section 7). A backup you have never restored is not a backup.
- [ ] Look at the API logs while placing an order; make sure no card numbers, tokens or passwords appear.

## 9. Branches (only if you run more than one)
- [ ] Create a second branch with its own tables, menu, staff and stock.
- [ ] Sign in as a manager of branch A: you cannot see branch B's orders, tables, expenses or reports (even by editing the address).
- [ ] Sign in as the owner: the dashboard "All branches" view equals the sum of the two single-branch views.

## Record problems
For each failure write down the screen, what you did, what you expected, and the time. Server logs and the Audit log (Staff → Audit log) usually show the cause.
