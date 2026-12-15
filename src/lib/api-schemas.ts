/**
 * Request body rules shared by API routes and the MCP tools (src/lib/mcp/tools.ts),
 * so an AI client sees exactly the inputs a route accepts.
 */
import { z } from "zod";
import { eventBriefSchema } from "@/lib/event-brief";
import { messageAudienceSchema } from "@/lib/messages/audience";
import { ORGANIZER_PLANS, type OrganizerPlan } from "@/lib/constants";
import { ORGANIZATION_ROLES } from "@/lib/auth/event-access";
import { INVITABLE_ORGANIZATION_ROLES } from "@/lib/auth/organization-access";

export const aiEventDraftRequestSchema = z.object({
  brief: eventBriefSchema,
  timezone: z.string().min(1).max(100).refine((value) => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }),
}).strict();

export const announcementDraftRequestSchema = z.object({
  intent: z.string().trim().min(10).max(1000),
  tone: z.enum(["warm", "professional", "playful", "formal", "casual"]),
  length: z.enum(["short", "standard", "detailed"]),
  urgency: z.enum(["low", "normal", "high"]),
  channel: z.enum(["email", "sms"]),
}).strict();

export const announcementDraftOutcomeSchema = z.object({ outcome: z.enum(["accepted", "rejected"]).optional(), helpful: z.boolean().optional() }).strict().refine((value) => value.outcome !== undefined || value.helpful !== undefined);

export const eventCheckoutSchema = z.object({
  eventId: z.string().uuid(),
  tier: z.literal("event_pass"),
});

export const smsTopUpSchema = z.object({ eventId: z.string().uuid() });

export const audiencePreviewSchema = z.object({
  subject: z.string().min(1).max(200),
  message: z.string().min(1).max(5000),
  sendAt: z.string().datetime({ offset: true }).nullable(),
  audience: messageAudienceSchema,
  channels: z.array(z.enum(["email", "sms"])).min(1).max(2),
}).strict();

export const eventClientAssignSchema = z.object({ clientId: z.string().uuid().nullable() }).strict();

export const responseLinkSchema = z.union([
  z.object({ guestId: z.string().uuid() }).strict(),
  z.object({ addGuest: z.literal(true) }).strict(),
]);

export const signupItemSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(500).optional(),
  category: z.string().max(100).optional(),
  slots: z.number().int().min(1).max(100).default(1),
});

export const tagSchema = z.object({
  tag_name: z.string().min(1).max(50).trim(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().default("#7c3aed"),
});

export const deleteTagSchema = z.object({
  tagId: z.string().uuid(),
});

export const feedbackSchema = z.object({
  category: z.enum(["setup", "ai_draft", "guest_management", "communications", "check_in", "other"]),
  rating: z.number().int().min(1).max(5),
  message: z.string().trim().min(5).max(2000),
  mayContact: z.boolean(),
}).strict();

export const organizerCheckoutSchema = z.object({
  plan: z.enum(Object.keys(ORGANIZER_PLANS) as [OrganizerPlan, ...OrganizerPlan[]]),
}).strict();

export const organizerSubscriptionActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("change"), plan: z.enum(Object.keys(ORGANIZER_PLANS) as [OrganizerPlan, ...OrganizerPlan[]]) }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("resume") }).strict(),
]);

export const organizationRoleSchema = z.object({ role: z.enum(ORGANIZATION_ROLES) }).strict();

export const organizationInviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(INVITABLE_ORGANIZATION_ROLES),
}).strict();

export const organizationCreateSchema = z.object({ name: z.string().trim().min(1, "Workspace name is required").max(120) }).strict();
