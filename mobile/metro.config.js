// shared/ is TypeScript source outside this package, read as is (no build step, no registry).
// Metro only sees folders it is told to watch, and refuses one that doesn't exist yet.
const fs = require("node:fs");
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const shared = path.resolve(__dirname, "../shared");
if (fs.existsSync(shared)) config.watchFolders = [...(config.watchFolders ?? []), shared];

module.exports = config;
