# Authentication — How Better Auth tokens are verified by Express

PixelMart splits authentication between two runtimes on purpose:

| Runtime | Owns | Does **not** do |
| --- | --- | --- |
| **Next.js** (`client/`, Better Auth at `/api/auth/*`) | Sign-up, sign-in, sessions, password hashing, EdDSA key pair, JWT minting, JWKS | Business authorization |
| **Express** (`server/`) | Verifies every API request, reloads the user from MongoDB, enforces role + ownership + account status, issues private-file signatures | Passwords, sessions, cookies |

The browser never talks to the database for auth and Express never reads a Better Auth session cookie.

## 1. Better Auth setup (client `lib/auth.ts`)

```ts
plugins: [
  jwt({
    jwt: { issuer: baseURL, audience: baseURL, expirationTime: "15m" },
  }),
  nextCookies(),
],
```

- `baseURL` = `BETTER_AUTH_URL` (must be identical in client and server env).
- The `jwt` plugin generates an **EdDSA (Ed25519)** key pair on first use and stores the private key in the `jwks` collection. Public keys are served at `GET /api/auth/jwks` (standard JWKS JSON).
- `GET /api/auth/token` (exposed in the browser as `authClient.token()`) returns `{ token }` — a short-lived (15 minute) JWT signed with the EdDSA private key. **A valid session cookie is required** to obtain one.
- A `hooks.before` middleware on `/token` re-reads the user from MongoDB and throws `403 { code: "ACCOUNT_BLOCKED" }` for blocked accounts, so a blocked user cannot even mint a token from an old cookie.
- `user.additionalFields.role` and `.status` are declared `input: false`, so clients can never set them at sign-up or via update-user. Better Auth defaults new accounts to `role: "buyer"`, `status: "active"`.

## 2. Express verification (server `src/middlewares/auth.js`)

```
Authorization: Bearer <jwt>
        │
        ▼
createRemoteJWKSet(new URL(`${BETTER_AUTH_URL}/api/auth/jwks`))   ← cached, auto-refreshes on kid rotation
        │
        ▼
jwtVerify(token, JWKS, { issuer: BETTER_AUTH_URL, audience: BETTER_AUTH_URL, algorithms: ['EdDSA'] })
        │   → verifies signature, exp, iss, aud
        ▼
User.findById(payload.sub).select('+role +status +email')          ← fresh state on EVERY request
        │
        ├─ missing user           → 401 USER_NOT_FOUND
        ├─ status === 'blocked'   → 403 ACCOUNT_BLOCKED (all activity stops immediately)
        └─ otherwise attach req.user = { id, role, status, email, name }
```

Why reload the user instead of trusting JWT claims?

- **Instant revocation.** Blocking an account, changing a role, or approving a seller application takes effect on the very next request — no 15-minute grace window.
- **No stale roles.** The token only carries the subject (`sub`); `role` always comes from MongoDB.

### Middleware chain

All route modules use the same helpers (exported from `src/middlewares/auth.js`):

| Middleware | Effect |
| --- | --- |
| `verifyToken` | Requires a valid EdDSA JWT, reloads the user, rejects blocked accounts, sets `req.user` |
| `verifyBuyer` | `verifyToken` + `role === "buyer"` (else `403 ROLE_FORBIDDEN`) |
| `verifySeller` | `verifyToken` + `role === "seller"` |
| `verifyAdmin` | `verifyToken` + `role === "admin"` |

Typical usage in a route module:

```js
import { verifyToken, verifySeller } from '../../middlewares/auth.js';

router.use(verifyToken, verifySeller);
```

Public endpoints (`/api/products`, `/api/sellers`, `/api/home`, `/api/categories`, `/api/ai/recommend`, `/api/contact`) do not use `verifyToken`; `POST /api/reviews` and `GET /api/wishlist`-style buyer endpoints use `verifyBuyer`; all `/api/seller/*` routes use `verifySeller`; all `/api/admin/*` routes use `verifyAdmin`.

### Ownership checks (second layer)

Role middleware answers "what kind of user are you?". Every handler that touches an existing document also answers "is this yours?":

- Seller product routes filter by `{ _id, sellerId: req.user.id }` → foreign products return `404`.
- Buyer orders, downloads, wishlist, reviews all filter by `buyerId` / `userId` = `req.user.id`.
- Admin endpoints may touch any user/product/order, except the **last active admin guard**: the last remaining active admin cannot be blocked or demoted (`409 LAST_ADMIN`).
- Admin routes never allow "mark as paid": payments are only finalized by Stripe verification or the signed webhook.

## 3. Client API wrapper (client `lib/api.ts`)

- `getToken()` calls `authClient.token()` and caches the JWT in memory until ~20 seconds before `exp`.
- Every request sends `Authorization: Bearer <token>`.
- On `401` for an authenticated call, the wrapper clears the cache, fetches one fresh token and retries once (covers expiry and JWKS rotation).
- On `403 ACCOUNT_BLOCKED` it clears the token cache and does a full navigation to `/account-blocked`.
- `auth: "optional"` is used by public pages that personalize results when a session happens to exist; `auth: "none"` for purely public calls.

## 4. Role model

Exactly three roles: `buyer`, `seller`, `admin`.

- Public registration always creates a **buyer** (attempts to send `role: "admin"` are ignored by Better Auth).
- A buyer becomes a seller only through the **seller application** flow: `POST /api/seller-applications` → admin `PATCH /api/admin/seller-applications/:id { action: "approve" }`.
- Admins can change roles and block/unblock accounts at `PATCH /api/admin/users/:id/role` and `/status`.
- No endpoint lets a user change their own `role` or `status` (`PATCH /api/users/me` uses a strict Zod schema with only name/avatar/bio and rejects unknown keys).

## 5. Manual verification

```bash
# 1. Sign in through Better Auth (Next.js) and keep the session cookie
curl -i -c cookies.txt -X POST http://localhost:3000/api/auth/sign-in/email \
  -H "Content-Type: application/json" -H "Origin: http://localhost:3000" \
  -d '{"email":"buyer1@pixelmart.dev","password":"Buyer@123"}'

# 2. Exchange the cookie for a 15-minute API JWT
curl -s -b cookies.txt http://localhost:3000/api/auth/token

# 3. Public keys used by Express
curl -s http://localhost:3000/api/auth/jwks

# 4. Call the API
curl -s http://localhost:5000/api/users/me -H "Authorization: Bearer <token>"
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:5000/api/admin/overview -H "Authorization: Bearer <buyer-token>"   # 403
```
