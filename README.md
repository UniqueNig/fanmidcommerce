# FanMidCommerce

A reusable, full-stack e-commerce codebase with Paystack payments built in. It's
meant to be duplicated per client: you reuse the commerce engine (auth,
products, cart, checkout, orders, payments, admin dashboard) and redesign only
the storefront UI.

**Status: early-stage.** This started as a single store (FanMid) and is being
generalized into a boilerplate. Expect some rough edges — see `Guide.md` for
the direction, and the open items below before you run it for a real client.

Who it's for: developers who build e-commerce sites for small businesses (for
example, Nigerian SMEs using Paystack and WhatsApp-first ordering habits) and
don't want to rebuild checkout, stock, and auth from scratch every time.

## Features

Confirmed in the code (see file references):

- **Storefront** — home, shop with server-side filter/sort/pagination, product
  pages with variants (colours with their own image sets, per-size stock,
  multi-image gallery), cart, checkout, order success, search, static pages
  (about/FAQ/privacy/terms/shipping).
- **Checkout & payments (Paystack)** — server-initialized transactions
  (`app/api/paystack/initialize`), a signature-verified webhook
  (`app/api/paystack/webhook/route.ts`) that finalizes orders even if the
  customer closes the tab, and a client-side verify path on the success page.
  Both paths share one idempotent, race-safe `finalizePaidOrder` function
  (`src/lib/orders.ts`) — pricing is always recomputed server-side from the
  database, never trusted from the client.
- **Coupons** — percent or fixed-amount, optional minimum subtotal and expiry,
  validated server-side at checkout (`src/lib/coupon.ts`).
- **Stock management** — strict reservation on unpaid order creation (never
  oversells), decrement on confirmed payment, and automatic "back in stock"
  email alerts when an admin restocks a sold-out item/size.
- **Auth** — JWT-based, separate cookies for customers and admins, email +
  password login, registration, forgot/reset password. Route protection via
  `proxy.ts` (Next.js 16's renamed middleware, Edge-safe payload check) plus
  real signature verification and per-resolver role checks in
  `app/api/graphql/route.ts` and the GraphQL resolvers.
- **Admin dashboard** — products, categories, coupons, orders (with status
  emails to the customer), customers, reviews, shipping methods, team,
  testimonials, subscribers, admins, and store settings.
- **Customer dashboard** — order history, saved addresses, profile, password
  change.
- **Reviews** — verified-purchase gated (`src/graphql/resolvers/reviewResolver.ts`).
- **Email (Resend)** — order confirmation, admin new-order alert, order-status
  updates, password reset, welcome email for auto-created guest accounts, and
  back-in-stock notifications.
- **Image uploads (Cloudinary)** — unsigned upload preset for admin product and
  team photos.
- **Rate limiting** — contact form, newsletter signup, and back-in-stock form;
  in-memory by default, or shared across instances via Upstash Redis if
  configured (`src/lib/rateLimit.ts`).
- **Analytics** — Vercel Analytics, page views automatically, custom events
  (add-to-cart, begin-checkout, purchase) once Web Analytics is enabled on the
  Vercel project.
- **SEO** — sitemap, robots.txt, Open Graph image, per-page metadata.

## Tech stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript
- **API:** GraphQL via Apollo Server, served from a single Next.js route
  handler (`app/api/graphql/route.ts`), consumed by Apollo Client
- **Database:** MongoDB via Mongoose
- **Auth:** jsonwebtoken + bcryptjs
- **Payments:** Paystack (REST API, server-side only — no client-side Paystack
  key is used)
- **Email:** Resend
- **Images:** Cloudinary (unsigned uploads)
- **Styling:** Tailwind CSS v4
- **Forms:** Formik + Yup

### Architecture: engine vs. storefront UI

The codebase is split into two layers (see `docs/NEW-CLIENT-SETUP.md` for the
full breakdown):

- **Commerce engine (reuse as-is across clients):** `src/models/*`,
  `src/graphql/*`, `src/features/*/graphql`, `src/lib/*`, `src/services/*`,
  `src/context/*`, `app/api/*`, `app/(admin)/*`, `app/(auth)/*`,
  `app/(dashboard)/*`. This is the part that talks to the database and
  processes orders/payments.
- **Storefront UI (redesign per client):** `app/(public)/*`, `src/sections/*`,
  `src/components/layout/*`, `src/components/shop/*`,
  `src/features/products/components/*`, `src/components/ui/*`,
  `src/themes/*` + `app/globals.css`.

One brand config file, `src/config/site.ts`, controls the store name, tagline,
contact details, social links, payment reference prefix, theme choice, and
homepage section order — rebranding a client copy mostly means editing that
one file plus the storefront UI layer.

## Local setup

1. **Clone and install**

   ```bash
   git clone <this-repo-url>
   cd fanmidcommerce
   npm install
   ```

2. **Environment variables** — copy the example file and fill in real values:

   ```bash
   cp .env.example .env.local
   ```

   See the [table below](#environment-variables) for what each one does.

3. **Database** — point `MONGO_DB_URI` at a MongoDB instance (Atlas or local).
   Shipping methods, team members, and testimonials auto-seed on first page
   load; there's nothing else to migrate for a fresh database.

4. **Run the dev server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

5. **Create the first admin account.** There's no public admin sign-up (the
   registration form always creates a normal "user"), so the first admin has
   to be created directly:

   ```bash
   npm run create:admin -- "Full Name" you@store.com "StrongPassword123"
   ```

   This bcrypt-hashes the password and inserts (or promotes) that user as a
   `superadmin`. Pass `admin` as a 4th argument for a non-superadmin account.
   Log in at `/admin/login`. Once you have one admin, you can add more from
   the admin dashboard's **Admins** page.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `MONGO_DB_URI` | Yes | MongoDB connection string. Use a separate database per client/environment. |
| `JWT_SECRET` | Yes | Long random string used to sign auth tokens. Change it per deployment. |
| `NEXT_PUBLIC_SITE_URL` | Yes | Public site URL. Used in SEO metadata, sitemap, and links inside emails. |
| `PAYSTACK_SECRET_KEY` | Yes | Paystack secret key (`sk_test_...` / `sk_live_...`). Used server-side only — initializing transactions, verifying the webhook signature, and verifying payments. |
| `RESEND_API_KEY` | Yes | Resend API key, used for all transactional email. |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Yes | Your Cloudinary cloud name, for admin image uploads. |
| `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` | No | Unsigned upload preset name. Defaults to `fanmid_products` if unset — that preset must exist in your Cloudinary account either way. |
| `RESEND_FROM` | No | `Your Shop <noreply@yourdomain.com>` — needs a verified domain in Resend. Falls back to a Resend default sender if unset. |
| `EMAIL_OVERRIDE` | No | Redirect all outgoing email to this address. For sandbox/testing only — leave unset in production. |
| `CONTACT_EMAIL` | No | Where contact-form submissions and new-order admin alerts go, if not overridden by `/admin/settings`. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | No | Shared rate limiting across serverless instances. Without these, an in-memory fallback is used — nothing breaks. |

Full deployment notes (Paystack go-live, Resend domain verification, Vercel
analytics, rate limiting) are in [`DEPLOY.md`](./DEPLOY.md).

## Rebranding for a new client

Edit `src/config/site.ts` — name, legal name, logo wordmark, tagline, SEO
defaults, contact details, social links, payment reference prefix, theme, and
homepage section order. Then redesign the storefront UI layer listed above.
The full runbook, including which files to touch and which to leave alone, is
in [`docs/NEW-CLIENT-SETUP.md`](./docs/NEW-CLIENT-SETUP.md).

## Deployment

See [`DEPLOY.md`](./DEPLOY.md) for the full Vercel deployment checklist
(environment variables, Paystack go-live, Resend domain verification,
Cloudinary preset, admin account, smoke test).

## Testing

```bash
npm test
```

Tests cover the Paystack webhook, order finalization, stock management, and
coupon validation using mocks / an in-memory database — no live Paystack,
Resend, or production database calls. See `CONTRIBUTING.md` for details on
adding more.

## Contributing

See [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## Security

See [`SECURITY.md`](./SECURITY.md) for how to report a vulnerability.

## License

MIT — see [`LICENSE`](./LICENSE).
