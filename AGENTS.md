# AGENTS.md — PixelMart API (server)

Working notes for AI agents. Read this first; `README.md` has the full API surface, env table and deployment steps.

## What this is

- Express 5 + MongoDB (Mongoose 9) REST API for **PixelMart**, a multi-vendor marketplace for digital products.
- Auth is **Better Auth** in the sibling Next.js `client/` app. This server verifies the EdDSA JWTs it issues via remote JWKS (`BETTER_AUTH_URL/api/auth/jwks`) and reloads the user from MongoDB on every request, so role changes and blocks apply immediately. Use `better-auth`'s hasher only in the seed script.
- ESM throughout (`"type": "module"`). Node >= 20. No TypeScript, no test runner configured.

## Commands

```bash
npm run dev        # node --watch src/server.js
npm run start      # node src/server.js
npm run seed       # seed demo users/catalog/orders/reviews/coupons
npm run db:memory  # local in-memory MongoDB on mongodb://127.0.0.1:27017/pixelmart
```

Env is validated with Zod at boot (`src/config/env.js`); a missing `MONGODB_URI` exits immediately. Stripe/Cloudinary/Gemini are optional and degrade gracefully — `/api/health` reports the active flags and warnings.

## Layout

```
src/
  app.js                 order matters: helmet → cors → webhook (raw) → express.json → routes → 404 → errorHandler
  server.js              connect DB → listen → graceful shutdown
  config/                env (zod), constants (ROLES, USER_STATUS, PRODUCT_STATUS…), db, stripe, cloudinary, gemini
  middlewares/           auth (verifyToken/verifyAdmin/verifySeller/verifyBuyer/optionalAuth), error, rateLimit, upload, validate
  models/                User, Product, Order, Payment, Review, SellerApplication
  modules/<domain>/      *.routes.js + *.service.js  (one router file may export several routers)
  scripts/               seed.js, dev-mongo.js
  utils/                 ApiError, asyncHandler, response (sendSuccess/sendCreated/sendNoContent), pagination, serializers, signedToken, slugify
  docs/AUTH.md           JWT verification flow + curl checks
```

## Conventions

- **Response envelope:** success `{ success: true, data, meta?, message? }` via `sendSuccess`/`sendCreated`; errors `{ success: false, message, code, errors?: [{ field, message }] }` via `ApiError` + central `errorHandler`. Paginated lists spread `{ meta: buildMeta(...) }`.
- Async route handlers must be wrapped in `asyncHandler`. Validation via Zod schemas passed to the `validate` middleware (`src/middlewares/validate.js`).
- Routers are mounted in `src/app.js`. Everything under `/api` is public unless the router adds auth; roles are enforced per-route with `verifyToken` + `verify*`.
- Private product `file.key` must never be serialized publicly — check `utils/serializers.js` when adding product fields.
- Dashboards/stats use `Model.aggregate()` only.
- Six domain collections, no new collections: wishlist, coupons, contact messages, product updates and platform config are embedded (platform config lives on an admin user's `platformConfig`, see `modules/platform/platform.service.js`).

## Invariants — do not break

- **No manual "mark as paid" endpoint.** Orders become `paid` only via `POST /api/payments/verify` or the signed Stripe webhook (`POST /api/payments/webhook`, raw body, mounted before `express.json()`). Both paths must stay idempotent.
- **Server-authoritative pricing:** checkout re-prices the cart from DB and validates coupons; never trust client totals.
- **Money is integer cents** (`price`, `discountPrice`, `effectivePrice`). Seller commission comes from `PLATFORM_COMMISSION_RATE` (default `0.10`).
- **Three roles only:** `buyer`, `seller`, `admin`. Last-active-admin guard must remain (admin cannot block/demote the final active admin).
- **Blocking** (`PATCH /api/admin/users/:id/status`) takes effect on the user's next request because auth reloads the DB user.
- **Private files:** owners of a paid order get short-lived HMAC-signed URLs (`FILE_SIGNING_SECRET`) from `GET /api/downloads/:productId`; non-owners `403`. Upload keys/tokens are signed with `utils/signedToken.js`.
- CORS is a strict allowlist from `CLIENT_URL` (no wildcard). Rate limiters are layered; CORS preflights are skipped.

## Gotchas

- `express@5` rejects/automatically forwards rejected async handlers, but keep `asyncHandler` for consistency and explicit error context.
- Seed passwords are hashed with Better Auth's own hasher; if sign-in fails after re-seeding, check `BETTER_AUTH_SECRET` / auth config in the client workspace.
- `GEMINI_MODEL` defaults to `gemini-3.1-flash-lite` with `gemini-3.5-flash` fallback; reasoning is disabled for speed and there is a deterministic keyword-overlap fallback (`source: "fallback"`).
- Don't commit real secrets; `.env` is local only, `.env.example` is the template.
