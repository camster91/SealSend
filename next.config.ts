import type { NextConfig } from "next";
import { PRIVATE_SEARCH_HEADER, PRIVATE_SEARCH_ROUTES } from "./src/lib/search-indexing";

const upgradeInsecureRequests = process.env.NEXT_PUBLIC_SITE_URL?.startsWith('https://')
  ? '; upgrade-insecure-requests'
  : '';

const nextConfig: NextConfig = {
  // The Docker image uses standalone output; the Cloudflare Worker build does not.
  ...(process.env.SEALSEND_TARGET === "cloudflare" ? {} : { output: "standalone" as const }),
  turbopack: {
    root: process.cwd(),
  },
  images: {
    remotePatterns: [],
  },
  // Add cache busting for static assets
  assetPrefix: process.env.NODE_ENV === 'production' ? undefined : undefined,
  // Force new build ID on each deployment
  generateBuildId: async () => {
    return 'build-' + Date.now();
  },
  // Add headers for cache control
  async rewrites() {
    return [
      {
        source: '/uploads/:path*',
        destination: '/api/uploads/:path*',
      },
      // OAuth discovery for AI assistants connecting to /api/mcp (src/lib/mcp/oauth.ts).
      { source: '/.well-known/oauth-authorization-server', destination: '/api/oauth/metadata' },
      { source: '/.well-known/oauth-authorization-server/:path*', destination: '/api/oauth/metadata' },
      { source: '/.well-known/openid-configuration', destination: '/api/oauth/metadata' },
      { source: '/.well-known/oauth-protected-resource/mcp', destination: '/api/oauth/resource-metadata?for=directory' },
      { source: '/.well-known/oauth-protected-resource', destination: '/api/oauth/resource-metadata' },
      { source: '/.well-known/oauth-protected-resource/:path*', destination: '/api/oauth/resource-metadata' },
      { source: '/.well-known/openai-apps-challenge', destination: '/api/openai-challenge' },
    ];
  },
  async headers() {
    return [
      ...PRIVATE_SEARCH_ROUTES.map((source) => ({
        source,
        headers: [{ key: 'X-Robots-Tag', value: PRIVATE_SEARCH_HEADER }],
      })),
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; font-src 'self' data:; connect-src 'self' https://api.stripe.com; frame-src https://js.stripe.com https://hooks.stripe.com; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'${upgradeInsecureRequests}`,
          },
        ],
      },
      {
        source: '/events/:eventId/check-in',
        headers: [{ key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' }],
      },
      {
        source: '/:all*(svg|jpg|png|css|js)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=0, must-revalidate',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
