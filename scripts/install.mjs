#!/usr/bin/env node
// Copies the plugin into Fern's local plugin directory for development/testing.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8"));
const pluginId = manifest.id;
if (!pluginId) throw new Error("manifest.json has no id");

const FILES = [
  "manifest.json",
  "index.js",
  "sync_core.js",
  "sync_engine.js",
  "github_api.js",
  "base64.js",
  "i18n.js",
  "icons/github-sync.svg",
  "LICENSE",
  "README.md",
];

function resolveFernDataDir() {
  if (process.env.FERN_DATA_DIR && process.env.FERN_DATA_DIR.trim()) {
    return path.resolve(process.env.FERN_DATA_DIR.trim());
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "fern-tasks");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "fern-tasks");
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(xdg, "fern-tasks");
}

const targetBase = path.join(resolveFernDataDir(), "plugins");
const targetDir = path.join(targetBase, pluginId);
if (!path.resolve(targetDir).startsWith(path.resolve(targetBase) + path.sep)) {
  throw new Error("Refusing to install outside the Fern plugins directory");
}
fs.rmSync(targetDir, { recursive: true, force: true });
for (const rel of FILES) {
  const src = path.join(pluginDir, ...rel.split("/"));
  if (!fs.existsSync(src)) {
    if (rel === "README.md") continue;
    throw new Error(`Missing file: ${rel}`);
  }
  const dst = path.join(targetDir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

console.log(`Installed ${pluginId} v${manifest.version} -> ${targetDir}`);
console.log("Restart Fern or reload plugins in Settings -> Plugins, approve permissions, then configure the repository and PAT.");
