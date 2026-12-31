import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";
import path from "path";
import {
  rendererBundleReport,
  rendererCodeSplitting,
} from "./scripts/build/renderer-bundle-config.mjs";

const require = createRequire(import.meta.url);
const pdfPackageRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));

export default defineConfig({
  plugins: [react(), rendererBundleReport("renderer")],
  root: path.resolve(import.meta.dirname, "src/renderer"),
  base: "./",
  publicDir: path.resolve(import.meta.dirname, "src/renderer/public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/renderer"),
    emptyOutDir: true,
    rolldownOptions: { output: { codeSplitting: rendererCodeSplitting } },
  },
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(import.meta.dirname, "./src") },
      { find: "@shared", replacement: path.resolve(import.meta.dirname, "./src/shared") },
    ],
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.COWORK_DEV_SERVER_PORT || 5173),
    strictPort: true,
    fs: {
      // Worktrees can share node_modules. The PDF worker URL resolves to a real
      // package path that may sit outside this checkout's workspace.
      allow: [searchForWorkspaceRoot(import.meta.dirname), pdfPackageRoot],
    },
  },
});
