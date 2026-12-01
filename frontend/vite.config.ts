import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      name: "browser-license-notices",
      async generateBundle() {
        const names = [
          "react",
          "react-dom",
          "scheduler",
          "lucide-react",
          "3dmol",
          "plotly.js-dist-min",
        ];
        const notices = await Promise.all(
          names.map(async (name) => {
            const root = new URL(
              "./node_modules/" + name + "/",
              import.meta.url,
            );
            const info = JSON.parse(
              await readFile(new URL("package.json", root), "utf8"),
            );
            return (
              name +
              " " +
              info.version +
              "\n" +
              (await readFile(new URL("LICENSE", root), "utf8"))
            );
          }),
        );
        this.emitFile({
          type: "asset",
          fileName: "THIRD-PARTY.txt",
          source: notices.join("\n\n"),
        });
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: {
    chunkSizeWarningLimit: 6000,
    rollupOptions: {
      input: { workbench: "index.html" },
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
