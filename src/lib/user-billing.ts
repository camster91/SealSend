import { queryOne } from "@/lib/db/client";
import type { StoredProSubscription } from "@/lib/billing";

/**
 * The host's most relevant annual Pro row: a live one (active, trialing,
 * past_due) first, otherwise the latest. Null when they never subscribed.
 */
export async function getStoredProSubscription(userId: string): Promise<StoredProSubscription | null> {
  return queryOne<StoredProSubscription>(
    `SELECT tier, status, current_period_end, stripe_customer_id, stripe_subscription_id
       FROM user_subscriptions
      WHERE user_id = $1
      ORDER BY CASE WHEN status IN ('active', 'trialing', 'past_due') THEN 0 ELSE 1 END, updated_at DESC
      LIMIT 1`,
    [userId],
  );
}

/** The Stripe customer from the host's latest Pro checkout, reused for new checkouts and the portal. */
export async function getStoredStripeCustomerId(userId: string): Promise<string | null> {
  const row = await queryOne<{ stripe_customer_id: string | null }>(
    `SELECT stripe_customer_id FROM user_subscriptions
      WHERE user_id = $1 AND stripe_customer_id IS NOT NULL AND stripe_customer_id <> ''
      ORDER BY updated_at DESC
      LIMIT 1`,
    [userId],
  );
  return row?.stripe_customer_id ?? null;
}
