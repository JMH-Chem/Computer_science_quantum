import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const result = await build({
  root,
  configFile: false,
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: resolve(root, "src/guide.tsx"),
      formats: ["iife"],
      name: "HydrogenGuide",
    },
  },
});
const [{ output }] = Array.isArray(result) ? result : [result];
const script = output.find((item) => item.type === "chunk" && item.isEntry);
const style = output.find(
  (item) => item.type === "asset" && item.fileName.endsWith(".css"),
);
if (
  output.length !== 2 ||
  !script ||
  !style ||
  script.imports.length ||
  script.dynamicImports.length
) {
  throw new Error(
    "The offline guide must contain one independent script and its stylesheet.",
  );
}

const read = (path) => readFile(resolve(root, path), "utf8");
const licenses = await Promise.all(
  ["react", "react-dom", "scheduler", "lucide-react"].map(
    async (name) =>
      name + "\n" + (await read("node_modules/" + name + "/LICENSE")),
  ),
);
licenses.push(
  "QuantumLabSans & LabPlateSerif\n" + (await read("public/FONT-LICENSE.txt")),
);
const template = await read("guide.html");
const icon = encodeURIComponent(await read("public/favicon.svg"));
const html = template
  .replace(
    'href="/favicon.svg"',
    () => 'href="data:image/svg+xml,' + icon + '"',
  )
  .replace("</head>", () => "<style>" + style.source + "</style>\n</head>")
  .replace(
    '<script type="module" src="/src/guide.tsx"></script>',
    () =>
      "<script>" +
      script.code.replace(/<\/script/gi, "<\\/script") +
      "</script>",
  )
  .replace(
    "</html>",
    () =>
      "<!--\n" + licenses.join("\n\n").replaceAll("--", "—") + "\n-->\n</html>",
  );
const dist = resolve(root, "dist");
await mkdir(dist, { recursive: true });
await writeFile(resolve(dist, "guide.html"), html);
console.log(
  "Built offline guide.html (" + Buffer.byteLength(html) + " bytes).",
);
