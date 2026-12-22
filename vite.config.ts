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
