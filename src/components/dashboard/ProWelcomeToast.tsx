"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";

/** Shown after annual Pro checkout (/dashboard?subscribed=pro). The webhook may land a moment later. */
export function ProWelcomeToast() {
  const [visible, setVisible] = useState(true);
  const router = useRouter();

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("subscribed");
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);

    // Refresh once so the plan shows Pro as soon as Stripe's webhook has arrived.
    const refresh = setTimeout(() => router.refresh(), 4000);
    const hide = setTimeout(() => setVisible(false), 8000);
    return () => {
      clearTimeout(refresh);
      clearTimeout(hide);
    };
  }, [router]);

  if (!visible) return null;

  return (
    <div role="status" className="fixed bottom-6 right-6 z-50 max-w-sm animate-in slide-in-from-bottom-4 fade-in rounded-xl border border-green-200 bg-green-50 px-5 py-3 shadow-lg">
      <div className="flex items-start gap-2">
        <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
        <div>
          <p className="text-sm font-semibold text-green-800">Welcome to SealSend Pro</p>
          <p className="mt-0.5 text-sm text-green-800">It can take a moment to apply. Refresh if your plan still shows Free.</p>
        </div>
      </div>
    </div>
  );
}
