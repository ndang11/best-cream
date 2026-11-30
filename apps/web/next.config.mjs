/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@best-cream/shared'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;

