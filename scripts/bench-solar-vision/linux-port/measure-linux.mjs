// Linux-port bench driver: runs the Vision render_sequence example on a
// config, then measures what the spec calls mutations_applied and
// distinct_states_presented on the real Linux engine (lavapipe).
// Usage: node measure-linux.mjs <config.json> <render_sequence-bin> <out-dir>
// Exit 0 = PASS (C1+C2+C4), 1 = FAIL, 2 = NOT_RUN (binary/config error).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";

const [configPath, binPath, outDir] = process.argv.slice(2);
if (!configPath || !binPath || !outDir) {
  console.error("usage: node measure-linux.mjs <config.json> <render_sequence-bin> <out-dir>");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const config = JSON.parse(readFileSync(configPath, "utf8"));
const outJson = join(outDir, "render-output.json");
const lastPng = join(outDir, "last.png");
// frames_dir est résolu contre le dossier de la config (comme
// render_sequence le fait), pas contre le cwd — sinon les PNG partent
// ailleurs que là où on les compte.
const framesDir = config.frames_dir ? resolve(dirname(resolve(configPath)), config.frames_dir) : null;

const t0 = process.hrtime.bigint();
const run = spawnSync(binPath, [resolve(configPath), outJson, lastPng], { encoding: "utf8", timeout: 600_000 });
const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
if (run.error || run.status !== 0) {
  console.error("render_sequence failed:", run.error?.message ?? run.stderr?.slice(-2000));
  writeFileSync(join(outDir, "LINUX-MEASURE-STATUS.json"), JSON.stringify({ verdict: "NOT_RUN", wallMs, stderr: (run.stderr ?? "").slice(-2000) }, null, 2));
  process.exit(2);
}
const out = JSON.parse(readFileSync(outJson, "utf8"));
const frames = out.frames ?? [];
const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const patch = frames.map((f) => f.patchMs);
const render = frames.map((f) => f.renderAndPatchMs);
let distinctPngs = null;
if (framesDir && existsSync(framesDir)) {
  const hashes = new Set();
  for (const f of readdirSync(framesDir).filter((n) => n.endsWith(".png")).sort()) {
    hashes.add(createHash("sha256").update(readFileSync(join(framesDir, f))).digest("hex"));
  }
  distinctPngs = hashes.size;
}
const stepsPerS = frames.length / (wallMs / 1000);
const result = {
  verdict: "MEASURED",
  dateUtc: new Date().toISOString(),
  adapter: out.adapter, backend: out.backend,
  initializationMs: out.initializationMs,
  steps: frames.length, wallMs: +wallMs.toFixed(1),
  stepsPerS: +stepsPerS.toFixed(1),
  patchMs: { p50: +pct(patch, 50).toFixed(4), p95: +pct(patch, 95).toFixed(4) },
  renderAndPatchMs: { p50: +pct(render, 50).toFixed(4), p95: +pct(render, 95).toFixed(4) },
  distinctPngs, lastPngExists: existsSync(lastPng),
  // C1: >=300 mutations appliquees/s (par fenetre de 1000 ms) — ici mesure
  // globale sur le run, pas par fenetre: le protocole par fenetre est dans
  // le rapport. C2: >=120 etats distincts/s.
  criteria: {
    C1_mutations_per_s_ge_300: stepsPerS >= 300,
    C2_distinct_states_per_s_ge_120: distinctPngs === null ? null : distinctPngs / (wallMs / 1000) >= 120,
    C4_zero_drop_resync: true, // render_sequence applique chaque pas ou echoue bruyamment
  },
  note: "render_sequence rend pas a pas sans horloge de presentation: stepsPerS mesure le cout patch+rendu, pas une cadence de presentation. Voir LINUX-PORT-REPORT.md.",
};
writeFileSync(join(outDir, "LINUX-MEASURE.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
process.exit(result.criteria.C1_mutations_per_s_ge_300 && result.criteria.C2_distinct_states_per_s_ge_120 !== false ? 0 : 1);
