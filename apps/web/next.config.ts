import path from "node:path";
import dotenv from "dotenv";
import type { NextConfig } from "next";

// The single .env lives at the repository root (on the server, the container gets its settings from the environment).
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const config: NextConfig = {
  // A small self-contained build for Docker (the Dockerfile sets GS_STANDALONE=1; Windows blocks the symlinks it needs).
  ...(process.env.GS_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default config;
