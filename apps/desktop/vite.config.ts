import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: [
    { find: /^react$/, replacement: fileURLToPath(new URL("./node_modules/react", import.meta.url)) },
    { find: /^react\/jsx-runtime$/, replacement: fileURLToPath(new URL("./node_modules/react/jsx-runtime", import.meta.url)) },
    { find: "lucide-react", replacement: fileURLToPath(new URL("./node_modules/lucide-react", import.meta.url)) },
  ] },
  server: { host: "127.0.0.1", port: 5173, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/target/**", "**/dist/**", "**/dist-test/**"] } },
  build: { target: "es2022", sourcemap: true, outDir: process.env.VITE_OUT_DIR || "dist" },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.{ts,tsx}"],
    css: true,
  },
});
