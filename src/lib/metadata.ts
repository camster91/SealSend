import type { Metadata } from "next";
import { BETA_MODE } from "@/lib/constants";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app";
export const SITE_NAME = "SealSend";
export const DEFAULT_TITLE = "SealSend: Online Invitations with RSVP Tracking & Check-in";
export const BETA_DEFAULT_DESCRIPTION =
  "Create online invitations, share a link, collect every reply, and check guests in from your phone. Free beta: one event, up to 100 guests.";
export const PAID_DEFAULT_DESCRIPTION =
  "Create online invitations, share a link, collect every reply, and check guests in from your phone. Free for one event up to 50 guests.";
export function defaultDescription(betaMode: boolean = BETA_MODE) {
  return betaMode ? BETA_DEFAULT_DESCRIPTION : PAID_DEFAULT_DESCRIPTION;
}
export const DEFAULT_DESCRIPTION = defaultDescription();

// One static Open Graph card for every page (public/brand/og.jpg, 1200x630).
export const OG_IMAGE = {
  url: "/brand/og.jpg",
  width: 1200,
  height: 630,
  alt: "SealSend online invitations, live replies and easy check-in, with a friendly seal holding a phone",
};

/** An event's share image: its design when that is a picture, else the site card. Videos and PDFs can't be og:images. */
export function eventOgImages(designUrl: string | null | undefined, designType: string | null | undefined) {
  const path = (designUrl ?? "").split(/[?#]/)[0];
  const usable = Boolean(designUrl) && designType !== "video" && designType !== "pdf" && !/\.(mp4|webm|mov|m4v|pdf)$/i.test(path);
  return usable ? [designUrl as string] : [OG_IMAGE];
}

export function createMetadata({
  title,
  description = DEFAULT_DESCRIPTION,
  path = "",
  keywords,
}: {
  title: string;
  description?: string;
  path?: string;
  keywords?: string[];
}): Metadata {
  const url = `${SITE_URL}${path}`;

  return {
    title,
    description,
    keywords,
    alternates: {
      canonical: url,
    },
    // Next.js replaces (not merges) openGraph and twitter objects from the root layout,
    // so every page repeats the shared image here.
    openGraph: {
      title,
      description,
      url,
      siteName: SITE_NAME,
      type: "website",
      locale: "en_US",
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [OG_IMAGE.url],
    },
  };
}
