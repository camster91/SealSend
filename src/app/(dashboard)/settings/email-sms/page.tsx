import type { Metadata } from "next";
import Link from "next/link";
import { ProviderSettings } from "@/components/settings/ProviderSettings";

export const metadata: Metadata = { title: "Email and SMS - SealSend", robots: { index: false } };

export default function EmailSmsSettingsPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div>
        <Link href="/settings" className="text-sm text-brand-700 hover:underline">← Settings</Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">Email and SMS</h1>
        <p className="mt-1 text-sm text-gray-600">The Mailgun and Twilio keys SealSend sends with. Only the site owner can see this page.</p>
      </div>
      <ProviderSettings />
    </div>
  );
}
