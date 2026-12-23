import type { Metadata } from "next";
import Link from "next/link";
import { ProviderSettings } from "@/components/settings/ProviderSettings";

export const metadata: Metadata = { title: "Email, SMS, payments and AI - SealSend", robots: { index: false } };

export default function EmailSmsSettingsPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div>
        <Link href="/settings" className="text-sm text-brand-700 hover:underline">← Settings</Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">Email, SMS, payments and AI</h1>
        <p className="mt-1 text-sm text-gray-600">Paste one key for each service and SealSend sets up the rest. Only the site owner can see this page.</p>
      </div>
      <ProviderSettings />
    </div>
  );
}
