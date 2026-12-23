import type { Metadata } from "next";
import Link from "next/link";
import { AppDirectorySettings } from "@/components/settings/AppDirectorySettings";

export const metadata: Metadata = { title: "App directories - SealSend", robots: { index: false } };

export default function AppDirectoriesPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div>
        <Link href="/settings" className="text-sm text-brand-700 hover:underline">← Settings</Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">App directories</h1>
        <p className="mt-1 text-sm text-gray-600">Get SealSend listed inside Claude and ChatGPT. Only the site owner can see this page.</p>
      </div>
      <AppDirectorySettings />
    </div>
  );
}
