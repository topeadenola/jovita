# Paid plans with Bachs (update 45)

Pro and Studio are paid into the HorploadWorks Bachs business account. Naira is the base price; £ / $ / € / CFA are shown with the day's exchange rate. Bachs charges in naira (or US dollars, only if USD is switched on for the account).

## How it works
- **Prices**: `plan_prices` (NGN rows: `monthly_amount`, `yearly_amount`). Pro ₦15,000 / ₦171,000, Studio ₦30,000 / ₦342,000. Change them in Jovita HQ › Payments.
- **Rates**: `billing-daily` saves NGN rates for GBP, USD, EUR and XOF every morning (open.er-api.com, backup: the fawazahmed0 currency API on jsDelivr). If both fail, the last saved rates stay. Prices are rounded **up** ($10.77 → $11, £8.40 → £9, CFA to the next 100), plus the **buffer %** set in HQ (default 0).
- **Paying**: the app asks `bachs-checkout` for a Bachs checkout session; the price is worked out on the server, never taken from the browser. The person pays on Bachs' page.
- **Confirming**: Bachs calls `bachs-webhook`. It checks the signature (`X-Bachs-Signature-V2`, HMAC-SHA256 of `t.raw body`, 5-minute window), ignores repeats, asks Bachs again that the checkout really was paid, and only then runs `billing_apply_payment`: plan on, end date set, payment recorded, receipt emailed (Resend, Brevo as backup). Returning from Bachs with `?paid=1` only makes the app *wait* for this; it never switches a plan on.
- **Renewals**:
  - Naira: Bachs can't charge naira cards automatically (its docs: subscriptions bill USD cards only). So naira plans are paid each period: pay-link emails 7 days and 1 day before the end date, 3 days' grace (HQ can change it), then back to Free. Nothing is deleted.
  - USD (only if switched on): "Renew automatically with my card" makes a Bachs subscription. Renewals arrive as `invoice.paid` and extend the plan.
- **Upgrades** (Pro → Studio): the unused part of what they paid comes off the Studio price, and the new period starts today. For USD auto-renew, the same credit is added as extra days instead (a Bachs subscription keeps its first price).
- **Downgrades / cancel**: Studio → Pro, or Free, happen at the end of the paid period ("Manage plan" in Settings › Plan).
- **Free trial**: unchanged. "Try Pro" on the website still starts the 7-day trial. "Choose Studio" goes to the payment step after sign-in.
- **Lemon Squeezy**: nothing calls it for Pro/Studio any more. Its functions stay deployed and untouched (the extra-storage add-on still uses it).

## Where the keys go (never in code, git or the browser)
Supabase › project **jovita** › Edge Functions › **Secrets** › Add:
- `BACHS_SECRET_KEY`: from Bachs Developer Portal › API keys. Test mode: the `sk_sandbox_…` key. Live: the `sk_live_…` key. Scopes needed: payments read/write, products write, subscriptions write, account (checkout settings) read.
- `BACHS_WEBHOOK_SECRET`: Bachs Developer Portal › Webhooks › your endpoint › signing secret. Sandbox and live endpoints have **different** secrets.

Already set for Jovita: `RESEND_API_KEY` / `BREVO_API_KEY`. Nothing goes in Cloudflare: only the Supabase functions use these keys.

## Webhook to add in Bachs
Developer Portal › Webhooks › Add destination
- URL: `https://bdyjlmgjtrzqmohkklcg.supabase.co/functions/v1/bachs-webhook`
- Events: `collection.succeeded`, `collection.failed`, `collection.underpaid`, `checkout.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`

## Put it on (test mode first)
1. Deploy the functions (verify JWT **off** for the webhook and the daily job):
   - `bachs-checkout` (verify JWT on) with `_shared/bachs.ts` and `_shared/billing.ts`
   - `bachs-webhook` (verify JWT off) with the same two shared files
   - `billing-daily` (verify JWT off) with the same two shared files
   - redeploy `renewal-reminders` (it now skips Bachs studios)
2. Add the two secrets above with the **sandbox** key and the **sandbox** webhook's secret.
3. Run `supabase/RUN-UPDATE-45.sql` in the SQL Editor.
4. Call `billing-daily` once (or wait for 07:15 Lagos) so today's rates are saved.
5. Push the app and website files (list in the hand-over).

## Test a payment (sandbox)
1. Sign in to the app as a test studio on Free. Settings › Plan › Upgrade to Pro › Continue to payment.
2. On Bachs' sandbox page pay with any card number except the declining ones (e.g. `4242 4242 4242 4242` succeeds; `4000 0000 0000 0002` is declined).
3. Back in Jovita it says "Confirming your payment with Bachs…", then "Welcome to Pro". Check: Settings › Plan › Manage plan shows the payment; a receipt email arrives; HQ › Payments lists it.
4. Try a declined card: nothing changes and HQ › Payments › Failed payments shows it.
5. Try Upgrade to Studio: the price shows the credit for unused Pro days.
6. Cancel plan: Manage plan says it ends on the end date.

## Go live
1. In Bachs: make sure the account is verified (live keys only work then) and a live webhook endpoint exists with the same URL and events.
2. In Supabase secrets: replace `BACHS_SECRET_KEY` with the `sk_live_…` key and `BACHS_WEBHOOK_SECRET` with the **live** endpoint's secret. That's all: the functions switch to `api.bachs.io` by the key.
3. HQ › Payments shows "Live" after the next daily run (or call `billing-daily` once).
