# Contributing

Thanks for considering a contribution to FanMidCommerce. This project is
early-stage — a single store codebase being generalized into a reusable
boilerplate (see `Guide.md` for the direction) — so expect some rough edges
and feel free to ask questions in an issue before sending a large PR.

## Getting set up

Follow the [README's local setup](./README.md#local-setup) section. In short:

```bash
npm install
cp .env.example .env.local   # fill in real values
npm run dev
```

## Before you open a PR

```bash
npm run lint
npm test
npm run build
```

All three should pass. CI runs the same three checks on every pull request.

## Making changes

- **Engine vs. UI:** see `docs/NEW-CLIENT-SETUP.md` §0 for which parts of the
  codebase are the reusable commerce engine (auth, products, checkout, orders,
  payments, admin) versus the customizable storefront UI. Changes to the
  engine affect every client deployment of this boilerplate — be extra
  careful there, especially around payments, auth, and order finalization.
- **Server-side pricing:** never trust a price, total, or stock count sent
  from the client. `src/lib/orders.ts`'s `recomputeOrderPricing` is the single
  source of truth for order totals — if you touch checkout or pricing, make
  sure it still recomputes from the database.
- **Tests:** add or update a test in `tests/` for any change to payment
  verification, order finalization, stock, or coupon logic. Tests mock
  Mongoose models and the Resend client — never hit a live database, Paystack,
  or Resend. See the existing tests in `tests/` for the mocking pattern.
- **Secrets:** never commit `.env.local` or any real key. If you add a new
  environment variable, also add it (with a placeholder) to `.env.example`
  and document it in the README's environment variables table.

## Commit messages

Keep them short and describe the *why*, not just the *what*. Reference an
issue number if there is one.

## Reporting a security issue

Do **not** open a public issue for a security vulnerability. See
[`SECURITY.md`](./SECURITY.md).
