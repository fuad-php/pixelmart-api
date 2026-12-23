# PixelMart — REST API (Express 5 + MongoDB)

Backend for **PixelMart**, a multi-vendor marketplace where creators sell digital products (website templates, UI kits, source code, graphics, illustrations, e-books, presentation templates, audio & video).

This service owns the catalog, checkout, Stripe payment verification, private file delivery, reviews, dashboards, role-based access control and the Gemini-powered product finder. Authentication (Better Auth) lives in the Next.js client; this API verifies the JWTs it issues.

| | |
| --- | --- |
| **Live API** | `https://pixelmart-api.onrender.com` _(update after Render deploy)_ |
| **Client** | `https://pixelmart.vercel.app` _(update after Vercel deploy)_ |
| **Repository** | `server/` (this repo) · `client/` (Next.js frontend) |
| **Health check** | `GET /api/health` |

## Demo accounts (created by `npm run seed`)

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@pixelmart.dev` | `Admin@123` |
| Seller | `seller1@pixelmart.dev` … `seller4@pixelmart.dev` | `Seller@123` |
| Buyer | `buyer1@pixelmart.dev` … `buyer4@pixelmart.dev` | `Buyer@123` |
| Blocked buyer | `blocked@pixelmart.dev` | `Buyer@123` |
| Applicant buyer | `applicant@pixelmart.dev` | `Buyer@123` |
| Rejected applicant | `rejected@pixelmart.dev` | `Buyer@123` |

Seed data: 8 categories, 29 products (24 approved + pending/rejected/archived examples), 47 paid orders & payments, 21 reviews, coupons `PIXEL10` (10% off), `WELCOME5` ($5 off), `EXPIRED10` (expired), `LIMITED` (usage-capped), seller applications, wishlists, product updates and placeholder private-file keys.

## Features

**Catalog & discovery**
- Server-side search (`q`), filters (`category`, `minPrice`, `maxPrice`, `rating`, `fileType`), sorting (`newest`, `price_asc`, `price_desc`, `rating`, `best_selling`, `popular`) and pagination with `meta` (`page`, `limit`, `total`, `totalPages`, `hasNext`, `hasPrev`) on every list endpoint.
- Product detail with seller card, related products and `purchased` flag; public creator storefronts; aggregated home payload (featured, trending, new, best sellers, creators, reviews, stats).
- MongoDB text + compound indexes; dashboards built with aggregation pipelines only.

**Payments (Stripe, server-authoritative)**
- `POST /api/buyer/orders/checkout` prices the cart on the server (never trusts client totals), validates coupons, creates a pending order + payment and a Stripe Checkout Session.
- `POST /api/payments/verify` re-reads the Checkout Session from Stripe and finalizes the order idempotently; `POST /api/payments/cancel` marks a pending checkout cancelled.
- `POST /api/payments/webhook` (raw body, signature verified) handles `checkout.session.completed`, `async_payment_succeeded`, `async_payment_failed`, `expired`.
- There is **no manual "mark as paid"** endpoint anywhere.

**Private files (Cloudinary)**
- Sellers upload a private raw file (`POST /api/seller/uploads/product-file`) and receive a short-lived signed upload token; the file key is stored on the product but never exposed publicly.
- Buyers who own a paid order receive a short-lived signed download URL via `GET /api/downloads/:productId`, which also increments the download counter / purchase record. Non-owners get `403`.

**Roles & moderation**
- Exactly three roles: `buyer`, `seller`, `admin`. Every route is protected by `verifyToken` + `verifyBuyer` / `verifySeller` / `verifyAdmin`; handlers add ownership checks.
- Blocking an account (`PATCH /api/admin/users/:id/status`) takes effect on the user's very next request.
- Last-active-admin guard: the final active admin cannot be blocked or demoted.
- Seller application workflow (buyer applies → admin approves → role becomes `seller`), product moderation (approve / reject with reason / archive / delete), verified-seller badge requests & approval, review moderation, coupon & category management.

**Dashboards (MongoDB aggregation)**
- Buyer overview, orders, library, downloads, reviews.
- Seller overview, monthly sales, earnings with platform commission (`PLATFORM_COMMISSION_RATE`, default 10%), best sellers, reviews.
- Admin overview (revenue, orders, users, registrations, category share…), users, seller applications, verifications, products, orders, payments, reviews, coupons, categories.

**AI (Gemini)**
- `POST /api/ai/recommend` sends the shopper's brief plus a compact JSON catalog to Gemini (`@google/genai`, `v1beta`) and returns up to 6 catalog-grounded picks with a short reason each. Reasoning is disabled (`thinkingBudget: 0`) for speed; if the primary model is overloaded a fallback model is tried, and if Gemini is unavailable a deterministic keyword-overlap ranking answers with `source: "fallback"` + a `notice`.

**Optional features (all five)**
- Wishlist, product comparison (client store + product IDs), coupons, seller verification badge, product update notifications for buyers who purchased. Also embedded as sub-documents on existing collections (see Data model), keeping six domain collections.

## Tech stack & npm packages

| Package | Version | Why |
| --- | --- | --- |
| `express` | ^5.3.0 | HTTP framework (async errors, modular routers) |
| `mongoose` | ^9.13.6 | MongoDB ODM, schemas, indexes, aggregation |
| `jose` | ^6.3.1 | Verify Better Auth EdDSA JWTs against remote JWKS |
| `better-auth` | ^1.7.31 | Used only in the seed script (`hashPassword`) to create Better Auth-compatible credentials |
| `stripe` | ^23.4.0 | Checkout Sessions, retrieval/expiry and webhook signature verification |
| `cloudinary` | ^2.12.0 | Product images + private raw product files |
| `multer` | ^2.5.0 | Multipart uploads kept in memory before streaming to Cloudinary |
| `@google/genai` | ^3.12.0 | Gemini product recommendations |
| `zod` | ^4.6.7 | Request validation schemas + env validation |
| `cors` | ^2.8.6 | Strict origin allowlist (`CLIENT_URL`) |
| `helmet` | ^9.0.0 | Security headers |
| `compression` | ^1.8.2 | Response compression |
| `express-rate-limit` | ^8.7.6 | Global, write, checkout, upload and AI limiters |
| `morgan` | ^1.12.1 | Request logging |
| `dotenv` | ^18.0.10 | Env loading |
| `mongodb-memory-server` (dev) | ^12.1.0 | `npm run db:memory` for an offline local MongoDB |

## Project structure

```
src/
  app.js                  Express app: helmet, cors, compression, raw webhook, routers, 404 + error handler
  server.js               Boot: connect DB → listen → graceful shutdown
  config/                 env (zod), constants, db, stripe, cloudinary, gemini
  middlewares/            auth (JWT + roles), error, rateLimit, upload (multer), validate (zod)
  models/                 User, Product, Order, Payment, Review, SellerApplication
  modules/
    products/             public catalog/detail/home, seller product CRUD, admin moderation
    categories/           public list + admin CRUD
    coupons/              validate + admin CRUD (stored on the admin platform doc)
    orders/ payments/     checkout, Stripe verify/cancel/webhook, buyer + admin order/payment views
    downloads/            signed private-file delivery
    reviews/              buyer CRUD, seller view, admin moderation
    wishlist/             buyer wishlist
    seller-applications/  buyer apply + admin approve/reject
    stats/                buyer/seller/admin dashboards + admin users & verifications
    users/                /users/me + admin user management
    uploads/              image upload + private product-file upload
    ai/                   Gemini recommendations with heuristic fallback
    contact/              contact form (stored on the platform doc)
    platform/             embedded platform config (categories, coupons, contact inbox)
  scripts/                seed.js, dev-mongo.js
  utils/                  ApiError, asyncHandler, response helpers, pagination, serializers, signedToken, slugify
  docs/AUTH.md            How Better Auth tokens are verified by Express
```

## Data model (six domain collections)

| Collection | Notes |
| --- | --- |
| `user` | Better Auth user document extended with `role`, `status`, seller profile fields, `verification` sub-document, `wishlist` (product refs), `purchasedProducts` (for update badges), `appliedCoupons` |
| `products` | Pricing in integer cents (`price`, `discountPrice`, `effectivePrice`), `status` (`pending/approved/rejected/archived`), `rejectionReason`, `ratingAvg`, `ratingCount`, `totalSales`, `file { key, name, format, bytes }` (`key` never serialized publicly), `updates[]` (product update notifications) |
| `orders` | `orderNumber`, `buyerId`, `items[]` (product snapshot, sellerId, price, commission), `subtotal`, `discount`, `total`, `couponCode`, `status` (`pending/paid/failed/cancelled`) |
| `payments` | `orderId`, `buyerId`, `provider: 'stripe'`, `sessionId`, `paymentIntentId`, `amount`, `status`, sanitized gateway details |
| `reviews` | `productId`, `buyerId`, `orderId`, `rating` 1–5, `comment`, `status` (`visible/removed`), one review per buyer/product |
| `sellerApplications` | `userId`, `storeName`, `portfolioUrl`, `message`, `status`, `reviewNote` |

Better Auth infrastructure collections (`session`, `account`, `jwks`, `verification`) live in the same database and are managed by Better Auth. Platform config (default categories, coupons, contact messages) is embedded on an admin user's `platformConfig` field (`modules/platform/platform.service.js`).

## API surface (`/api`)

Envelope: success `{ success: true, data, meta?, message? }`; error `{ success: false, message, code, errors?: [{ field, message }] }`.

### Public
| Method & path | Description |
| --- | --- |
| `GET /api/health` | Status, DB state, uptime, enabled feature flags & warnings |
| `GET /api/home` | Aggregated home payload |
| `GET /api/categories` | Active categories with product counts |
| `GET /api/products` | Search / filter / sort / paginate approved products |
| `GET /api/products/:slug` | Product detail + seller + related + `purchased` |
| `GET /api/products/:slug/reviews` | Paginated visible reviews + rating summary |
| `GET /api/sellers/featured` | Featured verified/high-rated sellers |
| `GET /api/sellers/:id` | Creator storefront + paginated approved products |
| `POST /api/ai/recommend` | Gemini (or heuristic fallback) recommendations |
| `POST /api/contact` | Contact form message |
| `POST /api/payments/webhook` | Stripe webhook (raw body, signed) |

### Buyer — `verifyToken` + `verifyBuyer`
| Method & path | Description |
| --- | --- |
| `GET /api/users/me` | Current profile |
| `POST /api/coupons/validate` | Validate coupon against cart server-side |
| `POST /api/buyer/orders/checkout` | Create pending order + Stripe Checkout Session |
| `GET /api/buyer/orders` · `GET /api/buyer/orders/:id` | Order history / single order + payment |
| `POST /api/payments/verify` · `POST /api/payments/cancel` | Verify/cancel a checkout session |
| `GET /api/buyer/overview` | Buyer dashboard aggregation |
| `GET /api/downloads/:productId` | Signed private-file URL (owner only) |
| `GET /api/wishlist` · `POST/DELETE /api/wishlist/:productId` | Wishlist |
| `GET /api/reviews/mine` · `GET /api/reviews/eligible` · `POST /api/reviews` · `PATCH/DELETE /api/reviews/:id` | Verified-purchase reviews |
| `POST /api/seller-applications` · `GET /api/seller-applications/me` | Apply to become a seller |

### Shared authenticated — `verifyToken`
| Method & path | Description |
| --- | --- |
| `PATCH /api/users/me` | Update name/avatar/bio (strict schema: role/status rejected) |
| `POST /api/uploads/image` | Upload a product image (rate-limited) |

### Seller — `verifyToken` + `verifySeller`
| Method & path | Description |
| --- | --- |
| `GET /api/seller/overview` · `/sales` · `/earnings` · `/reviews` | Dashboard aggregations |
| `GET /api/seller/products` · `POST /api/seller/products` · `GET/PATCH/DELETE /api/seller/products/:id` · `POST /:id/archive` · `POST /:id/updates` | Product management (edits to approved products re-enter moderation; updates notify buyers) |
| `POST /api/seller/uploads/product-file` | Private file upload → signed upload token |
| `GET/PATCH /api/seller/profile` | Storefront profile |
| `GET/POST /api/seller/verification` | Verification badge request/status |

### Admin — `verifyToken` + `verifyAdmin`
| Method & path | Description |
| --- | --- |
| `GET /api/admin/overview` | Platform dashboard aggregation |
| `GET /api/admin/users` · `GET /api/admin/users/:id` · `PATCH /api/admin/users/:id/role` · `PATCH /api/admin/users/:id/status` | User management (last-admin guard) |
| `GET /api/admin/seller-applications` · `PATCH /api/admin/seller-applications/:id` | Approve / reject applications |
| `GET /api/admin/verifications` · `PATCH /api/admin/verifications/:userId` | Approve / reject verification badge requests |
| `GET /api/admin/products` · `PATCH /api/admin/products/:id/status` | Moderation (approve / reject with reason / archive / delete) |
| `GET /api/admin/orders` · `GET /api/admin/orders/:id` | Order monitoring |
| `GET /api/admin/payments` · `GET /api/admin/payments/:id` | Payment monitoring (sanitized gateway details) |
| `GET /api/admin/reviews` · `DELETE /api/admin/reviews/:id` | Review moderation |
| `GET/POST /api/admin/coupons` · `PATCH/DELETE /api/admin/coupons/:id` | Coupons |
| `GET/POST /api/admin/categories` · `PATCH/DELETE /api/admin/categories/:id` | Categories |

## Environment variables

See [`.env.example`](.env.example). Never commit real values.

| Variable | Required | Public? | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV`, `PORT` | no | – | Runtime (defaults `development`, `5000`) |
| `MONGODB_URI`, `MONGODB_DB_NAME` | **yes** | secret | Atlas connection string + database name |
| `CLIENT_URL` | **yes** in prod | – | Comma-separated browser origins allowed by CORS |
| `BETTER_AUTH_URL` | **yes** | – | Better Auth base URL; must equal the client's value (JWT `iss`/`aud`, JWKS URL) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | for payments | secret | Checkout + webhook (test mode supported) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | for uploads/downloads | secret | Images (public) + product files (private raw) |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS`, `GEMINI_API_VERSION` | for AI | secret (key) | Recommendations; defaults `gemini-3.1-flash-lite` → `gemini-3.5-flash`, `v1beta` |
| `PLATFORM_COMMISSION_RATE` | no | – | Commission kept by the platform (default `0.10`) |
| `FILE_SIGNING_SECRET` | recommended | secret | HMAC secret for short-lived private upload/download tokens |
| `RATE_LIMIT_MAX` | no | – | Global API requests per IP per 15 min (default `600`) |
| `SEED_ADMIN_*`, `SEED_DEMO_PASSWORD`, `ALLOW_PROD_SEED` | seed only | secret | Demo credentials for `npm run seed` (`ALLOW_PROD_SEED=true` required in production) |

Features degrade gracefully: when Stripe/Cloudinary/Gemini keys are missing the server still boots, `/api/health` reports the flags and warnings, checkout returns `503 PAYMENTS_NOT_CONFIGURED`, downloads/uploads return `503 STORAGE_NOT_CONFIGURED`, and the AI finder uses its heuristic fallback.

## Local setup

```bash
cd server
cp .env.example .env          # fill MONGODB_URI, BETTER_AUTH_URL, keys
npm install
npm run seed                  # demo users, products, orders, reviews, coupons
npm run dev                   # http://localhost:5000  (node --watch)
```

No local MongoDB? Start the bundled in-memory server in a second terminal and point `MONGODB_URI` at it:

```bash
npm run db:memory             # mongodb://127.0.0.1:27017/pixelmart
```

The seed script needs the same `MONGODB_URI`, `MONGODB_DB_NAME` and `BETTER_AUTH_SECRET` as the client (it hashes passwords with Better Auth's own hasher so sign-in works). Set `BETTER_AUTH_URL` + `CLIENT_URL` to your client URL.

## Stripe test-mode setup

1. Put `sk_test_…` in `STRIPE_SECRET_KEY`.
2. Forward webhooks locally and copy the signing secret into `STRIPE_WEBHOOK_SECRET`:

   ```bash
   stripe listen --forward-to localhost:5000/api/payments/webhook
   ```

   Production webhook endpoint: `https://<api-host>/api/payments/webhook` with events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`.
3. Test card: `4242 4242 4242 4242`, any future expiry, any CVC, any postal code. The client redirects to `/payment/success?session_id=…` or `/payment/cancelled`; the order is only marked `paid` after `POST /api/payments/verify` or the signed webhook confirms it with Stripe.

## Challenges — how they are solved

**Challenge 1 — Search, filter, sort, pagination (server-side).** `GET /api/products` builds a Mongo query from `q` (escaped regex across name, tags, short description, category), `category`, price range, minimum rating and `fileType`, maps `sort` to an allow-listed sort object, and returns `{ data: [...], meta: { page, limit, total, totalPages, hasNext, hasPrev } }`. Invalid sort/limit values are rejected with `400` by Zod. Every dashboard list endpoint follows the same `parsePagination` / `buildMeta` contract.

**Challenge 2 — Efficient data access.** Indexes on slug/status/category/price/rating/sellerId, compound indexes for the common sort orders, unique indexes for slug, order number, Stripe session id, seller application per user, review per buyer+product, and the Better Auth user email index.

**Challenge 3 — Aggregation dashboards.** Buyer, seller and admin stats are computed with `Model.aggregate()` pipelines (`$match`, `$group`, `$lookup`, `$unwind`, `$facet`, `$sort`, `$limit`) — revenue/commission, monthly sales series, best sellers, category share, new registrations, top creators, rating distribution.

**Challenge 4 — Auth & RBAC.** Better Auth issues EdDSA JWTs; Express verifies them against the remote JWKS and reloads the user from MongoDB on every request so role changes and blocks apply immediately. See **[src/docs/AUTH.md](src/docs/AUTH.md)** for the full flow and curl checks.

## Deployment (Render)

1. Push this repo, create a Render **Blueprint** from `render.yaml` (or a Web Service: build `npm ci`, start `node src/server.js`, health check `/api/health`, Node 22).
2. Set `MONGODB_URI`, `CLIENT_URL` (e.g. `https://pixelmart.vercel.app`), `BETTER_AUTH_URL` (same as the Vercel app URL), Stripe/Cloudinary/Gemini keys, `FILE_SIGNING_SECRET`.
3. Atlas → Network Access → allow `0.0.0.0/0` (or Render's static IPs).
4. Add a Stripe webhook pointing at `https://<render-host>/api/payments/webhook`.
5. Free tier sleeps after inactivity: ping `https://<render-host>/api/health` every 10 minutes (cron-job.org / UptimeRobot) to avoid cold-start 504s. The client retries idempotent GETs once on `502/503/504`.
6. `ALLOW_PROD_SEED` stays `false`; seed the database from your machine against Atlas (`npm run seed`).

## Production hardening included

- Strict CORS allowlist (no wildcard), `trust proxy`, `helmet`, `compression`, JSON body limit `1mb`.
- Rate limits: global (`RATE_LIMIT_MAX`/15 min), writes 180/15 min, checkout 30/15 min, uploads 60/15 min, AI 12/min; CORS preflight requests are not counted.
- Central error handler mapping `ApiError`, Zod, Multer, Mongoose `CastError`/`DuplicateKey`/`ValidationError` to clean JSON envelopes; stack traces only in non-production.
- Stripe webhook mounted before `express.json()` so signature verification sees the raw body.
- Private product `file.key` never leaves the server; signed URLs expire quickly.
