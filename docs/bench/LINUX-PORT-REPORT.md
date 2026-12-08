# Portage Linux Solar/Vision — rapport

Date : 2026-12-08 (mesures 12:04–12:20 CET)
Branche : `Anaïs-Recherche-solar-vision-bench-lsdp` (jamais `main`, jamais `zabrender`)
Objectif : `banc-de-test-isol-solar-vision-zabrender` (goal_438ca91e8c97)
Autorisation : Mathias, 2026-12-08 — « tu peux faire en sorte de le faire fonctionner
sur Linux », « tu peux le déconstruire », « Après tu peux lancer. » Windows reste la
référence ; Linux est la version à construire. Pulsar hors périmètre du banc.

## Verdict

**Le rendu Solar/Vision fonctionne réellement sur Linux.** Le vrai moteur Vision
(`lumencast-vision-soft`, Rust + wgpu) rend la vraie scène `native-burst` sur cette VM,
et le vrai hôte Solar (`SolarReceptionServer` + `lsdpd` Linux) applique les mutations
LSDP. Ce qui n'est **pas** prouvé sur Linux : la cadence de présentation (60 fps) et
les 144/300 états par seconde — le rasteriseur logiciel lavapipe est trop lent pour
ça, et la présentation CEF n'existe pas sur Linux. Ces deux points restent à rejouer
sur Windows.

| Brique | Statut Linux | Preuve |
|---|---|---|
| Vision `vision-soft`, rendu wgpu/Vulkan logiciel (lavapipe) | ✅ fonctionne | 60/60 frames distinctes 1280×720, 120/120 à 640×360, frame `0060/0512` vérifiée visuellement |
| Application des patches d'état (mutations) | ✅ rapide | patch p50 0,33 ms, p95 0,58–1,16 ms (indépendant de la résolution) |
| Solar hôte LSDP (`SolarReceptionServer` + `lsdpd` Linux) | ✅ fonctionne | `test-native-lsdp.mjs` : PASS, vraie scène, 5 mutations, idempotence, rejets |
| Débit LSDP hôte (séquentiel, aller-retour complet) | ✅ mesuré | 300/300 mutations appliquées, **41,7 mutations/s**, compteur final `0300/0512`, hash serveur = hash local |
| Build Solar (`npm run build`) | ✅ | rc=0, `dist/` complet, layout runtime vérifié (5 assets Vision) |
| Build `lsdpd` / `lsdpctl` Linux | ✅ | `lsdpd` 5,2 Mo, `lsdpctl` 2,7 Mo, `lsdp-native 0.0.0-draft.2` |
| Cadence de présentation 60 fps | ❌ non prouvée | pas d'horloge de présentation dans `render_sequence` ; lavapipe trop lent |
| C1 ≥ 300 mutations/s, C2 ≥ 120 états distincts/s | ❌ non atteints sur lavapipe | 2,6 états/s à 1280×720 ; 6,2 états/s à 640×360 (rendu, pas patch, qui borne) |
| Pulsar / CEF Windows / caméra physique | ⛔ hors périmètre | voir § Substitutions |

## Reprise 2026-12-08 13:26 CET — suite du volet après interruption infrastructure

Le précédent agent de ce volet a été interrompu par une erreur
d'infrastructure (« restart drain »), pas par un échec du travail.
Vérification à la reprise : **tout son travail était présent** — rapport,
runs 60/120, frames, logs, sources extraites, binaires construits
(`render_sequence`, `lsdpd`), toolchain Rust 1.93. Rien n'a été recommencé
de zéro ; la reprise a consisté à vérifier, brancher le banc et pousser.

### Smoke re-runs (reproductibilité après redémarrage VM)

- Vision, 5 pas 640×360 (`run-smoke/`, binaire existant, lavapipe) :
  **5/5 PNG distincts**, dernière frame `0005/0512` vérifiée visuellement,
  patch p50 0,49 ms, rendu p50 21,0 ms (p95 638 ms : warmup 1er pas).
- LSDP, 20 mutations (`logs/smoke-lsdp.log`) : **PASS, 20/20, 95
  mutations/s**, compteur final `0020/0512`, hash serveur = hash local.
  Ce sont des fumées, pas des benchmarks (petits N).

### Bug trouvé par le branchement du banc : `frames_dir` résolu contre le cwd

Le premier run branché (`results/20261208T122927Z-linux-real.json`,
conservé comme preuve) donnait `distinctPngs: null` : les 60 PNG
partaient dans le cwd au lieu du dossier du run. Cause : dans
`render_sequence.rs`, `resolve()` ne retient le dossier de la config
que si le candidat **existe déjà** ; `frames_dir` n'existe pas encore
au moment de la résolution, donc il retombait sur le cwd.
**Correctif** (branche, `render_sequence.rs` + patch régénéré) :
`frames_dir` est désormais toujours relatif au dossier de la config.
`measure-linux.mjs` a été aligné sur la même règle (résolution contre
le dossier de la config, pas le cwd). Rebuild incrémental : 6 min 27 s,
binaire 15 165 616 o (`logs/vision-rebuild.log`).

### Banc branché : `bench.mjs --engine real-linux`

Le banc ne mesurait que du simulé ; il est désormais branché sur le vrai
moteur Linux : `bench.mjs --engine real-linux` (options
`--vision-bin`, `--lsdp-bin`, `--solar-dir`, ou variables
`VISION_RENDER_SEQUENCE_BIN` / `LSDPD_BIN` / `SOLAR_DIR`) enchaîne
`measure-linux.mjs` (Vision, 60 pas 1280×720, config
`run-bench-60/seq-config-bench-60.json`) et
`solar-lsdp-throughput-linux.mjs` (LSDP, 300 mutations), et émet le même
schéma `solar-vision-bench.v1` avec `simulated: false`. C3 vaut `null`
(pas d'horloge de présentation sur Linux).

Run branché #2, après correctif (`results/20261208T123704Z-linux-real.json`,
`run-bench-60/`) :

- Vision : **60/60 PNG distincts**, `0060/0512` vérifiée visuellement,
  init 537,5 ms, wall 5 437,6 ms, **11,0 pas/s**, patch p50 0,312 ms,
  rendu p50 84,5 ms.
- LSDP : **300/300, 239,1 mutations/s**, compteur `0300/0512`,
  hash serveur = hash local `tree-sha256:42eb80e54e…`.
- Critères : C1 faux, C2 faux, C3 n/a, **C4 vrai, C5 vrai**,
  verdict **FAIL** (honnête : lavapipe borne, pas le patch LSDP).

### Variance des mesures sous lavapipe — à lire avant de citer un chiffre

Les chiffres lavapipe **varient fortement avec la charge CPU de la VM**
au moment du run (agents et builds parallèles) :

| Mesure | Run 60 (12:04) | Branché #1 (12:29) | Branché #2 (12:37) | Smoke LSDP (12:28) |
|---|---|---|---|---|
| Vision pas/s (1280×720) | 2,6 | 2,8 | **11,0** | — |
| Rendu p50 (ms) | 201,6 | 278,2 | 84,5 | — |
| LSDP mutations/s (300) | 41,7 | 63,8 | **239,1** | 95 (N=20) |
| Patch p50 (ms) | 0,33 | 0,34 | 0,31 | — |

Le coût patch (~0,31–0,33 ms) est stable d'un run à l'autre ; le rendu
et le round-trip LSDP ne le sont pas sur cette VM partagée. Ne citer
qu'une fourchette, jamais un seul chiffre, et toujours avec la charge
du moment. La conclusion ne change pas : C1/C2 restent hors de portée
de lavapipe, C4/C5 tiennent, la présentation 60 fps reste à prouver
sur Windows.

### Poussé sur la branche `Anaïs-Recherche-solar-vision-bench-lsdp`

21 commits, un fichier par commit, chacun vérifié par re-lecture
(SHA-256 local = distant). Jamais `main`, jamais `zabrender`.

**Lumencast/lumencast-vision** (branche créée depuis `main` @
`26cad453eb22b5550b8943bd668271959366cd0c`, le `put` seul ne crée pas
la branche — 404, branche créée via l'API `git/refs`) :

| Fichier | Commit |
|---|---|
| `crates/vision-soft/examples/render_sequence.rs` | `95c330d081129a940be850bed4e1bed258695cdd` |

**ZabLaboratory/Solar** :

| Fichier | Commit |
|---|---|
| `scripts/solar-lsdp-throughput-linux.mjs` | `43e4cf4ef3158bc7fb9e9a9c85ba5b506a3839d8` |
| `scripts/bench-solar-vision/bench.mjs` | `599560f7411a608e33e8eb5fb76039befe9e4740` |
| `scripts/bench-solar-vision/linux-port/measure-linux.mjs` | `0f28883fccc0af458e2500f1025ebe8674376189` |
| `scripts/bench-solar-vision/linux-port/render_sequence-linux.patch` | `47cb4b33e4642cad73d37daa455206ffbff86578` |
| `scripts/bench-solar-vision/linux-port/solar-lsdp-throughput-300.json` | `fcd6b3ad3189b4ce23b84e72376faa6b5c57edfb` |
| `scripts/bench-solar-vision/linux-port/seq-config-60.json` | `5479e7a1a8cc69d1e80b6e90be325c5d7c8462ce` |
| `scripts/bench-solar-vision/linux-port/seq-config-120-small.json` | `120ff6a520fdeafc6acb6ae6a0ed4bcd603b5cb5` |
| `scripts/bench-solar-vision/linux-port/run-60/LINUX-MEASURE.json` | `50ecae896680571918bb9a0f35eddbb2f3414315` |
| `scripts/bench-solar-vision/linux-port/run-120-small/LINUX-MEASURE.json` | `69c6bffe30345c474f6a7b3db632789ffcf8c6f8` |
| `scripts/bench-solar-vision/linux-port/results/20261208T122927Z-linux-real.json` | `c79bda83a07e72598fa9d2ff104697ec0b43e414` |
| `scripts/bench-solar-vision/linux-port/results/20261208T123704Z-linux-real.json` | `01f228a5956b5f5de6e713acd610b0791901e599` |
| `scripts/bench-solar-vision/linux-port/results/run-bench-60-LINUX-MEASURE.json` | `0e480d549637db2620d82d9d2695b27cbbbf3557` |
| `scripts/bench-solar-vision/linux-port/results/run-smoke-LINUX-MEASURE.json` | `02c096cf009606947d877230e0b785e6c2b4794b` |
| `scripts/bench-solar-vision/linux-port/frames/run60-0001.png` | `1f1f47858fdc328f3b710eecdc09d0fca04e8bdd` |
| `scripts/bench-solar-vision/linux-port/frames/run60-0030.png` | `df15cab51678de07f41c27054be4b02b60850d6d` |
| `scripts/bench-solar-vision/linux-port/frames/run60-0060.png` | `75a5e0b7753467f914512f67fb5d81312da95a35` |
| `scripts/bench-solar-vision/linux-port/frames/run120small-0001.png` | `e1197686dbc95e0682014872aaa8ac06eb81714a` |
| `scripts/bench-solar-vision/linux-port/frames/run120small-0060.png` | `2bd025c87dc92e55fd498cd794fee51ed4d16fb8` |
| `scripts/bench-solar-vision/linux-port/frames/run120small-0120.png` | `7c01aaa7bda5f0b9d16debb9b786137abdae3e43` |
| `scripts/bench-solar-vision/linux-port/frames/runbench60-0060.png` | `ec746302bd6697dcee0cbf4e82deeaacb1ab7c2e` |
| `scripts/bench-solar-vision/linux-port/LINUX-PORT-REPORT.md` (ce fichier) | `e3852f77ede009b1c13c4e08f4da0c257aac5535` |
| `docs/bench/LINUX-PORT-REPORT.md` (même contenu) | `447cb6755c52d38ceb6dabf8c49f40029fef54fb` |

## Mesures

### Vision — rendu logiciel, scène `native-burst`, police Figtree

Moteur : `render_sequence` (exemple `vision-soft`), patch Linux appliqué
(`fonts` + `frames_dir`, voir § Correctifs). Adaptateur : `llvmpipe (LLVM 17.0.6,
256 bits)`, backend Vulkan. Hôte : VM Linux Ubuntu 24.04.5, 4 CPU, 7,8 Go RAM, pas
de GPU. Les PNG sont écrits **après** la mesure de timing, donc l'encodage PNG ne
pollue pas `renderAndPatchMs`. Les hashes SHA-256 des PNG comptent les états
distincts.

Run 1 — 60 pas, 1280×720 (`run-60/`) :

- `initializationMs` 4 102,7 ; `wallMs` 22 885,3 ; **2,6 pas/s**
- `patchMs` p50 0,3263 ms, p95 0,5849 ms, max 1,193 ms
- `renderAndPatchMs` p50 201,56 ms, p95 497,55 ms (1er pas 4 589 ms : compilation
  des shaders, warmup)
- **60/60 PNG distincts**, ids `0001` → `0060`, dernière frame `0060/0512`
  vérifiée visuellement (texte Figtree blanc sur fond `#101820`)
- C1/C2 : non ; C4 (0 perte, 0 resync) : oui

Run 2 — 120 pas, 640×360 (`run-120-small/`) :

- `initializationMs` 2 882,4 ; `wallMs` 19 286,7 ; **6,2 pas/s**
- `patchMs` p50 0,3244 ms, p95 1,1641 ms
- `renderAndPatchMs` p50 106,28 ms, p95 212,50 ms
- **120/120 PNG distincts**

Lecture : le coût patch est constant (~0,33 ms → ~3 000 mutations/s possibles sur
le seul chemin d'application) et indépendant de la résolution. Le rendu est
borné par la rastérisation logicielle : ~2× plus rapide à 640×360 (1/4 des pixels)
qu'à 1280×720. Le goulot est le rasteriseur, pas LSDP ni le patch d'état.

### Solar hôte — `lsdpd` Linux + `SolarReceptionServer`

- `node scripts/test-native-lsdp.mjs --lsdp-bin <lsdpd-linux> --scene
  fixtures/native-burst/native-burst.lsmlz` → `{"result":"PASS",
  "realScene":true, "mutations":5, "fragmentedPayload":true,
  "rejectedBatchAtomicity":true, "staleBaseRejected":true,
  "duplicateIdempotency":true, "unchangedSource":true, "restartResetsState":true,
  "persistence":"memory-only"}` (voir `logs/test-native-lsdp.log`).
- Débit (`scripts/solar-lsdp-throughput-linux.mjs`, nouveau script de banc,
  300 mutations séquentielles du compteur `__lit.text.text_msxz43eh_1`,
  chaque mutation attendue : accusé + notification `applied_change` +
  recalcul local du hash) : **300/300 appliquées en 7 194,8 ms = 41,7
  mutations/s**, compteur final `0300/0512`, `stateHash` serveur =
  hash local `tree-sha256:42eb80e54e…`. C'est une mesure de latence aller-retour
  séquentielle (~24 ms/mutation), pas un débit pipeliné. Voir
  `solar-lsdp-throughput-300.json`.
- Détail d'implémentation trouvé : `lsdpd` rejette `INVALID_APPLICATION` les
  ids de transaction de 8 octets ; 16 octets (comme `test-native-lsdp.mjs`)
  passent. Consigné ici, pas corrigé dans `lsdpd` (hors périmètre du portage).

### Builds

- Rust : `cargo/rustc 1.93.0` via rustup (toolchain 1.95.0 aussi présente ;
  `rust-toolchain.toml` de Vision demande 1.95.0, le build 1.93.0 a réussi).
- Vision : `cargo build --release -p lumencast-vision-soft --example
  render_sequence` — ~30 min premier build, 7 min 03 s incrémental ;
  binaire 15 Mo.
- `lsdpd` : `cargo build --release --locked` — 14 min 29 s ; `lsdpd` 5,2 Mo,
  `lsdpctl` 2,7 Mo.
- Solar : `npm ci` 274 paquets, `npm run build` rc=0 (`dist/host`,
  `dist/server`, `dist/solar.js`, `dist/workers` ; layout vérifié : 5 assets
  Vision, une copie chacun sous `host/vision`).
- Vulkan logiciel : `mesa-vulkan-drivers 24.0.5-1ubuntu1` + `libllvm17t64
  17.0.6-9ubuntu1`, installés par `.deb` manuels (les listes `apt` sont vides,
  miroir `azure.archive.ubuntu.com` 403 sur la racine). ICD lavapipe :
  `/usr/share/vulkan/icd.d/lvp_icd.x86_64.json` →
  `/usr/lib/x86_64-linux-gnu/libvulkan_lvp.so`.

## Substitutions explicites (Windows-only → Linux)

| Brique Windows | Remplacement Linux | Ce qui est prouvé / ce qui ne l'est pas |
|---|---|---|
| CEF Windows (présentation + capture de frame) | `vision-soft` offscreen wgpu, un PNG par pas | Rendu réel prouvé ; **cadence de présentation 60 fps non prouvée** (pas d'horloge de présentation dans `render_sequence`) |
| GPU | lavapipe (rastérisation CPU, LLVM 17) | Rendu correct, mais ~200 ms/frame à 1280×720 : les chiffres de cadence ne sont **pas** transposables à Windows/GPU |
| Pulsar (OBS headless, stream + film) | Hors périmètre (décision Mathias) | Rien : Pulsar ne fait que streamer/filmer, le banc teste Solar/Vision séparément |
| Caméra physique | Aucune : la scène `native-burst` n'a pas de source caméra | Rien à remplacer ici ; une scène avec caméra reste à tester sur Windows |
| `lsdpd.exe` / `pulsar.exe` / Tesseract Windows | `lsdpd` Linux compilé depuis `lumencast-lsdp-native` main ; pas de Tesseract (vérification par hash SHA-256 des PNG, pas par OCR) | Chaîne LSDP complète prouvée ; la vérification OCR de la qualification du 2026-10-05 reste Windows-only |

## Déconstruction (ce qui est portable, ce qui ne l'est pas)

- **Portable** : Vision Rust (`vision-soft`, parsing LSML, `SoftEngine`,
  `render_sequence`), `lsdpd` Rust (serveur LSDP-TCP/2.0-draft2), Solar
  TypeScript (`SolarReceptionServer`, `BrowserLSDP`, `native-lsdp-tools.mjs`),
  le banc Node (`bench.mjs`, `measure-linux.mjs`).
- **Windows-only par nature** : Pulsar (OBS headless + libobs), CEF Windows
  (hôte de présentation), capture Windows, caméra physique, Tesseract
  (`C:\Program Files\Tesseract-OCR\`).
- **Correctifs de portage appliqués** (branche `Anaïs-Recherche-solar-vision-bench-lsdp`) :
  - `lumencast-vision` : `crates/vision-soft/examples/render_sequence.rs` —
    la config accepte `fonts` (chemins résolus contre le dossier de config ;
    Vision ne fait aucune découverte système de polices) et `frames_dir`
    (un PNG par pas, écrit après la mesure). Correctif d'un bug d'emprunt
    trouvé au build : `fs::read(source_path)` déplaçait le `PathBuf` réutilisé
    ensuite (`E0382`) → `fs::read(&source_path)`.
  - Reprise 2026-12-08 : `frames_dir` est désormais **toujours** relatif au
    dossier de la config (avant : retombée sur le cwd car le dossier
    n'existait pas encore au moment de la résolution — bug trouvé par le
    run branché du banc, PNG dans le cwd, `distinctPngs: null`).
    `measure-linux.mjs` aligné sur la même règle côté banc.
  - `Solar` : `scripts/solar-lsdp-throughput-linux.mjs` (nouveau, mesure de
    débit LSDP hôte) ; `scripts/bench-solar-vision/linux-port/` (ce rapport,
    JSON, frames d'échantillon) ; `docs/bench/LINUX-PORT-REPORT.md`.

## Ce qui reste à faire sur Windows

1. Rejouer la qualification `native-burst` 512 pas / 2 500 ms sous CEF +
   Pulsar pour la cadence de présentation (60 images/s, 144 états distincts/s
   prouvés le 2026-10-05, 300 en stretch) — non rejouable ici.
2. Rejouer la vidéo + JSON du 2026-10-05 (chemins locaux Windows non
   committés) ou accepter 144/s comme non re-vérifiable.
3. Scène avec source caméra réelle.
4. Mesure de débit LSDP pipeliné (mutations en vol, pas séquentielles) pour
   trancher M1 (≥ 300 mutations/s soutenues) — la mesure séquentielle
   (41,7/s) ne mesure que la latence aller-retour.

## Incidents rencontrés

- **Redémarrage / remplacement de la VM en cours de travail** (uptime retombé
  à 8 min) : tout `/usr` et `/tmp` effacés — `mesa-vulkan-drivers` et
  `libllvm17t64` réinstallés depuis les `.deb` conservés dans
  `~/workspace/linux-port-work/` ; le binaire `lsdpd` construit par un agent
  parallèle dans `/tmp` perdu, reconstruit depuis la source (14 min 29 s).
  Leçon : les artefacts durables vivent dans `~/workspace`, jamais dans
  `/tmp` ni `/usr` seuls.
- `E0382 borrow of moved value: source_path` au premier build de
  `render_sequence` (voir § Correctifs).
- `INVALID_APPLICATION` sur ids de transaction de 8 octets (voir § Solar hôte).
- Deux arborescences Solar extraites (`…-c33ee5f` et `…-c71eab9`) ; tout le
  travail a utilisé `c71eab9` (base `main` de la branche,
  `c71eab937ef2a7be848506ad43983fd1d3b229e6`).

## Reproduction exacte

```bash
# 1. Toolchain
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs -o /tmp/rustup-init
sh /tmp/rustup-init -y && export PATH="$HOME/.cargo/bin:$PATH"
# 2. Vulkan logiciel (les .deb sont dans ~/workspace/linux-port-work/)
dpkg -i libllvm17t64.deb mesa-vulkan-drivers.deb
# 3. Sources (tarballs GitHub main, déjà dans ~/workspace/linux-port-work/)
tar xzf lumencast-vision-main.tar.gz ; tar xzf solar-main.tar.gz
tar xzf lsdp-native-main.tar.gz
# 4. Vision : patch render_sequence (fonts + frames_dir), puis
cd Lumencast-lumencast-vision-*/
CARGO_BUILD_JOBS=2 cargo build --release -p lumencast-vision-soft --example render_sequence
# 5. lsdpd
cd ../Lumencast-lumencast-lsdp-native-*/ && cargo build --release --locked
# 6. Solar
cd ../ZabLaboratory-Solar-c71eab9 && npm ci --no-audit --no-fund && npm run build
# 7. Mesure Vision (60 pas, 1280x720, Figtree copiée depuis Solar public/fonts/)
cd ../linux-port
node measure-linux.mjs seq-config-60.json <vision>/target/release/examples/render_sequence run-60
# 8. Test hôte Solar + débit LSDP
cd ../ZabLaboratory-Solar-c71eab9
node scripts/test-native-lsdp.mjs --lsdp-bin <lsdp-native>/target/release/lsdpd \
  --scene fixtures/native-burst/native-burst.lsmlz
node scripts/solar-lsdp-throughput-linux.mjs <lsdpd> fixtures/native-burst/native-burst.lsmlz 300
```

## Fichiers livrés

- `LINUX-PORT-REPORT.md` (ce fichier)
- `run-60/LINUX-MEASURE.json`, `run-60/render-output.json` (60 pas, 1280×720)
- `run-120-small/LINUX-MEASURE.json`, `run-120-small/render-output.json`
  (120 pas, 640×360)
- `frames/` : échantillons PNG (`0001`, `0030`, `0060` du run 60 ;
  `0001`, `0060`, `0120` du run 120) — les séries complètes (60 + 120 PNG)
  sont dans `~/workspace/linux-port-work/linux-port/frames-60/` et
  `frames-120-small/` (depuis la reprise, aussi sous `frames/frames-60/`
  et `frames/frames-120-small/` dans ce dossier)
- `measure-linux.mjs`, `seq-config-60.json`, `seq-config-120-small.json`,
  `render_sequence-linux.patch`, `solar-lsdp-throughput-linux.mjs`
- `solar-lsdp-throughput-300.json`, `logs/test-native-lsdp.log`,
  `logs/solar-build.log`, `logs/vision-build.log`, `logs/lsdpd-build.log`

### Reprise 2026-12-08 (ajouts)

- `bench.mjs` — mode `--engine real-linux` (banc branché sur le vrai
  moteur Linux ; voir § Reprise). Poussé aussi dans Solar sous
  `scripts/bench-solar-vision/bench.mjs` (mise à jour du fichier déjà
  présent sur la branche).
- `run-smoke/` : config 5 pas 640×360, `LINUX-MEASURE.json`,
  `render-output.json`, `frames-smoke/` (5 PNG), `last.png` (`0005/0512`)
- `run-bench-60/` : config du run branché, `LINUX-MEASURE.json`,
  `render-output.json`, `frames/` (60 PNG), `last.png` (`0060/0512`)
- `results/20261208T122927Z-linux-real.json` — run branché #1 (preuve du
  bug `frames_dir`, `distinctPngs: null`)
- `results/20261208T123704Z-linux-real.json` — run branché #2 (corrigé)
- `frames/` : échantillons (`run60-*`, `run120small-*`,
  `runbench60-0060.png`) + séries complètes `frames-60/` (60 PNG) et
  `frames-120-small/` (120 PNG)
- `logs/smoke-vision.log`, `logs/smoke-lsdp.log`,
  `logs/bench-linux-real.log`, `logs/vision-rebuild.log`
  (`logs/vision-build.log` : build d'origine, inchangé)
