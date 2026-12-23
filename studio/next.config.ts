import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  images: { unoptimized: true },
  // ffmpeg-static resolves its binary path at require-time; bundling breaks it.
  serverExternalPackages: ["ffmpeg-static", "bullmq", "ioredis", "@sentry/node", "@opentelemetry/sdk-node", "@opentelemetry/api"],
  experimental: {
    serverActions: { bodySizeLimit: "25mb" },
  },
};

export default nextConfig;
