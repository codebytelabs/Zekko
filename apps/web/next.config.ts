// SPDX-License-Identifier: MIT OR Apache-2.0
import type { NextConfig } from 'next';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' https: wss: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@zekko/design-tokens', '@zekko/pq-sdk', '@zekko/provider'],
  images: {
    unoptimized: true,
  },
  webpack(config, { isServer, webpack }) {
    config.experiments = {
      ...config.experiments,
      asyncWebAssembly: true,
      layers: true,
    };

    config.output = config.output ?? {};
    config.output.environment = {
      ...config.output.environment,
      asyncFunction: true,
    };

    if (!isServer) {
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /wasm-node/,
        })
      );
    } else {
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /\.\.\/wasm\/zekko_wasm/,
        })
      );
    }

    return config;
  },
  async redirects() {
    return [
      {
        source: '/scanner',
        destination: '/docs/cbom-scanner',
        permanent: true,
      },
      {
        source: '/scanner/:path*',
        destination: '/docs/cbom-scanner',
        permanent: true,
      },
      {
        source: '/testnet',
        destination: '/#testnet',
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: CONTENT_SECURITY_POLICY,
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
