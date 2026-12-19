# Changelog

All notable changes to `better-auth-mollie`. The project follows [semantic versioning](https://semver.org); until 1.0, a minor version may break things, and every release says so here.

## Unreleased

No breaking changes and no schema changes.

- Built with tsdown instead of tsup, which cannot build type declarations on TypeScript 7. The entry points are the same.
- Tested on Prisma 7. Prisma with MySQL still has the problem described under 0.2.1.
- The SvelteKit example is gone.

## 0.2.1

No breaking changes and no schema changes.

- A released subscription lock is stored as `NULL` instead of the Unix epoch, which MySQL's TIMESTAMP rejects. Existing rows need no migration.
- Do not use Prisma with MySQL: a guarded update that loses to another writer can return a stale row there, which breaks the plugin's locks. See [Known limits](README.md#known-limits); `pnpm test:prisma-mysql-contract` reproduces it.
- The billing tests run in CI on SQLite, PostgreSQL and MySQL through Kysely, Drizzle and Prisma. `pnpm test:adapters` runs them locally, with databases from `test/compose.yaml`.
- The clock-driven transitions have their own module, and [docs/billing-lifecycle.md](docs/billing-lifecycle.md) describes the lifecycle and the rules the code relies on.

## 0.2.0

No breaking changes and no schema changes.

- The purpose recorded with a payment (`molliePayment.purpose`) now decides how it is handled, over its Mollie metadata. A payment imported from earlier billing, such as a trial's verification payment without the plugin's metadata, is then handled as what it was: a chargeback of it no longer suspends the trial. A first payment whose recorded purpose does not match its trial terms starts nothing: it stays unprocessed and is logged.
- `subscription.refundDescription`: the description of the refunds the plugin makes (duplicates and verification payments), e.g. in the customer's language.
- README: the indexes the sync needs on a large `molliePayment` table, and that charged-back payments keep their sales invoice (the plugin issues no credit notes).

## 0.1.0

The first public release. See [Known limits](README.md#known-limits).

- Subscriptions for users and organizations through Mollie: checkout with a mandate, recurring charges with the Subscriptions API, cancel at period end and restore, the same API as `@better-auth/stripe`.
- Plan changes: upgrades right away with a pro-rata charge, downgrades from the next period; archived plans for price changes.
- Trials with a verification payment, optionally refunded (`refundVerificationPayment`), lasting a number of days or until a date the app decides (`getTrialEnd`).
- Failed payments: `past_due` with a grace period, then `unpaid`; recovery through a new checkout. Chargebacks of the current period count as failed charges (`onChargeback`).
- Safety: a write-ahead journal for every Mollie call, row locks with fencing, duplicate payments refunded automatically, and an hourly sync (`syncMollieSubscriptions`) as the fallback for missed webhooks, also for one user or organization at a time.
- VAT per customer through a hook, with an EU VAT helper (`better-auth-mollie/vat`), and optional Mollie sales invoices with Peppol e-invoicing.
- Tested against a stateful fake of the Mollie SDK (on SQLite and Better Auth's memory adapter) and against Mollie test mode with card and iDEAL.
