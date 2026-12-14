import { MARKETING_CHANNELS } from "@/lib/analytics/marketing-attribution";
import { z } from "zod";
import { isSafeRelativeUploadPath } from "@/lib/sanitize";
import { messageAudienceSchema } from "@/lib/messages/audience";
import { eventBriefContextSchema } from "@/lib/event-brief";

/** True when Intl knows the zone; an unknown one would make dates fall back to UTC silently. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

const timeZoneSchema = z.string().min(1).max(100).refine(isValidTimeZone, "Choose a valid time zone");

/** Reject javascript:/data: and require https or same-origin /uploads paths */
export function isSafeHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isSafeRelativeUploadPath(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const safeHttpUrl = z
  .string()
  .max(500)
  .refine(isSafeHttpUrl, "URL must be https:// or a /uploads/ path");

const optionalSafeHttpUrl = z
  .string()
  .max(500)
  .refine((v) => v === "" || isSafeHttpUrl(v), "URL must be https:// or a /uploads/ path")
  .optional();

// "" means "not set" (no logo, background or music); clients send it for blank
// pickers, so treat it as null rather than rejecting the whole event.
const optionalNullableSafeHttpUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .max(500)
    .nullable()
    .refine((v) => v === null || isSafeHttpUrl(v), "URL must be https:// or a /uploads/ path"),
);

export const loginSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
});

export const signupSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
});

export const sendCodeSchema = z
  .object({
    method: z.enum(["email", "phone"]),
    email: z.string().email().optional(),
    phone: z.string().min(7).max(30).optional(),
    eventId: z.string().uuid().optional(),
  })
  .refine((data) => (data.method === "email" ? !!data.email : !!data.phone), {
    message: "Email or phone is required for the selected method",
  });

export const verifyCodeSchema = z
  .object({
    channel: z.enum(MARKETING_CHANNELS).optional().catch(undefined),
    method: z.enum(["email", "phone"]),
    email: z.string().email().optional(),
    phone: z.string().min(7).max(30).optional(),
    code: z.string().regex(/^\d{6}$/, "Code must be 6 digits"),
    eventId: z.string().uuid().optional(),
  })
  .refine((data) => (data.method === "email" ? !!data.email : !!data.phone), {
    message: "Email or phone is required for the selected method",
  });

export const eventCreateSchema = z.object({
  title: z.string().min(1, "Event title is required").max(200),
  description: z.string().max(2000).optional(),
  invitation_headline: z.string().max(200).optional(),
  invitation_body: z.string().max(2000).optional(),
  reminder_sequence: z.array(z.object({
    timing: z.enum(["rsvp_deadline", "one_week_before", "one_day_before", "event_day", "after_event"]),
    subject: z.string().min(1).max(200),
    message: z.string().min(1).max(5000),
  }).strict()).max(5).optional(),
  event_brief: eventBriefContextSchema.nullable().optional(),
  ai_generation_id: z.string().uuid().optional(),
  ai_edit_count: z.number().int().min(0).max(100).optional(),
  event_date: z.string().optional(),
  event_end_date: z.string().optional(),
  event_timezone: timeZoneSchema.default("UTC"),
  location_name: z.string().max(200).optional(),
  location_address: z.string().max(500).optional(),
  host_name: z.string().max(200).optional(),
  dress_code: z.string().max(100).optional(),
  rsvp_deadline: z.string().optional(),
  registry_links: z.array(z.object({
    label: z.string().min(1).max(100),
    url: safeHttpUrl,
  })).max(10).optional(),
  max_attendees: z.number().int().min(1).max(10000).nullable().optional(),
  allow_plus_ones: z.boolean().optional(),
  max_guests_per_rsvp: z.number().int().min(1).max(50).optional(),
  design_url: optionalSafeHttpUrl,
  design_type: z.enum(["image", "pdf", "upload", "video", "url"]).default("upload"),
  customization: z
    .object({
      primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#7c3aed"),
      backgroundColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#ffffff"),
      backgroundImage: optionalNullableSafeHttpUrl.default(null),
      fontFamily: z.string().max(50).default("Inter"),
      displayFont: z.string().max(50).nullable().optional(),
      layoutStyle: z.enum(["classic", "editorial", "arch", "minimal"]).nullable().optional(),
      motif: z.enum(["none", "botanical", "monogram", "celestial", "frame"]).nullable().optional(),
      themeId: z.string().max(64).nullable().optional(),
      buttonStyle: z.enum(["rounded", "pill", "square"]).default("rounded"),
      showCountdown: z.boolean().default(true),
      audioUrl: optionalNullableSafeHttpUrl.default(null),
      logoUrl: optionalNullableSafeHttpUrl.default(null),
      imageFit: z.enum(["contain", "cover"]).default("contain"),
      imagePosition: z.enum(["top", "center", "bottom"]).default("center"),
    })
    .optional(),
  status: z.enum(["draft", "published"]).default("draft"),
  auto_reminders: z.boolean().optional(),
});

export const eventUpdateSchema = eventCreateSchema.extend({
  event_timezone: timeZoneSchema,
  // A cleared date is saved as SQL NULL.
  event_date: z.string().nullable(),
  event_end_date: z.string().nullable(),
  rsvp_deadline: z.string().nullable(),
  design_type: z.enum(["image", "pdf", "upload", "video", "url"]),
  status: z.enum(["draft", "published", "archived"]),
}).partial();

export const rsvpFieldSchema = z.object({
  field_name: z.string().min(1),
  field_label: z.string().min(1),
  field_type: z.enum([
    "attendance",
    "text",
    "select",
    "multiselect",
    "number",
    "email",
    "phone",
    "textarea",
  ]),
  options: z.array(z.string()).nullable().optional(),
  placeholder: z.string().nullable().optional(),
  is_required: z.boolean().default(false),
  is_enabled: z.boolean().default(true),
  per_person: z.boolean().default(false),
  sort_order: z.number().default(0),
});

export const guestSchema = z.object({
  name: z.string().min(1, "Guest name is required").max(200),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().max(20).optional().or(z.literal("")),
  notes: z.string().max(500).optional().or(z.literal("")),
});

/** Same email rule as guestSchema, for checking one row at a time. */
export function isValidGuestEmail(email: string): boolean {
  return z.string().email().max(320).safeParse(email).success;
}

export const guestBulkSchema = z.array(
  z.object({
    name: z.string().min(1, "Guest name is required").max(200),
    // Checked per row in the bulk route: a bad email is dropped for that row, not the whole import.
    email: z.string().max(320).optional().or(z.literal("")),
    phone: z.string().max(40).optional().or(z.literal("")),
    notes: z.string().max(500).optional().or(z.literal("")),
  })
).min(1, "At least one guest is required").max(500, "Maximum 500 guests per import");

export const commentSchema = z.object({
  author_name: z.string().min(1, "Name is required").max(100),
  message: z.string().min(1, "Message is required").max(1000),
  is_private: z.boolean().optional().default(false),
});

export const announcementSchema = z.object({
  subject: z.string().min(1, "Subject is required").max(200),
  message: z.string().min(1, "Message is required").max(5000),
  audience: messageAudienceSchema,
  channels: z.array(z.enum(["email", "sms"])).min(1).max(2),
  scheduledAt: z.union([z.literal("now"), z.string().datetime({ offset: true })]),
  approved: z.literal(true),
  approvalProof: z.string().min(1).max(256),
}).strict();

export const eventMemberInviteSchema = z.object({
  email: z.string().email().max(320).transform((value) => value.toLowerCase()),
  role: z.enum(["manager", "check_in", "viewer"]),
});

export const eventMemberRoleSchema = z.object({
  role: z.enum(["manager", "check_in", "viewer"]),
});

export const plusOneDataSchema = z.object({
  name: z.string().min(1, "Name is required"),
  email: z.string().email().optional().or(z.literal("")),
  answers: z.record(z.string(), z.unknown()).optional(),
});

export const rsvpSubmissionSchema = z.object({
  respondent_name: z.string().min(1, "Your name is required").max(100),
  respondent_email: z.string().email().optional().or(z.literal("")),
  status: z.enum(["attending", "not_attending", "maybe"]),
  headcount: z.number().int().min(1).max(50).default(1),
  response_data: z.record(z.string(), z.unknown()).default({}),
  plus_ones: z.array(plusOneDataSchema).default([]),
  guest_id: z.string().uuid().optional(),
  edit_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type SignupInput = z.infer<typeof signupSchema>;
export type EventCreateInput = z.infer<typeof eventCreateSchema>;
export type EventUpdateInput = z.infer<typeof eventUpdateSchema>;
export type GuestInput = z.infer<typeof guestSchema>;
export type GuestBulkInput = z.infer<typeof guestBulkSchema>;
export type CommentInput = z.infer<typeof commentSchema>;
export type AnnouncementInput = z.infer<typeof announcementSchema>;
export type RSVPSubmissionInput = z.infer<typeof rsvpSubmissionSchema>;
export type PlusOneDataInput = z.infer<typeof plusOneDataSchema>;
