import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: {
    chunkSizeWarningLimit: 6000,
    rollupOptions: {
      input: { workbench: "index.html", guide: "guide.html" },
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes("/node_modules/plotly.js-dist-min/")) return "plotly";
          if (id.includes("/node_modules/3dmol/")) return "molecule";
        },
      },
    },
  },
});
