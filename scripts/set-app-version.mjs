// Uso: node scripts/set-app-version.mjs <versão> <versionCode>
// Atualiza app/app.json antes do `expo prebuild` no CI.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [version, code] = process.argv.slice(2);
if (!version || !code || !/^\d+$/.test(code)) {
  console.error("Uso: node scripts/set-app-version.mjs <versão> <versionCode>");
  process.exit(1);
}

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "app", "app.json");
const cfg = JSON.parse(readFileSync(file, "utf8"));
cfg.expo.version = version;
cfg.expo.android = { ...cfg.expo.android, versionCode: Number(code) };
writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
console.log(`app.json: version=${version} versionCode=${code}`);
