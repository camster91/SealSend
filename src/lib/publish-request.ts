/**
 * What a publish request asks for. Callers send `{ publish: true | false }`, so a stale tab
 * can't flip a live event back to draft. A request with no body keeps the old toggle.
 */
export type PublishStatus = "draft" | "published";

export function desiredPublishStatus(currentStatus: string, body: unknown): PublishStatus {
  const publish = body && typeof body === "object" ? (body as { publish?: unknown }).publish : undefined;
  if (typeof publish === "boolean") return publish ? "published" : "draft";
  return currentStatus === "published" ? "draft" : "published";
}
