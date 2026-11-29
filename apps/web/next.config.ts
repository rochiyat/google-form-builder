import path from "node:path";
import type { NextConfig } from "next";

// Browser memanggil /api/* di origin yang sama; Next meneruskannya ke API Go.
// Hasilnya cookie sesi bersifat first-party dan tidak perlu CORS.
// Catatan: nilai ini dibaca saat `next build`, jadi set API_INTERNAL_URL sebelum build.
const API = process.env.API_INTERNAL_URL ?? "http://localhost:8080";

const config: NextConfig = {
  // Image Docker hanya membawa server hasil trace (tanpa node_modules penuh), jadi lebih kecil dan hemat RAM.
  output: "standalone",
  // Monorepo: trace dari root agar paket workspace ikut terbawa.
  outputFileTracingRoot: path.join(__dirname, "../.."),
  transpilePackages: ["@formbuilder/form-schema", "@formbuilder/form-collab"],
  async headers() {
    // Selaras dengan Caddyfile: formulir publik boleh di-iframe, sisanya tidak.
    return [
      { source: "/f/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }] },
      { source: "/((?!f/).*)", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }] },
    ];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default config;
