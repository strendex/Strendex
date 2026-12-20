import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // 75 is Next's default, used by every image that sets no quality.
    // 65 is for the homepage hero photos only (components/home/Hero.tsx).
    qualities: [65, 75],
  },
};

export default nextConfig;
