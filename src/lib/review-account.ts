import { randomBytes } from "node:crypto";
import { personalOrganizationStatements } from "@/lib/auth/organization-access";
import { batch, queryOne } from "@/lib/db/client";
import { SQL_NOW, sqlNowPlus, type Statement } from "@/lib/db/sqlite-dialect";
import { hashPassword } from "@/lib/password";
import { REVIEW_DAYS, REVIEW_EMAIL, REVIEW_USER_ID } from "@/lib/review-user";

/**
 * The sample account for app-directory reviewers. The platform owner makes it on
 * Settings > App directories: a normal host with a password (no emailed code) and
 * made-up events, that reaches nothing else. It works for 90 days or until turned
 * off; making it again starts over with fresh events and a new password.
 */

const DAY_MS = 86_400_000;

/** Everything the sample host has. Its events take their guests, RSVPs and messages with them. */
function removeStatements(): Statement[] {
  const params = [REVIEW_USER_ID];
  return [
    { text: "DELETE FROM user_sessions WHERE user_id = $1 OR user_id IN (SELECT g.id FROM guests g JOIN events e ON e.id = g.event_id WHERE e.user_id = $1)", params },
    { text: "DELETE FROM oauth_grants WHERE user_id = $1", params },
    { text: "DELETE FROM oauth_codes WHERE user_id = $1", params },
    { text: "DELETE FROM events WHERE user_id = $1", params },
    { text: "DELETE FROM organizations WHERE created_by = $1", params },
    { text: "DELETE FROM admin_users WHERE id = $1", params },
  ];
}

export async function removeReviewAccount(): Promise<void> {
  await batch(removeStatements());
}

/** Run by the daily cron, so an expired account's AI connections end too. */
export async function removeExpiredReviewAccount(): Promise<void> {
  const row = await queryOne<{ id: string }>("SELECT id FROM admin_users WHERE id = $1", [REVIEW_USER_ID]);
  if (row && !(await reviewAccountExpiry())) await removeReviewAccount();
}

/** When the sample account stops working, or null when it is off. */
export async function reviewAccountExpiry(): Promise<string | null> {
  const row = await queryOne<{ created_at: string }>(
    `SELECT created_at FROM admin_users WHERE id = $1 AND created_at > ${sqlNowPlus(`-${REVIEW_DAYS} days`)}`,
    [REVIEW_USER_ID],
  );
  return row ? new Date(new Date(row.created_at).getTime() + REVIEW_DAYS * DAY_MS).toISOString() : null;
}

type Reply = { status: "attending" | "not_attending" | "maybe"; headcount?: number; meal?: string };
const GUESTS: { name: string; tag: string; reply?: Reply }[] = [
  { name: "Ana Torres", tag: "Family", reply: { status: "attending", headcount: 2, meal: "Vegetarian" } },
  { name: "Ben Okafor", tag: "Friends", reply: { status: "attending", meal: "Chicken" } },
  { name: "Cara Lind", tag: "Friends", reply: { status: "attending", headcount: 2, meal: "Chicken" } },
  { name: "Dev Patel", tag: "Friends", reply: { status: "not_attending" } },
  { name: "Ella Martin", tag: "Family", reply: { status: "maybe" } },
  { name: "Finn Brooks", tag: "Family" },
  { name: "Grace Kim", tag: "Friends" },
];

/** Makes the account from scratch. The password is returned once; only its hash is kept. */
export async function makeReviewAccount(now = new Date()): Promise<{ email: string; password: string; expiresAt: string }> {
  const password = randomBytes(15).toString("base64url");
  const passwordHash = await hashPassword(password);
  const inDays = (days: number, hour: number) => {
    const date = new Date(now.getTime() + days * DAY_MS);
    date.setUTCHours(hour, 0, 0, 0);
    return date;
  };
  const eventId = crypto.randomUUID();
  const slug = `sample-garden-party-${randomBytes(4).toString("hex")}`;
  const emailFor = (name: string) => `${name.split(" ")[0].toLowerCase()}@review.invalid`;

  const statements: Statement[] = [
    ...removeStatements(),
    {
      text: `INSERT INTO admin_users (id, email, password, name, email_verified_at) VALUES ($1, $2, $3, 'Riley Reviewer', ${SQL_NOW})`,
      params: [REVIEW_USER_ID, REVIEW_EMAIL, passwordHash],
    },
    ...personalOrganizationStatements(REVIEW_USER_ID),
    {
      text: `INSERT INTO events (id, user_id, title, slug, description, invitation_headline, invitation_body, event_date, event_end_date,
               event_timezone, location_name, location_address, host_name, dress_code, rsvp_deadline, status, tier, max_responses)
             VALUES ($1, $2, 'Garden Party', $3, 'A relaxed afternoon in the garden with food, music and lawn games.',
               'You''re invited', 'Join us for a relaxed afternoon in the garden.', $4, $5,
               'America/Toronto', 'Maple House', '10 Garden Lane, Toronto', 'Riley Reviewer', 'Smart casual', $6, 'published', 'event_pass', 250)`,
      params: [eventId, REVIEW_USER_ID, slug, inDays(21, 19), inDays(21, 23), inDays(14, 23)],
    },
    {
      text: `INSERT INTO events (user_id, title, slug, description, event_date, event_timezone, location_name, host_name, status)
             VALUES ($1, 'Book Club Dinner', $2, 'Dinner and next month''s book.', $3, 'America/Toronto', 'Corner Bistro', 'Riley Reviewer', 'draft')`,
      params: [REVIEW_USER_ID, `sample-book-club-${randomBytes(4).toString("hex")}`, inDays(45, 23)],
    },
    {
      text: `INSERT INTO rsvp_fields (event_id, field_name, field_type, field_label, options, sort_order)
             VALUES ($1, 'meal_choice', 'select', 'Meal choice', $2, 1)`,
      params: [eventId, ["Chicken", "Vegetarian"]],
    },
    ...["Bring a salad", "Help set up chairs"].map((title, index) => ({
      text: "INSERT INTO event_signup_items (event_id, title, slots, sort_order) VALUES ($1, $2, 2, $3)",
      params: [eventId, title, index],
    })),
    ...["Family", "Friends"].map((tag) => ({
      text: "INSERT INTO guest_tags (event_id, tag_name) VALUES ($1, $2)",
      params: [eventId, tag],
    })),
  ];
  for (const { name, tag, reply } of GUESTS) {
    const guestId = crypto.randomUUID();
    statements.push({
      text: `INSERT INTO guests (id, event_id, name, email, invite_token, invite_sent, invite_sent_at, invite_status, rsvp_status)
             VALUES ($1, $2, $3, $4, $5, 1, $6, 'delivered', $7)`,
      params: [guestId, eventId, name, emailFor(name), randomBytes(24).toString("base64url"), inDays(-3, 15), reply?.status ?? "pending"],
    }, {
      text: "INSERT INTO guest_tag_assignments (guest_id, tag_id) SELECT $1, id FROM guest_tags WHERE event_id = $2 AND tag_name = $3",
      params: [guestId, eventId, tag],
    });
    if (!reply) continue;
    statements.push({
      text: `INSERT INTO rsvp_responses (event_id, guest_id, respondent_name, respondent_email, status, headcount, response_data)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      params: [eventId, guestId, name, emailFor(name), reply.status, reply.headcount ?? 1, reply.meal ? { meal_choice: reply.meal } : {}],
    });
  }
  await batch(statements);
  return { email: REVIEW_EMAIL, password, expiresAt: (await reviewAccountExpiry())! };
}

/** Used by the page: is the account on, and until when. */
export async function reviewAccountView(): Promise<{ email: string; expiresAt: string } | null> {
  const expiresAt = await reviewAccountExpiry();
  return expiresAt ? { email: REVIEW_EMAIL, expiresAt } : null;
}
