// shared/ and contract/ are TypeScript source outside this package, read as they are (no build
// step, no registry). Metro only sees folders it is told to watch. contract/ is for development:
// only src/dev/ imports it, and scripts/check-production.mjs fails when a release holds any of it.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, "../shared"), path.resolve(__dirname, "../contract")];

module.exports = config;
