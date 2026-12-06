import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Brand icons live in public/favicon/; serve the conventional root
  // /favicon.ico path (requested by some browsers/crawlers) from that set.
  async rewrites() {
    return [
      {
        source: "/favicon.ico",
        destination: "/favicon/favicon.ico",
      },
    ];
  },
  // Brand logo <Image>s use a ?v=2 cache-busting suffix (see src/app/layout.tsx);
  // Next 16 requires local image query strings to be allow-listed here.
  images: {
    localPatterns: [
      {
        pathname: "/favicon/**",
        search: "?v=2",
      },
    ],
  },
  // Hide the dev overlay indicator: it throws a noisy
  // "releasePointerCapture ... No active pointer with the given id" error
  // in the browser console while navigating. Dev-only, no effect on production.
  devIndicators: false,
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
