import { queryOne } from "@/lib/db/client";
import { BETA_MODE } from "@/lib/constants";
import type { AccountPlan } from "@/lib/entitlements";
import { isReviewUser } from "@/lib/review-user";

export async function getUserTier(userId: string): Promise<AccountPlan> {
  // Reviewers must be able to try every feature, beta or not.
  if (isReviewUser(userId)) return "pro_annual";
  if (BETA_MODE) return "beta";

  const data = await queryOne<{ tier: string; status: string }>(
    "SELECT tier, status FROM user_subscriptions WHERE user_id = $1 AND status IN ('active', 'trialing') LIMIT 1",
    [userId]
  );

  return data?.tier === "pro_annual" ? "pro_annual" : "free";
}
