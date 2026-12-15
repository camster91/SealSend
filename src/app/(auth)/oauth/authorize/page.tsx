import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { checkAuthorizeRequest, redirectWith } from "@/lib/mcp/oauth";
import { ConnectAssistantForm } from "@/components/auth/ConnectAssistantForm";

export const metadata: Metadata = {
  title: "Connect an AI assistant",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AuthorizeAssistantPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") values[key] = value;

  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    const here = `/oauth/authorize?${new URLSearchParams(values).toString()}`;
    redirect(`/login?redirect=${encodeURIComponent(here)}`);
  }

  const check = await checkAuthorizeRequest(values);
  if (!check.ok && !check.redirect) {
    return (
      <div className="text-center">
        <h1 className="font-display text-3xl text-ink">Can&apos;t connect</h1>
        <p className="mt-3 text-sm text-neutral-600">{check.message}</p>
      </div>
    );
  }
  if (!check.ok) redirect(redirectWith(check.redirectUri, { error: check.error, error_description: check.description, state: check.state }));

  return (
    <ConnectAssistantForm
      clientName={check.request.client.client_name}
      redirectHost={new URL(check.request.redirectUri).host}
      accountEmail={user.email ?? ""}
      params={values}
    />
  );
}
