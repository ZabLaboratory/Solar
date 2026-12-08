# Test réel Solar / Vision — rapport

> **Verdict : `NOT_RUN` — aucun test réel exécuté ici.**
> Date : 2026-12-08. Hôte : VM Linux Ubuntu 24.04 (voir §1).
> Branche : `Anaïs-Recherche-solar-vision-bench-lsdp` (ZabLaboratory/Solar).
> Ce rapport ne prouve rien sur le rendu : il dit exactement ce qui a été
> tenté, ce qui bloque, et la procédure prête à lancer sur Windows.
> Aucun chiffre de ce rapport ne doit être cité comme une mesure.

## 0. Résumé

- Le banc simulé est livré et valide le harnais, pas le moteur
  (`BANC-TEST-SPEC.md`, baseline simulé 18/18 PASS, 330 mutations/s en
  soutenu — **simulé**).
- Le test réel défini par la spec §10 exige **Windows + CEF + Pulsar
  (`lsdpd.exe`, `pulsar.exe`) + caméra physique**. Aucun de ces éléments
  n'existe sur cette VM Linux : le test réel est impossible ici.
- Une voie alternative réelle sur Linux a été engagée : rendre avec le
  vrai moteur Vision (`vision-soft`, exemple `render_sequence`, wgpu)
  sur Vulkan logiciel (lavapipe) + Rust 1.93. Elle est **arrêtée à un
  contrôle de sécurité** : l'archive source Vision téléchargée a échoué
  au contrôle de risque d'exécution et ne doit pas être extraite,
  construite ni testée sans l'accord explicite de Mathias, en mots
  clairs. L'archive a été supprimée sans être ouverte.
- Preuve historique revérifiée en lecture seule : le document de
  qualification du 5 octobre 2026 (committé dans Solar) donne bien
  **137 puis 144 états distincts/s** par fenêtres fixes de 1000 ms, et
  60 images / 60 valeurs de compteur vérifiées par OCR. **Mais la vidéo
  et le JSON de preuve ne sont pas dans le repo** : ce sont des chemins
  locaux Windows (`D:\Documents\Zab\...`), non committés. Il n'y a donc
  **pas de preuve vidéo re-vérifiable** depuis le repo. Le 144/s est
  une affirmation documentée avec des comptages, pas une preuve
  rejouable ici.

## 1. Inventaire de l'hôte (mesuré le 2026-12-08)

| Élément | Constat |
|---|---|
| OS | Linux Ubuntu 24.04.5 LTS, x86_64, noyau 7.0.0-44-generic |
| CPU | AMD EPYC 9D25, 4 cœurs visibles |
| RAM | 7,8 Gio au total, ~500 Mio disponibles au moment du test (7,3 Gio utilisés) |
| Disque | 149 Gio libres sur /home |
| GPU | **Aucun** : pas de `/dev/dri`, pas de périphérique VGA/3D (`lspci` vide) |
| Vulkan | `libvulkan1` 1.3.275 présent, **aucun ICD** (`/usr/share/vulkan/icd.d` absent) ; `mesa-vulkan-drivers` (lavapipe) non installé — installation lancée, voir §3 |
| OpenGL | Mesa DRI présent (`libgl1-mesa-dri` 25.2.8), sans GPU |
| Node | v24.22.1 |
| Python | 3.12.3 |
| Rust / cargo | **Absents** — installation lancée, voir §3 |
| ffmpeg | présent (`/usr/bin/ffmpeg`) |
| Xvfb | présent (`Xvfb`, `xvfb-run`) — ne remplace pas CEF ni un GPU |
| Wine / Chromium / Chrome | **Absents** |
| Windows / CEF / Pulsar / caméra | **Absents** |
| Réseau | OK via proxy (rustup et api.github.com joignables) ; root sur la VM |

## 2. Ce que le test réel exige (spec §10 + harnais Solar)

Reproduction documentée (`docs/development/render-cadence.md`,
`docs/runbooks/qualification.md`, `scripts/proof/qualify-native-burst.mjs`) :

- Windows, Solar `v3.0.1` (ou le candidat exact), Vision épinglée
  (`check:bundle` vert), serveur LSDP natif Rust.
- `dist/native/win32-x64/lsdpd.exe` (exigence codée en dur dans
  `qualify-native-burst.mjs`, défaut `--lsdp-bin`).
- Pulsar CEF (`pulsar.exe`), variables
  `PULSAR_BROWSER_GPU=1`, `SOLAR_PROOF_CEF_FPS=120`,
  `SOLAR_PROOF_CAPTURE_FPS=60`.
- Tesseract Windows (`C:\Program Files\Tesseract-OCR\tesseract.exe`,
  codé en dur dans `qualify-native-burst.mjs`) pour `verify-counter-clip.py`.
- Caméra physique (passe caméra / peer), run Playwright Chrome privé.
- Scène de qualification : `fixtures/native-burst/native-burst.lsmlz`
  — un nœud texte `mutation-counter` lié à
  `__lit.text.text_msxz43eh_1`, valeur initiale `0000/0512`, police
  Figtree 144 px. C'est la scène des « modifications de texte ».

**Matrice exigences / hôte :**

| Exigence | Ici | Verdict |
|---|---|---|
| Windows | Ubuntu 24.04 | ❌ bloquant |
| `lsdpd.exe` / `pulsar.exe` | absents, binaires Windows | ❌ bloquant |
| CEF | absent | ❌ bloquant |
| Caméra physique | absente | ❌ bloquant (passe caméra) |
| Tesseract Windows | absent | ❌ bloquant (passe OCR) |
| Rust 1.93 (Vision) | absent, install lancée | ⚠️ contournable sur Linux, voir §3 |
| GPU / Vulkan | aucun GPU, aucun ICD | ⚠️ contournable par lavapipe, voir §3 |
| Node 24 / Python 3.12 | présents | ✅ |
| ffmpeg / Xvfb | présents | ✅ (utilitaires, pas une preuve de rendu) |

## 3. Voie alternative tentée sur Linux (arrêtée au contrôle de sécurité)

Idée : exécuter le **vrai moteur Vision** sans Solar/CEF/Pulsar, via
l'exemple `render_sequence` de `crates/vision-soft` (lu en lecture
seule) : il admet un paquet LSML, applique des patches d'état JSON
(`apply_state_patch_json`, clés pointées → valeurs), rend chaque étape
en wgpu offscreen et écrit un PNG + un JSON de timings. Avec la scène
`native-burst`, les patches changeraient le texte du compteur
(`{"__lit.text.text_msxz43eh_1": "0001/0512"}` …) — des mutations de
texte visibles et mesurées, rendues par le vrai moteur, pas par le
prototype simulé.

Étapes effectuées :

1. ✅ Lecture seule des docs et sources : spec §10, `render-cadence.md`,
   `qualification.md`, `qualify-native-burst.mjs`,
   `crates/vision-soft/{Cargo.toml,README.md,src/lib.rs,
   examples/render_sequence.rs,examples/profile_app.rs}`,
   `docs/soft-performance-session.md`, scène `native-burst.lsmlz`
   (dézippée en lecture : un seul fichier `scene.lsml`, 595 o).
2. ✅ Installation lancée (root, réseau OK) : `apt-get update` puis
   `mesa-vulkan-drivers` + `libvulkan-dev` (lavapipe, pour donner un
   adaptateur Vulkan logiciel à wgpu), et téléchargement de
   `rustup-init` (Rust 1.93, édition 2024 exigée par le workspace).
   **Statut final : commande interrompue (SIGTERM) après ~7 min, sans
   rien installer** — vérifié après coup : pas de
   `/usr/share/vulkan/icd.d`, pas de `/tmp/rustup-init`, paquets
   `mesa-vulkan-drivers` / `libvulkan-dev` absents, pas de cargo.
   L'installation est à relancer entièrement (voir §6).
3. ✅ Archive source Vision téléchargée via l'API GitHub authentifiée
   (`lumencast-vision`, branche main, 28 113 191 o, tarball).
4. 🛑 **Arrêt — contrôle de sécurité.** L'archive a échoué au contrôle
   de risque d'exécution : son contenu ne doit pas être extrait,
   construit, testé, importé ni exécuté sans l'accord explicite de
   Mathias, en mots clairs. **L'archive a été supprimée sans être
   ouverte** (`/tmp/real-test/lumencast-vision-main.tar.gz` effacée).
   Aucun fichier du workspace Vision n'a été extrait, copié ni
   compilé sur cette VM.

**Conséquence :** la voie Linux reste possible mais **bloquée sur une
décision de Mathias** : autoriser ou non le traitement (extraction +
build + exécution) du code source Vision sur cette VM. Sans cet accord,
aucun rendu réel ne peut être produit ici.

**Limites de la voie Linux, même avec accord :** ce serait le moteur
Vision réel via wgpu/lavapipe (rendu offscreen, PNG + timings), mais
**pas** le chemin Solar/CEF/Pulsar : pas de Solar host, pas de LSDP
natif, pas de caméra, pas de stream 60 fps, pas de scanout physique.
Elle prouverait le rendu Vision et le coût patch+rendu, pas la
qualification Solar complète. Le rejeu Windows (§5) reste la seule
preuve complète.

## 4. Preuve historique 144/s — revérification en lecture seule

Document committé lu : `ZabLaboratory/Solar`,
`evidence/local-20261005-render-cadence/forge/20261005T165339Z-qualification.md`
(verdict `PASS`, qualification locale du 5 octobre 2026).

Ce que le document affirme, avec comptages :

- 512 transactions distinctes cadencées sur 2500 ms (charge offerte
  204,8/s), reçues en ordre, hashes vérifiés, 0 resync.
- Fenêtres fixes de 1000 ms : **137 états distincts terminés
  (0–1000 ms), puis 144 (1000–2000 ms)** ; 361 états distincts
  terminés sur la passe entière.
- Clip exporté prédéclaré (fenêtre 1–2 s) : 1,000 s, **60 images,
  60 valeurs de compteur différentes**, lisibles, strictement
  croissantes, vérifiées par OCR indépendant image par image.
- Coûts médians : 2,3 ms application Vision, 1,6 ms encodage/soumission,
  latence médiane envoi → présentation couvrante 17,72 ms.
- 40 comparaisons GPU exactes (oracle, cache désactivé) ; Vision :
  144 tests Rust, 13 tests JS.

Ce qui **manque** pour re-vérifier :

- La vidéo est référencée par des chemins locaux Windows uniquement :
  `D:\Documents\Zab\Artifacts\2026-10-05\lsdp-512-verified\20261005T165024Z-disjoint-final-paced-512-lsdp-cef-1s-60fps.mp4`
  (extrait) et `...-cef.mp4` (complet). **Aucun fichier vidéo n'est
  dans le repo.** Il n'y a donc **pas de preuve vidéo disponible**
  pour re-vérifier les 144/s.
- Le rapport JSON est lui aussi un chemin local
  (`...\.worktrees\...\20261005T165339Z-qualification.json`), non
  committé sous ce nom dans le repo (un seul fichier `.md` sous
  `evidence/local-20261005-render-cadence/` dans Solar).

**Conclusion sur 144/s :** chiffre documenté avec des comptages par
fenêtre et un protocole OCR décrit, mais **non re-vérifiable
indépendamment depuis le repo** (vidéo + JSON absents). Les « 300
rendus/s » des tests antérieurs de Mathias ne figurent dans aucune
preuve lue : ni dans ce document, ni dans la spec, ni dans les
baselines. Le banc doit les re-mesurer, pas les affirmer.

## 5. Procédure exacte — rejeu réel Windows (prête à lancer)

Machine : Windows, Solar `v3.0.1` (ou candidat exact), Vision
épinglée, serveur LSDP natif Rust, Pulsar CEF, caméra physique,
Tesseract Windows installé.

```powershell
$env:PULSAR_BROWSER_GPU = '1'
$env:SOLAR_PROOF_CEF_FPS = '120'
$env:SOLAR_PROOF_CAPTURE_FPS = '60'
$env:SOLAR_BURST_MODE = 'paced'
$env:SOLAR_PACED_DURATION_MS = '2500'
# 1. Admission du bundle signé (spec §3, signature réelle définie par le volet 2)
# 2. node scripts/proof/qualify-native-burst.mjs --mode paced --duration 2500 --playwright-root <chemin> --evidence-dir evidence/<date>-real-test
# 3. Sustained : adapter le producteur à 330/s offertes pendant 10 s (3 000 mutations, critère C1)
# 4. python scripts/proof/analyse-render-cadence.py --prefix <prefix>
# 5. python scripts/proof/analyse-native-counter.py --prefix <prefix> --final-deadline-ms 2800 --video-window-offset-ms 1000 --minimum-distinct-values 60
# 6. python scripts/proof/verify-counter-clip.py --prefix <prefix>
# 7. Consigner sous evidence/ avec date UTC, verdict PASS/FAIL/NOT_RUN, hashes, versions, matériel
```

Critères : C1 ≥ 300 mutations appliquées/s (pas 3) ; C2 ≥ 120 états
distincts/s (pas 2) ; C3 60 images/s sans trou ; C4 0 perte, 0 resync ;
C6 stretch ≥ 300 états distincts/s, rapporté à part. Toute divergence
avec le baseline simulé est consignée, pas lissée. Les fichiers vidéo
(.mp4) et JSON doivent être **committés sous `evidence/`** (ou
archivés avec hash publié) — c'est la leçon du 5 octobre 2026 : une
preuve référencée par un chemin local `D:\...` n'est pas re-vérifiable.

Checklist avant lancement : `npm ci` + `npm run build` +
`npm run check:bundle` verts ; `lsdpd.exe` présent sous
`dist/native/win32-x64/` ; `pulsar.exe` CEF présent ; caméra branchée ;
Tesseract à `C:\Program Files\Tesseract-OCR\tesseract.exe` ;
`fixtures/native-burst/native-burst.lsmlz` inchangé (hash vérifié).

## 6. Procédure exacte — voie Linux (conditionnée à l'accord de Mathias)

À n'exécuter qu'après accord explicite de Mathias sur le traitement du
code source Vision sur cette VM (voir §3).

```bash
# 1. Toolchain + Vulkan logiciel (tentative du 2026-12-08 interrompue
#    par SIGTERM sans rien installer — à relancer entièrement) :
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y mesa-vulkan-drivers libvulkan-dev
curl -sSf -o /tmp/rustup-init https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init
chmod +x /tmp/rustup-init && /tmp/rustup-init -y --profile minimal --default-toolchain 1.93.0
export PATH="$HOME/.cargo/bin:$PATH"   # ou /root/.cargo/bin (root ici)
cargo --version   # doit afficher 1.93.x
ls /usr/share/vulkan/icd.d/   # doit lister lvps (lavapipe)

# 2. Source Vision (branche main, via API authentifiée — script
#    /tmp/real-test/fetch_tarball.py, à relancer après accord) puis :
tar xzf lumencast-vision-main.tar.gz
cd lumencast-vision-*/   # dossier extrait

# 3. Config render_sequence (scène native-burst, 1280x720, 60 pas :
#    1 patch texte par pas, valeurs "0001/0512" ... "0060/0512") :
cat > /tmp/real-test/seq-config.json <<'EOF'
{"source": "/tmp/real-test/nb/scene.lsml", "width": 1280, "height": 720,
 "steps": [{"id": "0001", "patch": {"__lit.text.text_msxz43eh_1": "0001/0512"}}]}
EOF
#    (générer les 60 pas par script ; la police Figtree n'est pas fournie
#    au moteur par render_sequence — si l'admission échoue sur la police,
#    consigner l'erreur et replier sur la scène contribution-scene.lsml
#    avec patches {"proof.beforeColor": "#..."} et la fixture
#    RussoOne-Regular.woff, en documentant le changement de fixture.)

# 4. Exécution :
cargo run --release -p lumencast-vision-soft --example render_sequence \
  -- /tmp/real-test/seq-config.json /tmp/real-test/seq-out.json /tmp/real-test/last.png

# 5. Mesures à consigner : patchMs / renderAndPatchMs par pas (p50/p95),
#    PNG final vérifié visuellement (texte du compteur lisible),
#    adapter_info (doit indiquer lavapipe / Vulkan logiciel), JSON brut.
#    Cadence : render_sequence rend pas à pas, sans horloge de présentation —
#    il mesure le coût patch+rendu, PAS des états présentés par seconde.
#    Ne pas en déduire un « états/s » sans protocole de cadence dédié.
```

## 7. Fichiers produits / non produits

Produits (workspace du goal, `files/bench/real-test/`) :

- `REAL-TEST-REPORT.md` — ce rapport.
- `REAL-TEST-STATUS.json` — verdict machine-readable + inventaire + bloquants.
- `README.md` — pointeur vers ce rapport.

Non produits (impossibles ici) : frames rendues, séquence d'images,
vidéo, logs d'exécution Solar/Vision, JSON de résultats réels.
**Aucun** de ces artefacts n'existe : rien n'a été simulé pour les
remplacer, conformément à la règle anti-verdict-semé (spec §2).

## 8. Décisions à prendre par Mathias

1. **Autoriser le traitement du code Vision sur cette VM ?**
   (extraction + build + exécution de l'archive source — accord
   explicite en mots clairs requis après le contrôle de sécurité.)
2. **Rejeu Windows :** sur quelle machine (la sienne ? un runner
   Windows ? CI ?) et quand — c'est la seule preuve complète possible.
3. **Preuves historiques :** retrouver et archiver la vidéo et le JSON
   du 5 octobre 2026 (chemins `D:\Documents\Zab\...`), sinon le 144/s
   reste non re-vérifiable.
4. **Police Figtree** pour la voie Linux : fournir le fichier de police
   ou accepter le repli sur la fixture `contribution-scene.lsml`.
