import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // AD-7: the web process ships as a standalone Node server (server.js),
  // run by systemd — no Next.js runtime on the VPS.
  output: "standalone",
};

export default nextConfig;
