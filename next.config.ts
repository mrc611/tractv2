import type { NextConfig } from "next";

// Serve the app under a sub-path of an ordinary domain (e.g. "/<secret>") so
// neither DNS, TLS SNI nor certificate logs reveal a dedicated subdomain.
// Build-time only: changing it requires a rebuild.
const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");
if (basePath && !/^\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/.test(basePath))
  throw new Error('TRACT_BASE_PATH must look like "/some-path"');

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  basePath: basePath || undefined,
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  // Next 16 blocks dev assets requested from a different host, which leaves
  // the page unhydrated (all buttons stop working). The app is routinely
  // opened over localhost, 127.0.0.1 and the LAN while developing.
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    "192.168.1.151",
    "192.168.0.50",
  ],
};

export default nextConfig;
