"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Download } from "lucide-react";

interface ExportCSVButtonProps {
  eventId: string;
}

export function ExportCSVButton({ eventId }: ExportCSVButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleExport() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/responses?format=csv`);
      if (!res.ok) {
        setError("The CSV couldn't be downloaded. Please try again.");
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `responses-${eventId}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Safari may not have started the download yet if the URL is revoked right away.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("The CSV couldn't be downloaded. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Button variant="outline" size="sm" onClick={handleExport} loading={loading}>
        <Download className="mr-2 h-4 w-4" />
        Export CSV
      </Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
