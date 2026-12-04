const api = process.env.API_INTERNAL_URL || 'http://127.0.0.1:4600';
const edge = process.env.EDGE_INTERNAL_URL || 'http://127.0.0.1:4610';

/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ['@streamsphere/shared'],
  poweredByHeader: false,
  // The browser talks to one origin: this proxy locally, the reverse proxy in deployment.
  async rewrites() {
    return [
      // Service-to-service endpoints are not forwarded to the API. First match wins.
      { source: '/api/v1/internal/:path*', destination: '/not-found' },
      { source: '/api/:path*', destination: `${api}/api/:path*` },
      { source: '/media/t/:path*', destination: `${edge}/media/t/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ];
  },
};
