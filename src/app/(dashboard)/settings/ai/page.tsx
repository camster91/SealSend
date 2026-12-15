import type { Metadata } from "next";
import Link from "next/link";
import { AiAssistantSettings } from "@/components/settings/AiAssistantSettings";
import { mcpResourceUrl } from "@/lib/mcp/oauth";

export const metadata: Metadata = { title: "AI assistants - SealSend" };

export default function AiAssistantsSettingsPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div>
        <Link href="/settings" className="text-sm text-brand-700 hover:underline">← Settings</Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">AI assistants</h1>
        <p className="mt-1 text-sm text-gray-600">
          Connect Claude, ChatGPT or another AI app, then ask it to create events, add guests, send invitations and check RSVPs for you.
        </p>
      </div>
      <AiAssistantSettings serverUrl={mcpResourceUrl()} />
    </div>
  );
}
