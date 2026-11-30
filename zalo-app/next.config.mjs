/** @type {import('next').NextConfig} */
const nextConfig = {
  // zca-js uses native modules (ws, crypto-js, etc.) that shouldn't be bundled
  serverExternalPackages: ["zca-js", "sharp", "ws", "better-sqlite3"],
  // Use standalone mode for production deployment
  // output: "standalone",
  // Fix Turbopack module resolution for @ alias
  turbopack: {
    resolveAlias: {
      '@/lib/zalo': './src/lib/zalo.js',
      '@/lib/store': './src/lib/store.js',
      '@/lib/db': './src/lib/db.js',
      '@/lib/zalo.js': './src/lib/zalo.js',
      '@/lib/store.js': './src/lib/store.js',
      '@/lib/db.js': './src/lib/db.js',
    },
    resolveExtensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
  },
};

export default nextConfig;

