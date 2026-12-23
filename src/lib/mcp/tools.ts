/**
 * Every SealSend host feature as an MCP tool.
 *
 * Each tool calls the app's own API route handler as the signed-in host (through the same
 * server-side context the mobile gateway uses), so permissions, limits, validation, audit logs
 * and webhooks behave exactly as they do on the website. Input schemas come from the same Zod
 * rules the routes use (src/lib/validations.ts, src/lib/api-schemas.ts, ...).
 *
 * Adding a feature: add the route, then add one entry below. tests/mcp.test.ts checks the list.
 */
import { z } from "zod";
import type { NextRequest } from "next/server";
import {
  announcementSchema,
  eventCreateSchema,
  eventMemberInviteSchema,
  eventMemberRoleSchema,
  eventUpdateSchema,
  guestBulkSchema,
  guestSchema,
  rsvpFieldSchema,
} from "@/lib/validations";
import {
  aiEventDraftRequestSchema,
  announcementDraftOutcomeSchema,
  announcementDraftRequestSchema,
  audiencePreviewSchema,
  deleteTagSchema,
  eventCheckoutSchema,
  eventClientAssignSchema,
  feedbackSchema,
  organizationCreateSchema,
  organizationInviteSchema,
  organizationRoleSchema,
  organizerCheckoutSchema,
  organizerSubscriptionActionSchema,
  responseLinkSchema,
  signupItemSchema,
  smsTopUpSchema,
  tagSchema,
} from "@/lib/api-schemas";
import { checkInSchema, walkInSchema } from "@/lib/check-in-store";
import { hostActionSchema } from "@/lib/social/contracts";
import { subEventCreateSchema, subEventUpdateSchema } from "@/lib/sub-events";
import { brandInputSchema } from "@/lib/brands";
import { clientInputSchema } from "@/lib/clients";
import { webhookInputSchema, webhookUpdateSchema } from "@/lib/webhooks";
import { repeatEventRequestSchema } from "@/lib/repeat-event";
import { coverRequestSchema } from "@/lib/ai/cover-prompt";

import * as accountDeletion from "@/app/api/account/deletion/route";
import * as accountExport from "@/app/api/account/export/route";
import * as providerSettings from "@/app/api/account/provider-settings/route";
import * as providerSettingsTest from "@/app/api/account/provider-settings/test/route";
import * as aiCover from "@/app/api/ai/cover/route";
import * as aiCoverAllowance from "@/app/api/ai/cover/allowance/route";
import * as aiEventDraft from "@/app/api/ai/event-draft/route";
import * as billingPlan from "@/app/api/billing/plan/route";
import * as billingPortal from "@/app/api/billing/portal/route";
import * as calendar from "@/app/api/calendar/[slug]/route";
import * as checkout from "@/app/api/checkout/route";
import * as smsTopUp from "@/app/api/checkout/sms-top-up/route";
import * as events from "@/app/api/events/route";
import * as event from "@/app/api/events/[eventId]/route";
import * as announcements from "@/app/api/events/[eventId]/announcements/route";
import * as announcement from "@/app/api/events/[eventId]/announcements/[announcementId]/route";
import * as announcementRetry from "@/app/api/events/[eventId]/announcements/[announcementId]/retry/route";
import * as announcementAudience from "@/app/api/events/[eventId]/announcements/audience/route";
import * as announcementDraft from "@/app/api/events/[eventId]/announcements/draft/route";
import * as announcementDraftOutcome from "@/app/api/events/[eventId]/announcements/draft/[generationId]/route";
import * as checkIn from "@/app/api/events/[eventId]/check-in/route";
import * as eventClient from "@/app/api/events/[eventId]/client/route";
import * as clientShares from "@/app/api/events/[eventId]/client-shares/route";
import * as clientShare from "@/app/api/events/[eventId]/client-shares/[shareId]/route";
import * as clone from "@/app/api/events/[eventId]/clone/route";
import * as eventComments from "@/app/api/events/[eventId]/comments/route";
import * as features from "@/app/api/events/[eventId]/features/route";
import * as guests from "@/app/api/events/[eventId]/guests/route";
import * as guest from "@/app/api/events/[eventId]/guests/[guestId]/route";
import * as guestsBulk from "@/app/api/events/[eventId]/guests/bulk/route";
import * as members from "@/app/api/events/[eventId]/members/route";
import * as member from "@/app/api/events/[eventId]/members/[memberId]/route";
import * as publish from "@/app/api/events/[eventId]/publish/route";
import * as qr from "@/app/api/events/[eventId]/qr/route";
import * as responses from "@/app/api/events/[eventId]/responses/route";
import * as response from "@/app/api/events/[eventId]/responses/[responseId]/route";
import * as responseLink from "@/app/api/events/[eventId]/responses/[responseId]/link/route";
import * as responseSummary from "@/app/api/events/[eventId]/responses/summary/route";
import * as responsesUnmatched from "@/app/api/events/[eventId]/responses/unmatched/route";
import * as rsvpFields from "@/app/api/events/[eventId]/rsvp-fields/route";
import * as sendInvites from "@/app/api/events/[eventId]/send-invites/route";
import * as sendReminders from "@/app/api/events/[eventId]/send-reminders/route";
import * as signups from "@/app/api/events/[eventId]/signups/route";
import * as social from "@/app/api/events/[eventId]/social/route";
import * as subEvents from "@/app/api/events/[eventId]/sub-events/route";
import * as subEvent from "@/app/api/events/[eventId]/sub-events/[subEventId]/route";
import * as tags from "@/app/api/events/[eventId]/tags/route";
import * as feedback from "@/app/api/feedback/route";
import * as magicLink from "@/app/api/guests/[guestId]/magic-link/route";
import * as organizations from "@/app/api/organizations/route";
import * as orgCheckout from "@/app/api/organizations/[organizationId]/billing/checkout/route";
import * as orgSubscription from "@/app/api/organizations/[organizationId]/billing/subscription/route";
import * as orgBrand from "@/app/api/organizations/[organizationId]/brand/route";
import * as orgClients from "@/app/api/organizations/[organizationId]/clients/route";
import * as orgClient from "@/app/api/organizations/[organizationId]/clients/[clientId]/route";
import * as orgInvite from "@/app/api/organizations/[organizationId]/invites/[inviteId]/route";
import * as orgMembers from "@/app/api/organizations/[organizationId]/members/route";
import * as orgMember from "@/app/api/organizations/[organizationId]/members/[userId]/route";
import * as orgWebhooks from "@/app/api/organizations/[organizationId]/webhooks/route";
import * as orgWebhook from "@/app/api/organizations/[organizationId]/webhooks/[webhookId]/route";
import * as orgWebhookTest from "@/app/api/organizations/[organizationId]/webhooks/[webhookId]/test/route";
import * as subscriptionCheckout from "@/app/api/subscriptions/checkout/route";
import * as teamInviteAccept from "@/app/api/team-invites/[token]/accept/route";
import * as upload from "@/app/api/upload/route";
import * as workspaceInviteAccept from "@/app/api/workspace-invites/[token]/accept/route";

export type RouteHandler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type JsonSchema = Record<string, unknown>;

export interface McpTool {
  name: string;
  title: string;
  description: string;
  method: HttpMethod;
  /** API path with {param} placeholders, used to build the request URL. */
  path: string;
  handler: RouteHandler;
  /** URL query parameters the route reads. */
  query?: Record<string, JsonSchema>;
  /** Request body rule. Objects are merged into the tool's arguments; anything else goes under `body`. */
  body?: z.ZodType;
  /** Fixed body fields the route needs that the AI should not have to supply. */
  fixedBody?: Record<string, unknown>;
  /** Send a fresh Idempotency-Key header (routes that require one from non-browser clients). */
  idempotent?: boolean;
  readOnly?: boolean;
  /** Deletes something, or can't be taken back (like a sent message). */
  destructive?: boolean;
  /** Reaches people or web pages outside SealSend. */
  outside?: boolean;
  /**
   * Left off the address listed in Claude's and ChatGPT's app directories, whose rules bar payments,
   * image generation, API keys and secrets. Still available on the full address (docs/mcp.md).
   */
  unlisted?: boolean;
  /** Custom request shape (file upload). */
  build?: (args: Record<string, unknown>) => { body: BodyInit; headers?: Record<string, string> } | { error: string };
}

function route(module: unknown, method: HttpMethod): RouteHandler {
  const handler = (module as Record<string, unknown>)[method];
  if (typeof handler !== "function") throw new Error(`Route is missing ${method}`);
  return handler as RouteHandler;
}

const uuid = { type: "string", format: "uuid" } as const;
const listQuery = {
  limit: { type: "integer", minimum: 1, maximum: 500, description: "Page size." },
  offset: { type: "integer", minimum: 0, description: "Rows to skip." },
};
const contactConfirmed = z.object({
  contactConfirmed: z.literal(true).describe("Set true only after the host has confirmed these guests agreed to be contacted."),
}).strict();

const EVENT = "events/{eventId}";

export const MCP_TOOLS: McpTool[] = [
  // ---------- Account ----------
  { name: "get_plan", title: "Get account plan", description: "The host's plan, limits and what's included.", method: "GET", path: "billing/plan", handler: route(billingPlan, "GET"), readOnly: true },
  { name: "export_account_data", title: "Export account data", description: "Download everything SealSend stores about the host's account as JSON.", method: "GET", path: "account/export", handler: route(accountExport, "GET"), readOnly: true, unlisted: true },
  { name: "get_account_deletion_status", title: "Get account deletion status", description: "Whether the account is scheduled for deletion.", method: "GET", path: "account/deletion", handler: route(accountDeletion, "GET"), readOnly: true, unlisted: true },
  { name: "request_account_deletion", title: "Delete my account", description: "Schedule the host's whole account for deletion. Confirm with the host first; it can be cancelled until it runs.", method: "POST", path: "account/deletion", handler: route(accountDeletion, "POST"), destructive: true, unlisted: true },
  { name: "cancel_account_deletion", title: "Cancel account deletion", description: "Cancel a scheduled account deletion.", method: "DELETE", path: "account/deletion", handler: route(accountDeletion, "DELETE"), unlisted: true },
  { name: "open_billing_portal", title: "Open billing portal", description: "Get a Stripe billing portal link for the host to manage payments. Give the link to the host.", method: "POST", path: "billing/portal", handler: route(billingPortal, "POST"), unlisted: true },
  { name: "buy_event_pass", title: "Buy an Event Pass", description: "Start Stripe checkout for an Event Pass on one event. Returns a checkout link for the host to pay.", method: "POST", path: "checkout", handler: route(checkout, "POST"), body: eventCheckoutSchema, unlisted: true },
  { name: "buy_sms_top_up", title: "Buy SMS top-up", description: "Start Stripe checkout for more SMS credit on an event. Returns a checkout link.", method: "POST", path: "checkout/sms-top-up", handler: route(smsTopUp, "POST"), body: smsTopUpSchema, unlisted: true },
  { name: "start_pro_subscription", title: "Start Pro subscription", description: "Start Stripe checkout for the Pro annual plan. Returns a checkout link.", method: "POST", path: "subscriptions/checkout", handler: route(subscriptionCheckout, "POST"), fixedBody: { plan: "pro_annual" }, unlisted: true },
  { name: "send_feedback", title: "Send feedback", description: "Send product feedback to the SealSend team.", method: "POST", path: "feedback", handler: route(feedback, "POST"), body: feedbackSchema, outside: true },
  { name: "get_provider_settings", title: "Get email/SMS/payment provider settings", description: "Platform owner only: which Mailgun, Twilio, Stripe and OpenAI settings are saved (secrets are masked).", method: "GET", path: "account/provider-settings", handler: route(providerSettings, "GET"), readOnly: true, unlisted: true },
  { name: "update_provider_settings", title: "Update provider settings", description: "Platform owner only: save or clear Mailgun, Twilio, Stripe and OpenAI settings. One key per service is enough; SealSend sets up the rest. Keys are listed by get_provider_settings.", method: "PUT", path: "account/provider-settings", handler: route(providerSettings, "PUT"), body: z.object({ values: z.record(z.string(), z.string()).optional().describe("Setting key to new value."), clear: z.array(z.string()).optional().describe("Setting keys to remove.") }).strict(), destructive: true, unlisted: true },
  { name: "test_provider_settings", title: "Test provider settings", description: "Platform owner only: check the saved email/SMS/payment providers work.", method: "POST", path: "account/provider-settings/test", handler: route(providerSettingsTest, "POST"), unlisted: true },

  // ---------- Files and AI helpers ----------
  {
    name: "upload_file", title: "Upload a file", description: "Upload an image (JPEG, PNG, GIF, WebP), video (MP4, WebM) or audio file for an event, e.g. a cover photo. Returns its URL to use in create_event / update_event.",
    method: "POST", path: "upload", handler: route(upload, "POST"),
    query: { type: { type: "string", enum: ["image", "video", "audio"], default: "image", description: "Kind of file." } },
    build: buildUpload,
  },
  { name: "ai_draft_event", title: "Draft an event with SealSend AI", description: "Have SealSend's AI draft invitation wording and details from a short brief. Returns a draft to review before create_event.", method: "POST", path: "ai/event-draft", handler: route(aiEventDraft, "POST"), body: aiEventDraftRequestSchema },
  { name: "ai_generate_cover", title: "Generate a cover image", description: "Generate an AI cover image for an event in a chosen style.", method: "POST", path: "ai/cover", handler: route(aiCover, "POST"), body: coverRequestSchema, unlisted: true },
  { name: "get_ai_cover_allowance", title: "Get AI cover allowance", description: "How many AI cover images the host can still generate.", method: "GET", path: "ai/cover/allowance", handler: route(aiCoverAllowance, "GET"), readOnly: true, unlisted: true },

  // ---------- Events ----------
  { name: "list_events", title: "List events", description: "All events the host owns or helps run, with RSVP counts.", method: "GET", path: "events", handler: route(events, "GET"), readOnly: true },
  { name: "create_event", title: "Create an event", description: "Create a new event (starts as a draft). Use publish_event when it's ready.", method: "POST", path: "events", handler: route(events, "POST"), body: eventCreateSchema, idempotent: true },
  { name: "get_event", title: "Get an event", description: "Full details of one event.", method: "GET", path: EVENT, handler: route(event, "GET"), readOnly: true },
  { name: "update_event", title: "Update an event", description: "Change any event details, wording, design, settings or dates. Send only the fields to change.", method: "PATCH", path: EVENT, handler: route(event, "PATCH"), body: eventUpdateSchema.partial(), outside: true },
  { name: "delete_event", title: "Delete an event", description: "Permanently delete an event and its guests and RSVPs. Confirm with the host first.", method: "DELETE", path: EVENT, handler: route(event, "DELETE"), destructive: true },
  { name: "repeat_event", title: "Repeat an event", description: "Make a copy of an event for a new date, optionally with the same guest list.", method: "POST", path: `${EVENT}/clone`, handler: route(clone, "POST"), body: repeatEventRequestSchema },
  { name: "publish_event", title: "Publish or unpublish an event", description: "Publish the event page so guests can RSVP (publish: true), or take it back to draft (publish: false).", method: "POST", path: `${EVENT}/publish`, handler: route(publish, "POST"), body: z.object({ publish: z.boolean().describe("true to publish, false to unpublish.") }).strict(), outside: true },
  { name: "get_event_features", title: "Get event features", description: "Which features and limits apply to this event (guest limit, SMS, etc.).", method: "GET", path: `${EVENT}/features`, handler: route(features, "GET"), readOnly: true },
  { name: "get_event_qr_code", title: "Get event QR code", description: "QR code image linking to the event page.", method: "GET", path: `${EVENT}/qr`, handler: route(qr, "GET"), readOnly: true },
  { name: "get_event_calendar_file", title: "Get calendar file", description: "The .ics calendar file for a published event, by its public slug.", method: "GET", path: "calendar/{slug}", handler: route(calendar, "GET"), readOnly: true },
  { name: "send_invitations", title: "Send invitations", description: "Email/text the invitation to every guest who hasn't been invited yet. Confirm with the host before sending.", method: "POST", path: `${EVENT}/send-invites`, handler: route(sendInvites, "POST"), body: contactConfirmed, outside: true, destructive: true },
  { name: "send_reminders", title: "Send reminders", description: "Remind guests who haven't replied. Confirm with the host before sending.", method: "POST", path: `${EVENT}/send-reminders`, handler: route(sendReminders, "POST"), body: contactConfirmed, outside: true, destructive: true },

  // ---------- Guests ----------
  { name: "list_guests", title: "List guests", description: "The event's guest list with invite and RSVP status. format=csv returns a spreadsheet.", method: "GET", path: `${EVENT}/guests`, handler: route(guests, "GET"), query: { ...listQuery, format: { type: "string", enum: ["json", "csv"] } }, readOnly: true },
  { name: "add_guest", title: "Add a guest", description: "Add one guest to the guest list.", method: "POST", path: `${EVENT}/guests`, handler: route(guests, "POST"), body: guestSchema },
  { name: "add_guests", title: "Add many guests", description: "Add a list of guests at once (e.g. from a spreadsheet).", method: "POST", path: `${EVENT}/guests/bulk`, handler: route(guestsBulk, "POST"), body: guestBulkSchema },
  { name: "update_guest", title: "Update a guest", description: "Change a guest's name, email, phone or notes.", method: "PATCH", path: `${EVENT}/guests/{guestId}`, handler: route(guest, "PATCH"), body: guestSchema.partial() },
  { name: "remove_guest", title: "Remove a guest", description: "Remove a guest from the list.", method: "DELETE", path: `${EVENT}/guests/{guestId}`, handler: route(guest, "DELETE"), destructive: true },
  { name: "create_guest_link", title: "Create a guest's personal link", description: "Make a personal RSVP link for one guest (to share yourself).", method: "POST", path: "guests/{guestId}/magic-link", handler: route(magicLink, "POST") },
  { name: "list_guest_links", title: "List a guest's personal links", description: "Active personal RSVP links for one guest.", method: "GET", path: "guests/{guestId}/magic-link", handler: route(magicLink, "GET"), readOnly: true },

  // ---------- RSVPs ----------
  { name: "list_responses", title: "List RSVPs", description: "Every RSVP reply with answers. format=csv returns a spreadsheet.", method: "GET", path: `${EVENT}/responses`, handler: route(responses, "GET"), query: { ...listQuery, format: { type: "string", enum: ["json", "csv"] } }, readOnly: true },
  { name: "get_rsvp_summary", title: "Get RSVP summary", description: "Totals: attending, not attending, maybe, headcount, dietary needs.", method: "GET", path: `${EVENT}/responses/summary`, handler: route(responseSummary, "GET"), readOnly: true },
  { name: "list_unmatched_responses", title: "List unmatched RSVPs", description: "RSVPs from people who aren't on the guest list yet.", method: "GET", path: `${EVENT}/responses/unmatched`, handler: route(responsesUnmatched, "GET"), readOnly: true },
  { name: "link_response", title: "Match an RSVP to a guest", description: "Attach an unmatched RSVP to a guest ({guestId}) or add the person as a new guest ({addGuest: true}).", method: "POST", path: `${EVENT}/responses/{responseId}/link`, handler: route(responseLink, "POST"), body: responseLinkSchema },
  { name: "delete_response", title: "Delete an RSVP", description: "Delete one RSVP reply.", method: "DELETE", path: `${EVENT}/responses/{responseId}`, handler: route(response, "DELETE"), destructive: true },
  { name: "get_rsvp_questions", title: "Get RSVP questions", description: "The extra questions on the RSVP form.", method: "GET", path: `${EVENT}/rsvp-fields`, handler: route(rsvpFields, "GET"), readOnly: true },
  { name: "set_rsvp_questions", title: "Set RSVP questions", description: "Replace the extra RSVP form questions with this list (send the full list).", method: "PUT", path: `${EVENT}/rsvp-fields`, handler: route(rsvpFields, "PUT"), body: z.array(rsvpFieldSchema) },

  // ---------- Co-hosts ----------
  { name: "list_cohosts", title: "List co-hosts", description: "People who help run this event and their roles.", method: "GET", path: `${EVENT}/members`, handler: route(members, "GET"), readOnly: true },
  { name: "invite_cohost", title: "Invite a co-host", description: "Invite someone by email to help run this event.", method: "POST", path: `${EVENT}/members`, handler: route(members, "POST"), body: eventMemberInviteSchema, outside: true, destructive: true },
  { name: "change_cohost_role", title: "Change a co-host's role", description: "Change what a co-host can do.", method: "PATCH", path: `${EVENT}/members/{memberId}`, handler: route(member, "PATCH"), body: eventMemberRoleSchema },
  { name: "remove_cohost", title: "Remove a co-host", description: "Remove a co-host or cancel their invite.", method: "DELETE", path: `${EVENT}/members/{memberId}`, handler: route(member, "DELETE"), destructive: true },
  { name: "accept_cohost_invite", title: "Accept a co-host invite", description: "Accept an invitation to co-host someone else's event, using the token from the invite link.", method: "POST", path: "team-invites/{token}/accept", handler: route(teamInviteAccept, "POST"), unlisted: true },

  // ---------- Messages ----------
  { name: "list_announcements", title: "List messages", description: "Messages (announcements) sent or scheduled for this event, with delivery results.", method: "GET", path: `${EVENT}/announcements`, handler: route(announcements, "GET"), readOnly: true },
  { name: "send_announcement", title: "Send a message to guests", description: "Send or schedule an email/SMS message to a group of guests. Use preview_message_audience first and confirm with the host.", method: "POST", path: `${EVENT}/announcements`, handler: route(announcements, "POST"), body: announcementSchema, outside: true, destructive: true },
  { name: "delete_announcement", title: "Cancel or delete a message", description: "Cancel a scheduled message or delete it from the list.", method: "DELETE", path: `${EVENT}/announcements/{announcementId}`, handler: route(announcement, "DELETE"), destructive: true },
  { name: "retry_announcement", title: "Retry a message", description: "Retry sending a message to guests it failed to reach.", method: "POST", path: `${EVENT}/announcements/{announcementId}/retry`, handler: route(announcementRetry, "POST"), outside: true, destructive: true },
  { name: "get_message_audiences", title: "Get message audiences", description: "Groups the host can message (everyone, attending, not replied, tags...) with counts.", method: "GET", path: `${EVENT}/announcements/audience`, handler: route(announcementAudience, "GET"), readOnly: true },
  { name: "preview_message_audience", title: "Preview who gets a message", description: "Check who a message would reach and what it would cost, without sending.", method: "POST", path: `${EVENT}/announcements/audience`, handler: route(announcementAudience, "POST"), body: audiencePreviewSchema, readOnly: true },
  { name: "ai_draft_message", title: "Draft a message with SealSend AI", description: "Have SealSend's AI draft a guest message from your intent.", method: "POST", path: `${EVENT}/announcements/draft`, handler: route(announcementDraft, "POST"), body: announcementDraftRequestSchema },
  { name: "rate_ai_message_draft", title: "Rate an AI message draft", description: "Tell SealSend whether an AI message draft was used or helpful.", method: "POST", path: `${EVENT}/announcements/draft/{generationId}`, handler: route(announcementDraftOutcome, "POST"), body: announcementDraftOutcomeSchema },

  // ---------- Check-in ----------
  { name: "get_check_in_list", title: "Get check-in list", description: "Who is expected and who has arrived.", method: "GET", path: `${EVENT}/check-in`, handler: route(checkIn, "GET"), readOnly: true },
  { name: "check_in_guest", title: "Check a guest in or out", description: "Mark one attendee as arrived (checkedIn: true) or undo it. Give exactly one of guestId, rsvpResponseId or inviteToken.", method: "PATCH", path: `${EVENT}/check-in`, handler: route(checkIn, "PATCH"), body: checkInSchema },
  { name: "add_walk_in", title: "Add a walk-in", description: "Check in someone who wasn't on the list. walkInId is any new UUID (prevents double adds).", method: "POST", path: `${EVENT}/check-in`, handler: route(checkIn, "POST"), body: walkInSchema },

  // ---------- Sign-up sheet ----------
  { name: "list_signup_items", title: "List sign-up items", description: "The 'bring something / volunteer' sign-up sheet and who claimed what.", method: "GET", path: `${EVENT}/signups`, handler: route(signups, "GET"), readOnly: true },
  { name: "add_signup_item", title: "Add a sign-up item", description: "Add an item or task guests can sign up for.", method: "POST", path: `${EVENT}/signups`, handler: route(signups, "POST"), body: signupItemSchema },
  { name: "delete_signup_item", title: "Delete a sign-up item", description: "Remove an item from the sign-up sheet.", method: "DELETE", path: `${EVENT}/signups`, handler: route(signups, "DELETE"), body: z.object({ itemId: z.string().uuid() }).strict(), destructive: true },

  // ---------- Social (photos, polls) ----------
  { name: "get_event_social", title: "Get photos and polls", description: "The event's guest photo wall and polls, with settings.", method: "GET", path: `${EVENT}/social`, handler: route(social, "GET"), readOnly: true },
  { name: "manage_event_social", title: "Manage photos and polls", description: "Change photo/poll settings, create a poll, close a poll, approve or delete a guest photo.", method: "POST", path: `${EVENT}/social`, handler: route(social, "POST"), body: hostActionSchema },

  // ---------- Schedule (sub-events) ----------
  { name: "list_sub_events", title: "List schedule items", description: "Sub-events in a multi-part event (e.g. ceremony, reception).", method: "GET", path: `${EVENT}/sub-events`, handler: route(subEvents, "GET"), readOnly: true },
  { name: "create_sub_event", title: "Add a schedule item", description: "Add a sub-event guests can RSVP to separately.", method: "POST", path: `${EVENT}/sub-events`, handler: route(subEvents, "POST"), body: subEventCreateSchema },
  { name: "update_sub_event", title: "Update a schedule item", description: "Change a sub-event.", method: "PATCH", path: `${EVENT}/sub-events/{subEventId}`, handler: route(subEvent, "PATCH"), body: subEventUpdateSchema },
  { name: "delete_sub_event", title: "Delete a schedule item", description: "Remove a sub-event.", method: "DELETE", path: `${EVENT}/sub-events/{subEventId}`, handler: route(subEvent, "DELETE"), destructive: true },

  // ---------- Tags ----------
  { name: "list_tags", title: "List guest tags", description: "Tags used to group guests (e.g. Family, VIP).", method: "GET", path: `${EVENT}/tags`, handler: route(tags, "GET"), readOnly: true },
  { name: "create_tag", title: "Create a guest tag", description: "Create a tag for grouping guests.", method: "POST", path: `${EVENT}/tags`, handler: route(tags, "POST"), body: tagSchema },
  { name: "delete_tag", title: "Delete a guest tag", description: "Delete a tag.", method: "DELETE", path: `${EVENT}/tags`, handler: route(tags, "DELETE"), body: deleteTagSchema, destructive: true },

  // ---------- Comments ----------
  { name: "list_comments", title: "List guest comments", description: "Comments guests left on the event page.", method: "GET", path: `${EVENT}/comments`, handler: route(eventComments, "GET"), readOnly: true },
  { name: "delete_comment", title: "Delete a guest comment", description: "Remove a comment from the event page.", method: "DELETE", path: `${EVENT}/comments`, handler: route(eventComments, "DELETE"), body: z.object({ commentId: z.string().uuid() }).strict(), destructive: true },

  // ---------- Event client and client review links ----------
  { name: "get_event_client", title: "Get event's client", description: "The client this event is for (planners and agencies).", method: "GET", path: `${EVENT}/client`, handler: route(eventClient, "GET"), readOnly: true },
  { name: "set_event_client", title: "Set event's client", description: "Link the event to a client, or clientId null to unlink.", method: "PUT", path: `${EVENT}/client`, handler: route(eventClient, "PUT"), body: eventClientAssignSchema },
  { name: "create_client_review_link", title: "Create client review link", description: "Make a read-only link that shows the client RSVP totals (no guest details) and lets them approve.", method: "POST", path: `${EVENT}/client-shares`, handler: route(clientShares, "POST") },
  { name: "revoke_client_review_link", title: "Turn off client review link", description: "Stop a client review link from working.", method: "DELETE", path: `${EVENT}/client-shares/{shareId}`, handler: route(clientShare, "DELETE"), destructive: true },

  // ---------- Workspaces ----------
  { name: "list_workspaces", title: "List workspaces", description: "The host's workspaces (personal and team) and their role in each.", method: "GET", path: "organizations", handler: route(organizations, "GET"), readOnly: true },
  { name: "create_workspace", title: "Create a team workspace", description: "Create a new team workspace.", method: "POST", path: "organizations", handler: route(organizations, "POST"), body: organizationCreateSchema },
  { name: "get_workspace_brand", title: "Get brand kit", description: "The workspace's brand: colours, fonts, logo, email sender name and footer.", method: "GET", path: "organizations/{organizationId}/brand", handler: route(orgBrand, "GET"), readOnly: true },
  { name: "update_workspace_brand", title: "Update brand kit", description: "Save the workspace's brand kit.", method: "PUT", path: "organizations/{organizationId}/brand", handler: route(orgBrand, "PUT"), body: brandInputSchema },
  { name: "reset_workspace_brand", title: "Reset brand kit", description: "Remove the workspace's brand kit.", method: "DELETE", path: "organizations/{organizationId}/brand", handler: route(orgBrand, "DELETE"), destructive: true },
  { name: "list_workspace_members", title: "List workspace members", description: "Team members, their roles and pending invites.", method: "GET", path: "organizations/{organizationId}/members", handler: route(orgMembers, "GET"), readOnly: true },
  { name: "invite_workspace_member", title: "Invite a team member", description: "Invite someone to the workspace by email.", method: "POST", path: "organizations/{organizationId}/members", handler: route(orgMembers, "POST"), body: organizationInviteSchema, outside: true, destructive: true },
  { name: "change_workspace_member_role", title: "Change a team member's role", description: "Change a member's role.", method: "PATCH", path: "organizations/{organizationId}/members/{userId}", handler: route(orgMember, "PATCH"), body: organizationRoleSchema },
  { name: "remove_workspace_member", title: "Remove a team member", description: "Remove someone from the workspace (or leave it, with your own userId).", method: "DELETE", path: "organizations/{organizationId}/members/{userId}", handler: route(orgMember, "DELETE"), destructive: true },
  { name: "cancel_workspace_invite", title: "Cancel a team invite", description: "Cancel a pending workspace invite.", method: "DELETE", path: "organizations/{organizationId}/invites/{inviteId}", handler: route(orgInvite, "DELETE"), destructive: true },
  { name: "accept_workspace_invite", title: "Accept a team invite", description: "Join a workspace using the token from the invite link.", method: "POST", path: "workspace-invites/{token}/accept", handler: route(workspaceInviteAccept, "POST"), unlisted: true },
  { name: "get_workspace_subscription", title: "Get workspace plan", description: "The workspace's organizer plan and billing status.", method: "GET", path: "organizations/{organizationId}/billing/subscription", handler: route(orgSubscription, "GET"), readOnly: true },
  { name: "change_workspace_subscription", title: "Change workspace plan", description: "Change, cancel or resume the workspace's organizer plan. Confirm with the host first.", method: "POST", path: "organizations/{organizationId}/billing/subscription", handler: route(orgSubscription, "POST"), body: organizerSubscriptionActionSchema, destructive: true, unlisted: true },
  { name: "start_workspace_checkout", title: "Buy a workspace plan", description: "Start Stripe checkout for an organizer plan. Returns a checkout link.", method: "POST", path: "organizations/{organizationId}/billing/checkout", handler: route(orgCheckout, "POST"), body: organizerCheckoutSchema, unlisted: true },

  // ---------- Clients ----------
  { name: "list_clients", title: "List clients", description: "The workspace's clients.", method: "GET", path: "organizations/{organizationId}/clients", handler: route(orgClients, "GET"), readOnly: true },
  { name: "create_client", title: "Add a client", description: "Add a client to the workspace.", method: "POST", path: "organizations/{organizationId}/clients", handler: route(orgClients, "POST"), body: clientInputSchema },
  { name: "get_client", title: "Get a client", description: "A client's details and event history with RSVP totals. format=csv returns a spreadsheet.", method: "GET", path: "organizations/{organizationId}/clients/{clientId}", handler: route(orgClient, "GET"), query: { format: { type: "string", enum: ["json", "csv"] } }, readOnly: true },
  { name: "update_client", title: "Update a client", description: "Change a client's details.", method: "PATCH", path: "organizations/{organizationId}/clients/{clientId}", handler: route(orgClient, "PATCH"), body: clientInputSchema.partial() },
  { name: "delete_client", title: "Delete a client", description: "Delete a client (their events stay).", method: "DELETE", path: "organizations/{organizationId}/clients/{clientId}", handler: route(orgClient, "DELETE"), destructive: true },

  // ---------- Webhooks ----------
  { name: "list_webhooks", title: "List webhooks", description: "Webhook endpoints that get RSVP and event updates (e.g. Zapier, Make).", method: "GET", path: "organizations/{organizationId}/webhooks", handler: route(orgWebhooks, "GET"), readOnly: true, unlisted: true },
  { name: "create_webhook", title: "Add a webhook", description: "Send event updates to an https URL. Returns the signing secret once.", method: "POST", path: "organizations/{organizationId}/webhooks", handler: route(orgWebhooks, "POST"), body: webhookInputSchema, unlisted: true, outside: true },
  { name: "update_webhook", title: "Update a webhook", description: "Change a webhook's URL, events or turn it on/off.", method: "PATCH", path: "organizations/{organizationId}/webhooks/{webhookId}", handler: route(orgWebhook, "PATCH"), body: webhookUpdateSchema, unlisted: true, outside: true },
  { name: "delete_webhook", title: "Delete a webhook", description: "Remove a webhook.", method: "DELETE", path: "organizations/{organizationId}/webhooks/{webhookId}", handler: route(orgWebhook, "DELETE"), destructive: true, unlisted: true },
  { name: "send_test_webhook", title: "Send a test webhook", description: "Send a test delivery to a webhook.", method: "POST", path: "organizations/{organizationId}/webhooks/{webhookId}/test", handler: route(orgWebhookTest, "POST"), unlisted: true, outside: true },
];

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

function buildUpload(args: Record<string, unknown>): { body: BodyInit } | { error: string } {
  const data = typeof args.base64 === "string" ? args.base64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "") : "";
  const contentType = typeof args.contentType === "string" ? args.contentType : "";
  const filename = typeof args.filename === "string" && args.filename.trim() ? args.filename.trim().slice(0, 200) : "upload";
  if (!data || !/^[A-Za-z0-9+/]+=*$/.test(data)) return { error: "base64 must be the file's contents, base64-encoded." };
  if (!contentType) return { error: "contentType is required, e.g. image/jpeg." };
  const bytes = Buffer.from(data, "base64");
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) return { error: "The file is empty or too large." };
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], filename, { type: contentType }));
  return { body: form };
}

const UPLOAD_ARGS = {
  base64: { type: "string", description: "The file contents, base64-encoded." },
  contentType: { type: "string", description: "MIME type, e.g. image/jpeg, image/png, video/mp4." },
  filename: { type: "string", description: "File name, e.g. cover.jpg." },
};

/** Path parameter names in a path like "events/{eventId}/guests/{guestId}". */
export function pathParams(path: string): string[] {
  return [...path.matchAll(/\{([A-Za-z]+)\}/g)].map((match) => match[1]);
}

const PARAM_HELP: Record<string, string> = {
  eventId: "Event ID (from list_events).",
  guestId: "Guest ID (from list_guests).",
  responseId: "RSVP ID (from list_responses).",
  memberId: "Co-host ID (from list_cohosts).",
  announcementId: "Message ID (from list_announcements).",
  generationId: "Draft ID returned by ai_draft_message.",
  subEventId: "Schedule item ID (from list_sub_events).",
  shareId: "Review link ID (from create_client_review_link or get_event_client).",
  organizationId: "Workspace ID (from list_workspaces).",
  clientId: "Client ID (from list_clients).",
  userId: "Member user ID (from list_workspace_members).",
  inviteId: "Invite ID (from list_workspace_members).",
  webhookId: "Webhook ID (from list_webhooks).",
  token: "The token at the end of the invite link.",
  slug: "The event's public slug (from get_event).",
};

function toJsonSchema(schema: z.ZodType): JsonSchema {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
  delete json.$schema;
  return json;
}

/** The MCP input schema: path params + query params + body fields, as one flat object where possible. */
export function inputSchema(tool: McpTool): JsonSchema {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const param of pathParams(tool.path)) {
    properties[param] = { ...(param === "token" || param === "slug" ? { type: "string" } : uuid), description: PARAM_HELP[param] ?? param };
    required.push(param);
  }
  for (const [key, schema] of Object.entries(tool.query ?? {})) properties[key] = schema;
  if (tool.build) {
    Object.assign(properties, UPLOAD_ARGS);
    required.push("base64", "contentType");
  }
  let additionalProperties = false;
  if (tool.body) {
    const body = bodySchemaFor(tool.body);
    if (isPlainObjectSchema(body)) {
      Object.assign(properties, body.properties as Record<string, unknown>);
      required.push(...((body.required as string[] | undefined) ?? []));
      additionalProperties = body.additionalProperties !== false;
    } else {
      properties.body = { ...body, description: "Request body." };
      required.push("body");
    }
  }
  return { type: "object", properties, required: [...new Set(required)], additionalProperties };
}

/** Whether the tool's body is sent as-is under `body` rather than merged into the arguments. */
export function wrapsBody(tool: McpTool): boolean {
  return !!tool.body && !isPlainObjectSchema(bodySchemaFor(tool.body));
}

const bodySchemas = new WeakMap<z.ZodType, JsonSchema>();
function bodySchemaFor(schema: z.ZodType): JsonSchema {
  let json = bodySchemas.get(schema);
  if (!json) {
    json = toJsonSchema(schema);
    bodySchemas.set(schema, json);
  }
  return json;
}

function isPlainObjectSchema(json: JsonSchema): boolean {
  return json.type === "object" && !!json.properties && !json.anyOf && !json.oneOf;
}

export function findTool(name: string): McpTool | undefined {
  return MCP_TOOLS.find((tool) => tool.name === name);
}
