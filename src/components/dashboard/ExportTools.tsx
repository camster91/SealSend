'use client';

interface ExportToolsProps {
  eventTitle: string;
  designUrl: string | null;
}

/** Download the invite's design. Invites themselves go out from SealSend, so there is no email HTML to copy. */
export function ExportTools({
  eventTitle,
  designUrl,
}: ExportToolsProps) {
  if (!designUrl) return null;

  function handleDownloadDesign() {
    if (!designUrl) return;
    const a = document.createElement('a');
    a.href = designUrl;
    a.download = `${eventTitle.replace(/\s+/g, '-').toLowerCase()}-design`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-white">
      <div className="border-b border-border px-6 py-3.5">
        <h2 className="text-sm font-semibold text-ink">Your design</h2>
      </div>
      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:px-6">
        <button
          type="button"
          onClick={handleDownloadDesign}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-input bg-white px-4 py-3 text-sm font-medium text-ink transition-colors hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
          </svg>
          Download Design
        </button>
      </div>
    </div>
  );
}
