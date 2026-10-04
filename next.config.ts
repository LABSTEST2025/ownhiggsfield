import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // AD-7: the web process ships as a standalone Node server (server.js),
  // run by systemd — no Next.js runtime on the VPS.
  output: "standalone",
  experimental: {
    serverActions: {
      // Story 2.5: references ride the launch action base64-encoded — the
      // 1 MB default would reject the request framework-level BEFORE the
      // action runs, and the named 10 Mo French cap (REFERENCE_MAX_BYTES,
      // core/jobs/generation) would never be reached. 14 MB = the base64
      // expansion of a 10 MB file plus prompt/params headroom; the server
      // validation stays the enforcement authority.
      bodySizeLimit: "14mb",
    },
  },
};

export default nextConfig;
