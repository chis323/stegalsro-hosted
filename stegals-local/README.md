# Stegals – women's collection store (local database edition)

Storefront + admin panel with email/password accounts and a local SQLite database.
Prices and orders are stored in RON. Card payments use Stripe Checkout; cash on delivery is also available. Order notifications are sent to stegalsclothingstore@gmail.com.
Requires Node.js 22.13 or newer and npm (https://nodejs.org).

## Run
**Windows:** extract the zip first (right-click > Extract All - do not run files from inside the zip), install Node.js, copy `.env.example` to `.env`, add the Stripe and Gmail settings below, then double-click `start.bat`. Do not double-click `server.js`: Windows would open it with Windows Script Host and show a syntax error.

**Any system:**
    cd stegals-local
    cp .env.example .env    # edit .env and enter your private keys
    npm install
    npm start
Open http://localhost:3000

## Payments and order email setup
1. In Stripe, copy the secret API key into `STRIPE_SECRET_KEY`. Start with a test key (`sk_test_...`); use a live key only when the shop is ready to accept real payments. Stripe Checkout collects and processes card details on Stripe's hosted payment page.
2. Set `SITE_URL` to the public HTTPS address of the shop when deployed. Keep `http://localhost:3000` for local work.
3. Add a Stripe webhook at `SITE_URL/api/stripe/webhook` for the `checkout.session.completed` event, then copy its signing secret to `STRIPE_WEBHOOK_SECRET`.
4. Enable 2-Step Verification on the Stegals Gmail account, create a Google App Password, and set it as `MAIL_APP_PASSWORD`. `MAIL_USER` should be `stegalsclothingstore@gmail.com`. Order details are sent from that account to the same company address.
5. Keep `.env` private. It contains credentials and is excluded from the project archive by `.gitignore`.

The sample prices were converted from euros using the BNR rate of 5.3421 lei per euro (3 December 2026). Free shipping starts at 300 lei. Under the threshold, FAN Courier costs 25 lei, Easybox 17 lei, FANbox 17 lei, and Shop pick-up is free. Shipping is free for all delivery choices over the threshold.

## First steps
1. Click **Sign in > Create an account**. **The first account ever registered becomes the admin** - register as yourself first.
   (To make a different email the admin, start with `ADMIN_EMAIL=you@example.com node server.js` and register with it.)
2. As admin you see an **Admin** button: add / edit / delete products, set stock, upload photos, manage orders.
3. Customers register, add their phone + address at checkout, and place orders (pay on delivery / pick-up).
   Orders appear in **Admin > Orders**. Marking an order Confirmed/Delivered subtracts stock.

## Product pages
Click any product to open its page (photo, price, size picker, description, composition, care, shipping & returns). In the admin product form, fill in **Sizes** (e.g. `S, M, L`), **Composition** and **Care** to show them. Products created before this update just won't show those sections until you edit them.

## Where things are stored
- `data/stegals.db` - SQLite database (accounts with scrypt-hashed passwords, products, orders). Back up this file.
- `uploads/` - product photos.
- Starter products are added only when the database is empty. Delete `data/` to start fresh.

## Options (environment variables)
- `PORT` (default 3000)
- `ADMIN_EMAIL` - this email becomes admin when it registers
- `SECURE_COOKIES=1` - set when serving over HTTPS
- `SITE_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MAIL_USER`, `MAIL_APP_PASSWORD`, `MAIL_FROM` - Stripe and order email configuration

## Letting customers reach it
"Local" means the database lives on the computer running `server.js`. Customers can only order while that computer is on and reachable:
- Same Wi-Fi: share `http://<your-computer-ip>:3000`
- Internet: run it on a small server (VPS) behind HTTPS (e.g. Caddy or nginx), or use a tunnel such as Cloudflare Tunnel. Set `SECURE_COOKIES=1`.

## Files
- `server.js` - web server, API, SQLite, sign-in, access rules (customers can't edit products or read others' orders)
- `public/index.html` - the store; `public/app-api.js` - talks to the server and shows the sign-in dialog

## Nume și categorii

Baza SQLite adaugă automat coloanele `family_name` și `given_name`, fără a șterge conturile existente. Pentru numele vechi, câmpurile sunt precompletate presupunând formatul anterior Nume Prenume (primul cuvânt = nume); corectează-le în Setări profil dacă este necesar. Comenzile folosesc în continuare numele complet.

În Administrare → Adaugă/Editează produs, selectează Destinat: Femei, Bărbați sau Unisex. Produsele vechi fără destinație sunt afișate la Femei, conform catalogului anterior; verifică și reclasifică unde este cazul. Produsele unisex apar în ambele colecții. Nu sunt introduse produse fictive pentru bărbați.
