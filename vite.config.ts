import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The strict CSP in index.html is for production. Vite's React Refresh
// preamble/HMR needs development-only inline code and websockets, so remove
// that meta tag only while the dev server is transforming index.html.
const productionCspOnly = (): Plugin => ({
  name: "gad-honey-production-csp-only",
  transformIndexHtml(html, context) {
    if (!context.server) return html;
    return html.replace(
      /\s*<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/i,
      ""
    );
  },
});

export default defineConfig({
  plugins: [react(), productionCspOnly()],
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    cors: false,
    // Dev only: lets the admin UI opened from a phone on the same Wi-Fi
    // reach the local API through this dev server instead of localhost.
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
        headers: { origin: "http://127.0.0.1:5174" },
      },
      "/uploads": "http://127.0.0.1:4000",
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    cors: false,
  },
  build: {
    sourcemap: false,
  },
});
