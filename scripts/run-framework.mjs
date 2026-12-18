import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readExecutionProfile } from "./execution-profile.mjs";
import { copyOcrAssets } from "./copy-ocr-assets.mjs";
import { checkStartupBundle } from "./check-startup-lookbehind.mjs";

const [command, ...args] = process.argv.slice(2);
if (!["dev", "build"].includes(command)) throw new Error("Expected dev or build.");
const managedLinux = readExecutionProfile() === "managed-linux";
// The iPad label reader is served from our own domain (public/ocr), never from a CDN.
copyOcrAssets();

if (command === "build") {
  // The build runs in a child process: vinext ends with process.exit, and the bundle check must run after it.
  const result = managedLinux
    ? spawnSync("bash", [fileURLToPath(new URL("./build-verified.sh", import.meta.url)), ...args], { stdio: "inherit" })
    : spawnSync(process.execPath, [fileURLToPath(new URL("../node_modules/vinext/dist/cli.js", import.meta.url)), "build", ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  // No lookbehind in the files that start with the page (iPad Safari before 16.4): scripts/check-startup-lookbehind.mjs.
  process.exit(checkStartupBundle() ? 0 : 1);
}

// Import in this process so the preview owner retains its PID and signals.
const cli = new URL(managedLinux
  ? "../node_modules/vite/bin/vite.js"
  : "../node_modules/vinext/dist/cli.js", import.meta.url);
process.argv = [process.execPath, fileURLToPath(cli), command,
  ...(!managedLinux && command === "dev" ? ["--port", "5173"] : []), ...args];
await import(cli.href);
