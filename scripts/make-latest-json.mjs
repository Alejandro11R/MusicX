// Genera latest.json (manifiesto del auto-actualizador de Tauri) junto al
// instalador NSIS firmado. Lo usa el workflow de Windows tras `tauri build`.
//
// Uso: node scripts/make-latest-json.mjs <dir-nsis> <owner/repo>
import fs from "node:fs";
import path from "node:path";

const [dir, repo] = process.argv.slice(2);
if (!dir || !repo) {
  console.error("uso: make-latest-json.mjs <dir-nsis> <owner/repo>");
  process.exit(2);
}

const conf = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
const version = conf.version;
const exe = fs.readdirSync(dir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
if (!exe) {
  console.error(`no se encontró el instalador de la versión ${version} en ${dir}`);
  process.exit(1);
}
const sigPath = path.join(dir, `${exe}.sig`);
if (!fs.existsSync(sigPath)) {
  console.error(`falta la firma ${sigPath}: ¿está configurado TAURI_SIGNING_PRIVATE_KEY?`);
  process.exit(1);
}

const manifest = {
  version,
  notes: `Cadence ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: fs.readFileSync(sigPath, "utf8").trim(),
      url: `https://github.com/${repo}/releases/download/v${version}/${exe}`,
    },
  },
};
fs.writeFileSync(path.join(dir, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`latest.json -> ${manifest.platforms["windows-x86_64"].url}`);
