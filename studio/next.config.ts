import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  images: { unoptimized: true },
  // ffmpeg-static resolves its binary path at require-time; bundling breaks it.
  serverExternalPackages: ["ffmpeg-static", "bullmq", "ioredis"],
  experimental: {
    serverActions: { bodySizeLimit: "25mb" },
  },
};

export default nextConfig;
