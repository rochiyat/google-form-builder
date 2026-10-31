import type { NextConfig } from "next";

// Browser memanggil /api/* di origin yang sama; Next meneruskannya ke API Go.
// Hasilnya cookie sesi bersifat first-party dan tidak perlu CORS.
// Catatan: nilai ini dibaca saat `next build`, jadi set API_INTERNAL_URL sebelum build.
const API = process.env.API_INTERNAL_URL ?? "http://localhost:8080";

const config: NextConfig = {
  transpilePackages: ["@formbuilder/form-schema"],
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default config;
