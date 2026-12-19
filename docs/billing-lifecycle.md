# Billing lifecycle

For contributors: how a subscription moves between statuses, and the rules the code relies on.

The `subscription` row decides access and what should be billed. A Mollie payment is applied to that row only if it fits. The status alone does not tell: the payment's purpose, the period it pays for, a pending cancellation and the row's current Mollie subscription all count.

## Transitions

| Trigger                           | Effect on the row                                  | Only when                                                                                 |
| --------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Paid first checkout               | `incomplete` → `active`                            | The plan and mandate are valid, and the reference has no other subscription.              |
| Paid trial verification           | `incomplete` → `trialing`                          | The recorded purpose matches the checkout's trial terms.                                  |
| Paid renewal                      | → `active`; the period moves forward               | From the current Mollie subscription, for an unpaid period, with no cancellation pending. |
| Failed renewal or pro-rata charge | `trialing` / `active` → `past_due`                 | The period it was for is still unpaid. An old failure undoes no later payment.            |
| Paid recovery                     | `past_due` / `unpaid` → `active`                   | No later cancellation or recovery replaced it.                                            |
| Cancel request                    | `cancelAtPeriodEnd`; Mollie stops charging         | Access stays until `periodEnd`, also if the call to Mollie fails.                         |
| Restore request                   | Clears the cancellation; Mollie is scheduled again | The period has not ended.                                                                 |
| Period ends with a cancellation   | → `canceled`                                       | The cancellation and period are still the ones that were read.                            |
| Period ends with a scheduled plan | `plan` becomes `pendingPlan`                       | This charges nothing and extends no access.                                               |
| Grace period ends                 | `past_due` → `unpaid`                              | In the sync only, after it processed every paid charge.                                   |
| Chargeback of the current period  | → `past_due`; `periodEnd` moves back               | A chargeback of an earlier period is reported and changes nothing.                        |

`src/transitions.ts` holds the transitions that depend only on the clock, `src/billing.ts` applies payments and brings Mollie in line, and `src/sync.ts` is the catch-up run. Request handlers call `applyDueTransitions`, which ends a canceled subscription and applies a scheduled plan. It leaves `past_due` → `unpaid` to the sync, because a paid charge may still be unprocessed.

## Rules to keep when changing the code

- A released lock is `NULL`, not the Unix epoch, which MySQL's TIMESTAMP rejects. Rows with an old expired timestamp can still be claimed.
- Decide about a subscription under its lock (`withSubscriptionLock`). Read the row again after taking the lock, and make every write conditional on still holding it (`lock.held()`).
- The identity lock keeps two pending subscriptions of one reference from both activating.
- Call `fence()` right before each Mollie call that changes something, also inside a journaled operation. A check made before other asynchronous work is too early.
- Journal a Mollie call before making it (`runOperation`), so a lost response is recovered instead of charged again.
- Apply a payment once. Its recorded purpose also decides replays, checkout reuse, refunds and what hooks receive.
- Settle the charges that exist before deciding what Mollie should bill next.
- A payment's status only moves forward. An old payment delivered again cannot extend a newer period or revive a canceled subscription.
- A duplicate that is not applied leaves a refund that is due. A Mollie update, refund or invoice that failed stays findable for the next sync.
- Hooks are best effort. Access comes from the subscription and its dates, never from whether a hook ran.

The `operations`, `safety`, `lifecycle`, `outcomes`, `chargebacks` and `recorded-purpose` tests cover these rules. After changing conditions, comparisons, unique fields or how dates are stored, run them on every database (`pnpm test:adapters`).

## What the tests do not show

The unit tests use a fake Mollie client. The test-mode suite makes a real checkout, mandate, recurring payment and cancellation, but it cannot make Mollie's scheduler run, and it does not show that webhooks arrive in production. When you start billing with the plugin, check over a few real cycles that:

1. a checkout's webhook and redirect end on the same subscription;
2. a renewal moves the period forward once, also when its webhook arrives twice;
3. a failed charge keeps access for the grace period, and the subscription then ends or recovers;
4. a cancellation stops Mollie's charges and keeps the access already paid for;
5. the sync runs on schedule and its `errors` stay empty. A refund, invoice or operation that keeps coming back needs a look.

Do not delete billing rows to make an error go away.
