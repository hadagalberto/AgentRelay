// Uso: node scripts/set-version.mjs <versão> <versionCode>
// Aplica a versão no app (app.json + versionCode do Android) e no CLI
// (bridge/package.json). Usado pelo CI antes do build.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [version, code] = process.argv.slice(2);
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version) || !/^\d+$/.test(code ?? "")) {
  console.error("Uso: node scripts/set-version.mjs <x.y.z[-pre]> <versionCode>");
  process.exit(1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const save = (p, v) => writeFileSync(join(root, p), JSON.stringify(v, null, 2) + "\n");

const app = json("app/app.json");
app.expo.version = version;
app.expo.android = { ...app.expo.android, versionCode: Number(code) };
save("app/app.json", app);

for (const p of ["app/package.json", "bridge/package.json"]) {
  const pkg = json(p);
  pkg.version = version;
  save(p, pkg);
}

console.log(`versão ${version} (versionCode ${code}) aplicada no app e no CLI`);
