import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  //* Slim, self-contained runtime output for the production Docker image
  output: "standalone",
  images: {
    remotePatterns: [
      {
        hostname: "picsum.photos",
        protocol: "https",
      },
      {
        //* Seeded posts and avatars hotlink Unsplash's CDN (see
        //* apps/backend/scripts/seed-database.ts). next/image refuses hosts
        //* that are not listed here.
        hostname: "images.unsplash.com",
        protocol: "https",
      },
      {
        hostname: "res.cloudinary.com",
        protocol: "https",
      },
      {
        hostname: "avatars.githubusercontent.com",
        protocol: "https",
      },

      {
        hostname: "github.com",
        protocol: "https",
      },
      {
        hostname: "cdn.jsdelivr.net",
        protocol: "https",
      },
    ],
  },
  async rewrites() {
    const isDevelopment = process.env.NODE_ENV === "development";
    const backendUrl = isDevelopment
      ? process.env.NEXT_PUBLIC_API_URL_DEVELOPMENT
      : process.env.NEXT_PUBLIC_API_URL_PRODUCTION;
    if (!backendUrl) {
      console.error("Backend URL is not defined. Check your .env.local file.");
      return [];
    }
    return [
      {
        source: "/api/backend/:path*",
        destination: `${backendUrl}/:path*`,
      },
    ];
  },
};

export default nextConfig;
