import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@repo/shared', '@repo/ai', '@repo/db'],
};

export default config;
