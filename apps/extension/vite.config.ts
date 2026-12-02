import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function loadRootEnv(): Record<string, string> {
  const candidates = [
    path.resolve(__dirname, ".env"),
    path.resolve(__dirname, "../../.env"),
  ];
  const result: Record<string, string> = {};
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      if (!(k in result)) result[k] = trimmed.slice(eq + 1).trim();
    }
  }
  return result;
}

const rootEnv = loadRootEnv();
const SUPABASE_URL = rootEnv.SUPABASE_URL || "https://rcfcbmalgwxvxnqryikh.supabase.co";
const SUPABASE_ANON_KEY =
  rootEnv.SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJjZmNibWFsZ3d4dnhucXJ5aWtoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNzQzMDgsImV4cCI6MjExMTc1MDMwOH0.Oag1HGX3jBJGlG20VpVgXHAUrGPbQ_abcBWbn6hmOqQ";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __IVAC_SUPABASE_URL__: JSON.stringify(SUPABASE_URL),
    __IVAC_SUPABASE_ANON_KEY__: JSON.stringify(SUPABASE_ANON_KEY),
    __IVAC_OPERATOR_EMAIL__: JSON.stringify(rootEnv.EXTENSION_OPERATOR_EMAIL || ""),
    __IVAC_OPERATOR_PASSWORD__: JSON.stringify(rootEnv.EXTENSION_OPERATOR_PASSWORD || ""),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        dashboard: path.resolve(__dirname, "dashboard.html"),
        background: path.resolve(__dirname, "src/background.ts"),
        content: path.resolve(__dirname, "src/content.ts"),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === "background" || chunkInfo.name === "content") {
            return "[name].js";
          }
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
});
