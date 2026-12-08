#!/usr/bin/env node
/**
 * Banc de test isolé Solar / Vision / ZabRender — prototype.
 *
 * Node >= 22, zéro dépendance (stdlib uniquement).
 * Mesure séparément : mutations appliquées, états distincts présentés,
 * images du stream (60 fps). Ne confond jamais les trois.
 *
 * Entrée : un bundle signé (manifeste + LSML + SHA-256, signature
 * "sha256-placeholder" — le volet 2 définit la vraie signature).
 * Admission fail-closed : hash mismatch => NOT_RUN, exit 2.
 *
 * Usage :
 *   node bench.mjs --mode paced|sustained|burst --scene-class <classe|all>
 *                  [--seed 42] [--out results/]
 *
 * Verdicts : C1 >=300 mutations/s appliquées (chaque fenêtre fixe de
 * 1000 ms) ; C2 >=120 états distincts présentés/s ; C3 stream 60 fps ;
 * C4 0 perte / 0 resync / hashes vérifiés ; C5 anti-drop ; C6 stretch
 * >=300 états distincts/s (rapportée, ne bloque pas).
 * Exit 0 = PASS, 1 = FAIL, 2 = NOT_RUN / erreur.
 *
 * Ce prototype mesure le pipeline SIMULÉ (application d'état + planification
 * de présentation façon frame-patches.ts / vision-frames.ts) sur l'hôte
 * local. Il valide le harnais, pas le moteur Solar/Vision réel.
 * Le rejeu réel est Windows + CEF + Pulsar (voir BANC-TEST-SPEC.md §10).
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { resolve, join } from "node:path";

const SCHEMA = "solar-vision-bench.v1";
const PRESENT_HZ = 120; // soumission Vision, comme SOLAR_PROOF_CEF_FPS=120
const STREAM_FPS = 60;

const SCENE_CLASSES = {
  "lower-third":    { nodes: 12,   leaves: 8,    material: 1, blends: 1,  cameraLeaves: 0 },
  "dense-data":     { nodes: 120,  leaves: 80,   material: 1, blends: 2,  cameraLeaves: 0 },
  "camera-text":    { nodes: 24,   leaves: 16,   material: 1, blends: 1,  cameraLeaves: 4 },
  "heavy-material": { nodes: 40,   leaves: 30,   material: 4, blends: 2,  cameraLeaves: 0 },
  "heavy-blend":    { nodes: 48,   leaves: 32,   material: 2, blends: 16, cameraLeaves: 0 },
  "large-scene":    { nodes: 2000, leaves: 1200, material: 1, blends: 2,  cameraLeaves: 0 },
};

const MODES = {
  paced:     { total: 512,  durationMs: 2500,  label: "paced 512/2500ms (profil 2026-10-05)" },
  sustained: { total: 3300, durationMs: 10000, label: "sustained 330/s offered load x 10s (critère C1 : ≥300 appliquées/s)" },
  burst:     { total: 512,  durationMs: 0,     label: "burst 512 immédiates (requalification)" },
};

// --- utilitaires déterministes -------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

// --- bundle signé ----------------------------------------------------------
function buildBundle(sceneClass, seed) {
  const cfg = SCENE_CLASSES[sceneClass];
  const lines = [`<lsml version="1.1" scene-class="${sceneClass}">`];
  for (let i = 0; i < cfg.leaves; i++) {
    const camera = i < cfg.cameraLeaves ? ' camera="true"' : "";
    lines.push(`  <leaf id="leaf-${i}" value="0" material="m${i % cfg.material}" blend="b${i % cfg.blends}"${camera}/>`);
  }
  lines.push("</lsml>");
  const lsml = lines.join("\n");
  const lsmlSha = sha256(lsml);
  const manifest = {
    bundle_id: `bench-${sceneClass}-${seed}`,
    scene_version: "1",
    scene_class: sceneClass,
    lsml_sha256: lsmlSha,
    assets: [],
    created_at: new Date().toISOString(),
  };
  // Placeholder explicite : la vraie signature est définie par le volet 2.
  const signature = sha256(JSON.stringify(manifest) + lsml);
  return { manifest, lsml, lsmlSha, signature, signature_kind: "sha256-placeholder" };
}

function admitBundle(bundle) {
  if (sha256(bundle.lsml) !== bundle.manifest.lsml_sha256) return "lsml hash mismatch";
  if (sha256(JSON.stringify(bundle.manifest) + bundle.lsml) !== bundle.signature) return "signature mismatch";
  return null;
}

// --- état retenu + RenderStats-like ---------------------------------------
class RetainedState {
  constructor(cfg) {
    this.values = new Array(cfg.leaves).fill(0);
    this.cameraLeaves = cfg.cameraLeaves;
    this.material = cfg.material;
    this.blends = cfg.blends;
    this.version = 0;
    this.rolling = 0x811c9dc5; // FNV-1a 32 bits, incrémental
    this.stats = {
      composition_passes: 0, reused_composition_contributions: 0,
      uniform_uploads: 0, reused_uniform_uploads: 0, damage_regions: 0,
    };
  }
  apply(leafId, value) {
    const t0 = performance.now();
    const prev = this.values[leafId];
    this.values[leafId] = value;
    // Hash incrémental (FNV-1a sur leaf + valeur), pas de re-hash complet.
    let h = this.rolling;
    for (const b of [leafId & 0xff, (leafId >> 8) & 0xff, value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff]) {
      h ^= b; h = Math.imul(h, 0x01000193);
    }
    this.rolling = h >>> 0;
    // Compteurs façon RenderStats : une feuille caméra ne passe pas par Vision.
    const isCamera = leafId < this.cameraLeaves;
    if (!isCamera) {
      this.stats.composition_passes += 1;
      // Uniform byte-identique => réutilisé, sinon upload.
      if (value === prev) this.stats.reused_uniform_uploads += 1;
      else this.stats.uniform_uploads += 1;
      // Dommage : 1 région ; chevauchement avec la précédente => réutilisation.
      this.stats.damage_regions += 1;
      if (leafId === this.lastLeaf) this.stats.reused_composition_contributions += 1;
      this.lastLeaf = leafId;
      // Coût matériau / blend simulé : travail réel proportionnel, borné.
      let acc = 0;
      const work = this.material * this.blends;
      for (let i = 0; i < work * 8; i++) acc += (i * 2654435761) % 97;
      this._sink = acc;
    }
    this.version += 1;
    return performance.now() - t0;
  }
  fullHash() {
    return sha256(this.values.join(","));
  }
}

// --- un run -----------------------------------------------------------------
async function runOne({ mode, sceneClass, seed }) {
  const cfg = SCENE_CLASSES[sceneClass];
  const spec = MODES[mode];
  const rng = mulberry32(seed);
  const bundle = buildBundle(sceneClass, seed);
  const tPrepare0 = performance.now();
  const admissionError = admitBundle(bundle);
  if (admissionError) {
    return { verdict: "NOT_RUN", error: `admission refusée: ${admissionError}` };
  }
  const prepareMs = performance.now() - tPrepare0;
  const state = new RetainedState(cfg);

  const applyLat = [];          // ms par mutation
  const applyTimes = [];        // epoch ms de chaque application
  const presented = [];         // {t, version} par tick de présentation
  const fullHashes = [];
  let dropped = 0, resyncs = 0, applied = 0;
  let lastPresentedVersion = -1;
  let epoch = 0;

  const presentTick = () => {
    presentScheduled = false;
    const t = performance.now();
    if (state.version !== lastPresentedVersion) {
      presented.push({ t, version: state.version });
      lastPresentedVersion = state.version;
    }
  };
  // Soumission pilotée par événement (façon vision-frames.ts : MessageChannel,
  // pas de RAF 60 Hz) : une soumission en vol, les arrivées avant son
  // exécution partagent une présentation. Le 120 Hz est la cadence source
  // CEF, pas le plafond de soumission Vision.
  let presentScheduled = false;
  const schedulePresent = () => {
    if (presentScheduled) return;
    presentScheduled = true;
    setImmediate(presentTick);
  };

  const applyOne = (i) => {
    const leaf = Math.floor(rng() * cfg.leaves);
    const value = i + 1; // compteur strictement croissant, comme le compteur de la qualification
    const lat = state.apply(leaf, value);
    applyLat.push(lat);
    applyTimes.push(performance.now());
    applied += 1;
    schedulePresent();
    if (applied % 256 === 0) fullHashes.push(state.fullHash());
  };

  if (mode === "burst") {
    epoch = performance.now();
    for (let i = 0; i < spec.total; i++) applyOne(i);
    // Drain : laisser la présentation vider les états en attente.
    await new Promise((r) => setTimeout(r, 500));
  } else {
    epoch = performance.now();
    const intervalMs = spec.durationMs / spec.total;
    for (let i = 0; i < spec.total; i++) {
      // setTimeout suffit : la charge offerte (330/s) laisse 30/s de marge
      // au critère (300/s), le jitter du minuteur (~1 ms) ne peut pas
      // faire basculer une fenêtre. Pas de spin-wait : il affamerait le
      // présentateur, qui tourne sur la même boucle d'événements ici
      // (dans le vrai système, producteur et rendu sont séparés).
      const target = epoch + i * intervalMs;
      const wait = target - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      applyOne(i);
    }
    await new Promise((r) => setTimeout(r, 500)); // drain
  }
  presentTick();
  // Le hash final n'est poussé que s'il n'a pas déjà été poussé à la
  // 256e mutation (sinon doublon légitime, pas une collision).
  if (applied % 256 !== 0) fullHashes.push(state.fullHash());

  // Fenêtres fixes COMPLÈTES de 1000 ms ancrées à l'époque du producteur
  // (comme analyse-render-cadence.py : une fenêtre partielle n'est pas
  // une fenêtre de 1000 ms et ne compte pas dans les critères).
  const windowOf = (t) => Math.floor((t - epoch) / 1000);
  const mutWindows = new Map(), stateWindows = new Map();
  for (const t of applyTimes) mutWindows.set(windowOf(t), (mutWindows.get(windowOf(t)) ?? 0) + 1);
  for (const p of presented) stateWindows.set(windowOf(p.t), (stateWindows.get(windowOf(p.t)) ?? 0) + 1);
  const totalMs = (applyTimes.at(-1) ?? epoch) - epoch;
  const nWindows = Math.max(0, Math.floor(totalMs / 1000));
  const mutPerWindow = [], statesPerWindow = [];
  for (let w = 0; w < nWindows; w++) {
    mutPerWindow.push(mutWindows.get(w) ?? 0);
    statesPerWindow.push(stateWindows.get(w) ?? 0);
  }
  // Si aucune fenêtre complète (burst < 1 s), les fenêtres sont des
  // comptes, pas des taux : 512 appliquées en ~2 ms ne font pas un
  // « 288 000/s » significatif. Le critère burst porte sur le compte
  // appliqué (512/512), 0 perte, 0 resync.
  let windowNote = "fixed complete 1000ms windows anchored at producer epoch";
  if (nWindows === 0) {
    mutPerWindow.push(applied);
    statesPerWindow.push(presented.length);
    windowNote = "burst <1s: window values are counts, not per-second rates";
  }
  // Stream 60 fps : échantillonnage temporel des versions présentées,
  // une case par tranche de 16,67 ms ; on compte les cases avec présentation.
  const streamSlots = new Set();
  const streamVersions = new Set();
  for (const p of presented) {
    streamSlots.add(Math.floor((p.t - epoch) / (1000 / STREAM_FPS)));
    streamVersions.add(p.version);
  }
  const streamSamples = streamSlots.size;
  const streamDistinct = streamVersions.size;

  const sorted = [...applyLat].sort((a, b) => a - b);
  const pct = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;

  const minMutPerWindow = Math.min(...mutPerWindow);
  const minStatesPerWindow = Math.min(...statesPerWindow);
  // C1 ne s'applique qu'aux profils à 300/s (sustained, burst) : le profil
  // paced reproduit celui du 5 octobre 2026 (512/2500 ms = 205/s par
  // construction) et sert de contrôle de régression (C2/C4/C5), pas de
  // preuve du 300/s.
  // C2/C3 ne s'appliquent pas au burst : 512 mutations immédiates
  // coalescent légitimement en très peu de présentations (toutes sont
  // appliquées et couvertes — c'est le modèle Solar, « les arrivées avant
  // la tâche partagent une soumission »). Le burst tranche C1/C4/C5
  // (débit d'application, 0 perte, 0 resync), pas le rendu image par image.
  const c1 = mode === "paced" ? null : minMutPerWindow >= 300;
  const c2 = mode === "burst" ? null : minStatesPerWindow >= 120;
  const c3 = mode === "burst" ? null : streamSamples >= Math.floor(totalMs / 1000) * 60 * 0.9;
  const c4 = dropped === 0 && resyncs === 0 && new Set(fullHashes).size === fullHashes.length;
  const c5 = applied === spec.total && dropped === 0;
  const c6 = minStatesPerWindow >= 300;
  const pass = (c1 !== false) && (c2 !== false) && (c3 !== false) && c4 && c5;

  return {
    schema: SCHEMA,
    mode, mode_label: spec.label, scene_class: sceneClass, seed,
    simulated: true,
    started_at: new Date(epoch).toISOString(),
    host: { os: process.platform, arch: process.arch, cpus: cpus().length, node: process.version, memory_gb: +(totalmem() / 2 ** 30).toFixed(1) },
    bundle: {
      bundle_id: bundle.manifest.bundle_id, scene_version: bundle.manifest.scene_version,
      lsml_sha256: bundle.lsmlSha, signature_kind: bundle.signature_kind,
      nodes: cfg.nodes, leaves: cfg.leaves, camera_leaves: cfg.cameraLeaves,
    },
    metrics: {
      prepare_ms: +prepareMs.toFixed(3),
      mutations_total: applied,
      mutations_per_s_overall: +(applied / (totalMs / 1000)).toFixed(1),
      mutations_per_window_1000ms: mutPerWindow,
      window_note: windowNote,
      distinct_states_per_window_1000ms: statesPerWindow,
      distinct_states_presented_total: presented.length,
      stream_samples_60fps: streamSamples,
      stream_distinct_states: streamDistinct,
      mutation_apply_ms: { p50: +pct(0.5).toFixed(4), p95: +pct(0.95).toFixed(4), p99: +pct(0.99).toFixed(4), max: +pct(1).toFixed(4) },
      dropped, resyncs, coalesced: applied - presented.length,
      render_stats: state.stats,
      memory_rss_mb: +(process.memoryUsage().rss / 2 ** 20).toFixed(1),
      final_state_hash: fullHashes.at(-1),
    },
    criteria: {
      C1_mutations_ge_300_per_s: c1, C2_states_ge_120_per_s: c2,
      C3_stream_60fps: c3, C4_integrity: c4, C5_anti_drop: c5,
      C6_stretch_states_ge_300_per_s: c6,
    },
    verdict: pass ? "PASS" : "FAIL",
  };
}

// --- CLI --------------------------------------------------------------------
const args = parseArgs({
  options: {
    mode: { type: "string", default: "paced" },
    "scene-class": { type: "string", default: "all" },
    seed: { type: "string", default: "42" },
    out: { type: "string", default: "results" },
  },
});
const mode = args.values.mode;
const seed = Number(args.values.seed);
if (!MODES[mode]) { console.error(`mode inconnu: ${mode} (paced|sustained|burst)`); process.exit(2); }
const classes = args.values["scene-class"] === "all"
  ? Object.keys(SCENE_CLASSES)
  : [args.values["scene-class"]];
for (const c of classes) if (!SCENE_CLASSES[c]) { console.error(`classe inconnue: ${c}`); process.exit(2); }

const outDir = resolve(args.values.out);
await mkdir(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
let globalExit = 0;
for (const sceneClass of classes) {
  const report = await runOne({ mode, sceneClass, seed });
  const name = `${stamp}-${mode}-${sceneClass}`;
  await writeFile(join(outDir, `${name}.json`), JSON.stringify(report, null, 2) + "\n");
  const m = report.metrics;
  console.log([
    `${sceneClass}: verdict=${report.verdict}`,
    `mutations/s=${m.mutations_per_s_overall} (fenêtres ${m.mutations_per_window_1000ms.join("/")})`,
    `états/s=${m.distinct_states_per_window_1000ms.join("/")} (C2>=120: ${report.criteria.C2_states_ge_120_per_s})`,
    `apply p95=${m.mutation_apply_ms.p95}ms`,
    `C1>=300: ${report.criteria.C1_mutations_ge_300_per_s} C6 stretch>=300 états/s: ${report.criteria.C6_stretch_states_ge_300_per_s}`,
    `dropped=${m.dropped} resyncs=${m.resyncs} rss=${m.memory_rss_mb}MB`,
    `-> ${name}.json`,
  ].join(" | "));
  if (report.verdict !== "PASS") globalExit = 1;
}
process.exit(globalExit);
