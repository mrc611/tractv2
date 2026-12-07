import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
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
