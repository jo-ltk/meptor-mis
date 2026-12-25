# Plan payments (Razorpay, TEST mode)

A workspace pays for a plan on **Settings → Licence**. One payment buys one period. Nothing is charged automatically: the app asks for the
next payment from 7 days before the end, and the workspace keeps working for 3 more days after it.

## Turn it on

1. Sign up at razorpay.com (free). Stay in **Test mode** (switch at the top of the dashboard).
2. **Account & Settings → API keys → Generate Key**. Copy the Key ID (`rzp_test_…`) and the Key Secret. The secret is shown once.
3. **Account & Settings → Webhooks → Add New Webhook**:
   - URL: `https://<public address of the app>/api/webhooks/razorpay`
   - Secret: make up a long random text
   - Events: `order.paid`, `payment.failed`, `refund.processed`
   - Test-mode OTP, if asked: `754081`
4. Put the three values in `.env.local` (this PC) or in Vercel → Settings → Environment Variables:
   `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
5. Run migration `0067_plan_payments`, then `docs/production/03-grants-after-migration.sql`. Restart or redeploy.
   Production also needs `WEBHOOK_DATABASE_URL` (role `meptor_webhook`, see `production/04-webhook-and-platform-admin-roles.md`).

Razorpay cannot send webhooks to `localhost`. On a PC, open a tunnel to port 3000 (Razorpay's guide uses zrok; ngrok.io addresses are
refused) and use its https address in step 3. Without the webhook a payment stays on "Checking your payment".

Use a **trial** workspace to test. A workspace with full access has nothing to buy.

Test payments: UPI `success@razorpay` / `failure@razorpay`; card 4100 2800 0000 1007, any future date and CVV; netbanking opens a page with
Success and Failure buttons. In test mode, cancelling a UPI payment counts as a success. Razorpay supports UPI **QR** payments in Live mode
only, so the QR may be missing, or not scannable, with test keys.

## Change plans

Name, price, months and staff limit: `src/lib/billing/plan-catalogue.ts`. The grace and reminder days are there too.

## How it works

`startPlanPayment` (plan-payments.ts) saves an attempt with the server's price and opens one Razorpay order for it → checkout → Razorpay calls
the webhook → signature check → `app_webhook_plan_payment()` (migration 0067) marks the attempt paid and writes the licence in one step.

| Case | What happens |
| --- | --- |
| Double click, second tab, closed window | The same order is used again. Razorpay lets an order be paid once. |
| Paid, webhook not here yet | A new payment is refused until it arrives. |
| Same webhook twice | Ignored. |
| Payment failed | Trial or plan stays as it was. |
| Pay early, same plan | One period is added to the end. |
| Change plan | Starts now. Unused time is converted at the new price. |
| Cancel plan | Works until the date shown. No more reminders on the Licence page. |
| Full refund (made in the Razorpay dashboard) | The time it bought is taken back. A part refund changes nothing. |

The app's database role cannot mark a payment paid; only the webhook role can. Email, phone, card and UPI details are removed before an
event is stored.

## Before live money

- Razorpay KYC and website check; live keys and a live webhook. `razorpay-keys.ts` refuses live keys on purpose: change it then, and the
  "test payment" words in `plan-panel.tsx` and `plan-receipt.tsx`.
- Confirm prices (`TODO price confirm`). The public site still sells a ₹59,000 one-time licence: decide which one is offered.
- GST invoice: seller address, GSTIN, SAC code, tax split, running number. Today there is only a receipt.
- Refund and cancellation policy, terms and privacy pages.
- Reminder emails. Today the reminder is a banner in the app.
- Automatic renewal, if wanted: Razorpay Subscriptions (UPI AutoPay, card or bank mandate; no QR).
