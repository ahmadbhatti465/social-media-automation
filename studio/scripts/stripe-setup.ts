/**
 * Creates the plans and prices in your Stripe account:
 *   STRIPE_SECRET_KEY=sk_test_... DATABASE_URL=... npm run stripe:setup
 * Start with a test key. Add `-- --calls` to put the calls and texts add-on on sale;
 * Stripe restricts telemarketing, so get its written approval first.
 */
import { pool } from "../lib/db";
import { setUpStripe } from "../lib/billing/setup";

setUpStripe((l) => console.log(l), { calls: process.argv.includes("--calls") })
  .then(() => console.log("Done. Turn on Stripe Tax, then set STRIPE_TAX=true."))
  .catch((e) => { console.error((e as Error).message); process.exitCode = 1; })
  .finally(() => pool.end());
