import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const desktopDir = path.resolve(import.meta.dirname, "..");
const rootDir = path.resolve(desktopDir, "../..");
const bundleDir = path.join(desktopDir, "bundle");
const webOutDir = path.join(bundleDir, "web");
const apiOutFile = path.join(bundleDir, "api", "server.cjs");

console.log("Building @ivac/web...");
execSync("pnpm --filter @ivac/web build", { cwd: rootDir, stdio: "inherit" });

fs.rmSync(bundleDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(apiOutFile), { recursive: true });
fs.cpSync(path.join(rootDir, "apps/web/dist"), webOutDir, { recursive: true });

console.log("Bundling @ivac/api...");
await build({
  entryPoints: [path.join(rootDir, "apps/api/src/index.ts")],
  outfile: apiOutFile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["playwright", "playwright-core", "node:sqlite"],
  logLevel: "info",
});

console.log("Desktop bundle ready at", bundleDir);
