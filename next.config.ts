import type { NextConfig } from "next";

// Serve the app under a sub-path of an ordinary domain (e.g. "/<secret>") so
// neither DNS, TLS SNI nor certificate logs reveal a dedicated subdomain.
// Build-time only: changing it requires a rebuild.
const basePath = (process.env.TRACT_BASE_PATH || "").replace(/\/+$/, "");
if (basePath && !/^\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/.test(basePath))
  throw new Error('TRACT_BASE_PATH must look like "/some-path"');

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

// Next's hydration payload is inline, so a strict nonce policy would require
// threading a nonce through the whole app. This policy still blocks external
// scripts, objects and framing while keeping the PWA working. Dev is excluded:
// Turbopack's HMR uses eval and websockets.
if (process.env.NODE_ENV === "production")
  securityHeaders.push({
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-src 'none'",
      "frame-ancestors 'self'",
      "form-action 'self'",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "font-src 'self' data:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self' 'unsafe-inline'",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
    ].join("; "),
  });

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
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
