import type { NextConfig } from 'next';

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required web environment variable: ${name}`);
  }

  return value;
}

const apiOrigin = new URL(requiredEnv('NEXT_PUBLIC_API_URL')).origin;
const imageSources = requiredEnv('NEXT_PUBLIC_IMAGE_SOURCES')
  .split(',')
  .map((source) => new URL(source.trim()))
  .map((source) => ({
    protocol: source.protocol.slice(0, -1) as 'http' | 'https',
    hostname: source.hostname,
    ...(source.port ? { port: source.port } : {}),
    pathname: source.pathname,
  }));

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,

  images: {
    // Explicit allow-list: `next/image` proxies and re-encodes remote images,
    // so an open pattern would turn this app into someone else's CDN.
    remotePatterns: [...imageSources],
    formats: ['image/avif', 'image/webp'],
    // Matches the card widths actually rendered by the grid, so the generated
    // srcset has no wasted variants.
    imageSizes: [96, 128, 256, 384],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920],
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
          },
        ],
      },
    ];
  },

  env: {
    NEXT_PUBLIC_API_ORIGIN: apiOrigin,
  },
};

export default nextConfig;
