/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // packages/* are consumed as TypeScript source across the pnpm workspace.
  transpilePackages: ['@agent-os/types', '@agent-os/llm', '@agent-os/tool-sdk'],
};

export default nextConfig;
