"use client";

import type { BuilderData, BuilderScreen } from "@/lib/event-builder/schema";
import type { EventCustomization } from "@/types/database";
import type { PlanIntent } from "@/lib/upgrade-offers";
import { BuilderShell } from "./BuilderShell";
import { BasicsScreen } from "./screens/BasicsScreen";
import { GuestsScreen } from "./screens/GuestsScreen";
import { LookScreen } from "./screens/LookScreen";
import { ReviewScreen } from "./screens/ReviewScreen";

export interface EventBuilderProps {
  mode: "create" | "edit";
  eventId?: string;
  initial: BuilderData;
  organizationId?: string;
  templateCustomization?: Partial<EventCustomization>;
  initialStatus?: "draft" | "published";
  initialScreen?: BuilderScreen;
  /** Server-computed: true when the AI chat is configured. Shows "Switch to chat" on a saved draft. */
  aiChatEnabled?: boolean;
  /** Server-computed: true when AI cover images are configured. Shows "Generate with AI" on the Look screen. */
  aiCoverEnabled?: boolean;
  /** Set when the host came from pricing with ?plan=event_pass; Review offers that checkout. */
  planIntent?: PlanIntent;
}

/** Client wrapper: server pages can't pass the screens function map, so it lives here. */
export function EventBuilder(props: EventBuilderProps) {
  return (
    <BuilderShell
      {...props}
      screens={{
        basics: (ctx) => <BasicsScreen ctx={ctx} />,
        look: (ctx) => <LookScreen ctx={ctx} />,
        guests: (ctx) => <GuestsScreen ctx={ctx} />,
        review: (ctx) => <ReviewScreen ctx={ctx} />,
      }}
    />
  );
}
