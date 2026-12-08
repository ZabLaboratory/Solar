# Banc de test isolé Solar / Vision / ZabRender — Spécification

> **Statut — 2026-12-08.** Volet 1/2, lancé en parallèle du figement LSDP/LSML
> (volet 2). Objectif parent : « Rendu Solar/Vision sécurisé avec ZabRender »
> (goal_886e199b0cf3). Ce banc est un sous-objectif (goal_438ca91e8c97).
> Branche de travail : `Anaïs-Recherche-solar-vision-bench-lsdp`
> (ZabLaboratory/Solar uniquement). Jamais `main`, jamais `zabrender` (archivé).
>
> **Proposition, pas une décision.** La proposition de référence est
> `docs/proposals/solar-vision-security.md` (Solar et lumencast-vision,
> SHA `696beeda84215b7a7945276f2ebafdf1f034c5b1`, 19 513 o, vérifiée
> 2026-12-08). Ce document ne requalifie rien à lui seul.

## 0. Thèse en une page

Solar est l'hôte LSDP, Vision le seul moteur de rendu, ZabRender le modèle
de sécurité (no-fetch, `allowedHosts` statique, sandbox, deny-all egress).
Le banc mesure **avant** de modifier quoi que ce soit : il donne la base
actuelle, cible ce que la solution ZabRender doit apporter, puis sert à
re-mesurer après la mise à jour Solar/Vision avec le même protocole.
Sans mesure de base, aucun gain ne peut être prouvé.

## 1. Ce que le banc mesure — et ce qu'il ne confond pas

Point honnête central : **mutations appliquées ≠ états présentés ≠ images
du stream.** Trois compteurs séparés, jamais fusionnés :

| Compteur | Définition | Plafond physique |
|---|---|---|
| `mutations_applied` | Mutations LSDP/LSML appliquées à l'état retenu, avec hash intermédiaire vérifié, sans resync | Aucun (état en RAM) |
| `distinct_states_presented` | États distincts soumis par Vision + copie complète du front canvas (frontière de `render-cadence.md`) | Soumission Vision, pas le scanout |
| `stream_frames` | Images du stream final | 60 images/s |

Le critère de Mathias — **300 mutations par seconde** — porte sur
`mutations_applied` (et, en cible de stretch, sur
`distinct_states_presented`). Le stream final reste à 60 images/s :
à 300 mutations/s, 5 mutations partagent en moyenne une image de stream.
C'est la marge qui fait l'argument, pas 300 images affichées.

**Références mesurées existantes (à ne pas réécrire) :**
- Qualification Solar du 5 octobre 2026 : 512 transactions cadencées sur
  2500 ms, **137 puis 144 états distincts/s**, 60 images / 60 valeurs de
  compteur vérifiées image par image. Critère alors en vigueur :
  **≥ 120 états distincts/s en fenêtres fixes de 1000 ms**.
- Rafale immédiate historique : 512 ACK natifs en 507 ms (~1 010/s côté
  transport), mais 108 événements intermédiaires avant resynchronisation —
  **non requalifiée**, ne pas s'en servir comme preuve.
- Donc : 300 mutations/s **appliquées** est plausible (le transport l'a
  déjà fait) ; 300 états distincts/s **présentés** n'est **pas prouvé**
  (meilleur mesuré : 144). Le banc tranche les deux séparément.

## 2. Périmètre — isolation

- **Entrée :** un bundle signé (voir §3). Aucun fetch réseau pendant la
  mesure. Vision ne fetch jamais ; Solar ne fetch que les origines nommées
  de la proposition (§7.4, S1–S2).
- **Tourne à part :** aucune dépendance à Orion, Prism ou Blue pendant la
  mesure. Pas de switch, pas de règle Blue, pas de publication.
- **Ne touche pas :** Orion, Prism, Blue, Pulsar (hors passe de parité
  §7, qui est une étape séparée, pas le banc de base), `zabrender`
  (archivé, modèle seulement).
- **Sortie :** un rapport JSON + un résumé Markdown, avec hashes, date UTC,
  matériel, versions exactes. Un run qui n'a pas exécuté ses scénarios
  **échoue bruyamment** (leçon de l'incident protocole #40 : un job
  « pass » sans exécution est pire que pas de job). Aucun `|| true`,
  aucun exit 0 sur `n/a`, aucun verdict semé.

## 3. Bundle signé (entrée du banc)

Un bundle est un dossier / une archive contenant :

```
bundle/
  manifest.json   { bundle_id, scene_version, lsml_sha256, assets: [{path, sha256}], created_at }
  scene.lsml      LSML 1.0/1.1 (version figée par le volet 2 ; ici : déclarée, pas supposée)
  assets/...      assets déjà acquis et vérifiés par SHA-256
  signature       sha256 canonique du manifeste + scene.lsml (placeholder)
```

- **Admission fail-closed :** hash mismatch, manifeste absent ou signature
  invalide → bundle refusé, scène non présentée, refus consigné (S3).
- **Signature réelle :** la signature cryptographique (clé, algorithme,
  vérification par Solar/Vision) est définie par le volet 2
  (figement LSDP/LSML en une version signée). Le prototype actuel utilise
  un SHA-256 canonique comme placeholder explicite et l'étiquette
  `signature: "sha256-placeholder"` — il ne prétend pas être une
  signature de production.
- **Scène mutée éphémère :** le document muté est un état RAM, jeté à
  l'arrêt de l'hôte ; la source LSML/LSMLZ ne change jamais pendant un run.

## 4. Classes de scènes (fixtures versionnées)

Reprises de la proposition §7.5, une fixture par classe, versionnée et
checkée-in. Chaque classe a sa propre borne — **pas de borne universelle**
tant que chaque classe ne la tient pas :

| Classe | Contenu | Pourquoi elle compte |
|---|---|---|
| `lower-third` | Texte + fond simple, 1 nœud animé | Référence, cas le plus favorable |
| `dense-data` | Tableau de données, dizaines de feuilles texte | Le cas réel d'un overlay esport |
| `camera-text` | Caméra + texte | Chemin caméra (feuilles hors Vision) |
| `heavy-material` | Noise / texture / glass | Matériaux lourds, cache de composition |
| `heavy-blend` | 16 modes de blend, 3 opacités | Matrice pixel existante |
| `large-scene` | Grande scène | Admission vs rendu complet distingués |

Chaque fixture déclare : `scene_class`, `node_count`, `leaf_count`,
`expected_hash_after_N_mutations` (déterminisme).

## 5. Métriques

Toutes les durées en millisecondes, avec p50 / p95 / p99 (pas de moyenne
seule). Fenêtres **fixes** de 1000 ms ancrées à l'époque du producteur
(comme `analyse-render-cadence.py`).

| Métrique | Définition |
|---|---|
| `prepare_ms` | Admission du bundle signé → premier état prêt (par classe) |
| `mutation_apply_ms` | Réception mutation → état retenu mis à jour + hash intermédiaire vérifié |
| `mutations_per_s` | Mutations appliquées / seconde, par fenêtre fixe de 1000 ms |
| `distinct_states_per_s` | États distincts présentés / seconde, par fenêtre fixe de 1000 ms |
| `frame_submit_ms` | Soumission Vision + copie complète du front canvas |
| `coalesced` | Mutations appliquées mais partageant une présentation (normal, tracé) |
| `dropped` | Mutations perdues — **doit être 0**, sinon FAIL |
| `resyncs` | Resynchronisations — **doit être 0**, sinon FAIL |
| `render_stats` | Compteurs façon `RenderStats` : `composition_passes`, `reused_composition_contributions`, `uniform_uploads`, `reused_uniform_uploads`, `damage_regions` |
| `memory_rss_mb` | RSS max pendant le run |
| `stream_fps` | Images/s du stream (cible 60, mesuré, pas affirmé) |

**Budgets mémoire (proposition §7.7, à surveiller en charge) :**
fonts 1 GiB, images 128 MiB, glyph cache 8 MiB, composition 64 MiB.

## 6. Critères de verdict (v1)

| Critère | Seuil | Statut |
|---|---|---|
| C1 — mutations appliquées | ≥ 300 / s, **chaque** fenêtre fixe complète de 1000 ms | **Critère Mathias, à prouver** — s'applique aux profils sustained et burst ; le profil paced (512/2500 ms = 205/s par construction) est un contrôle de régression, C1 y est `null` |
| C2 — états distincts présentés | ≥ 120 / s, chaque fenêtre fixe de 1000 ms | Critère existant (qualification 2026-10-05) |
| C3 — stream | 60 images/s, sans image manquante sur la fenêtre prédéclarée | À mesurer |
| C4 — intégrité | 0 mutation perdue, 0 resync, hashes intermédiaires tous vérifiés | FAIL sinon |
| C5 — anti-drop | Toute mutation coalescée est appliquée ; aucun drop silencieux | FAIL sinon |
| C6 — stretch | ≥ 300 états distincts présentés / s | **Cible, pas un critère de passage** — ne bloque pas le verdict, mais est publiée |

Verdict global : `PASS` si C1–C5 tiennent, `FAIL` sinon. C6 est rapportée
à part. Un run partiel ou non exécuté donne `NOT_RUN`, jamais `PASS`.

## 7. Protocole de mesure baseline (ordre)

1. **Admission** : charger le bundle signé, vérifier manifeste + hashes +
   signature placeholder, mesurer `prepare_ms` par classe. Échec
   d'admission = run `FAIL`, pas de mesure de rendu.
2. **Paced (profil de référence)** : 512 mutations cadencées sur 2500 ms
   (reproduction du profil du 5 octobre 2026). Mesurer C1–C5.
3. **Sustained 300/s** : charge offerte **330 mutations/s pendant 10 s**
   (3 300 mutations). La marge de 30/s absorbe le jitter du minuteur du
   producteur ; le critère C1 porte sur les mutations **appliquées**
   (≥ 300/s par fenêtre). Un profil à exactement 300/s offerts ne prouve
   rien : le moindre glissement de minuteur ferait basculer une fenêtre.
4. **Burst (requalification)** : 512 mutations immédiates. Mesurer
   `dropped` / `resyncs` et le débit d'application (C1/C4/C5).
   C2/C3 ne s'y appliquent pas : les mutations coalescent légitimement
   en très peu de présentations (toutes appliquées et couvertes).
   Historiquement non requalifié : si resync, consigner l'échec, ne pas
   le masquer.
5. **Présentation** : sur la fenêtre prédéclarée 1–2 s, vérifier les états
   présentés image par image (compteur strictement croissant, comme
   `verify-counter-clip.py`) — dans le prototype : vérification du
   compteur d'état dans le rapport, pas de vidéo.
6. **Consignation** : rapport JSON + résumé Markdown sous `evidence/`
   (dans Solar) ou `files/bench/results/` (ici), avec date UTC, matériel,
   versions, hashes. L'historique n'est jamais réécrit.

## 8. Passe de parité (étape séparée, pas le banc de base)

- **4 voies par fixture** : CPU de référence vs GPU retained vs WebGL vs
  canvas frontal Solar — pixel-exact, ou divergence nommée et bornée
  (divergences connues : insets CPU vs GPU, parité matériaux CPU non
  certifiée, trous de la matrice stroke).
- **Matrice de rejets Pulsar** : chaque primitive/effet LSML testé à
  travers Pulsar CEF ; rejet = `{nodeId, field, reason}`, jamais de drop
  silencieux. Gate on-air distinct du gate Prism.
- **Scanout physique** : mesuré sur matériel nommé (capture haute vitesse
  ou horodatage d'affichage). Les signaux de complétion GPU ne sont pas
  du scanout.

## 9. Ce que le prototype local peut et ne peut pas faire

**Peut (cette VM Linux, Node 24, sans dépendance) :**
- Valider le format de bundle signé, l'admission fail-closed, le
  déterminisme des mutations, les compteurs `RenderStats`-like, les
  fenêtres fixes de 1000 ms, le calcul des verdicts C1–C6.
- Mesurer le pipeline **simulé** (application d'état + planification de
  présentation façon `frame-patches.ts` / `vision-frames.ts`) sur cet hôte,
  et publier un baseline local honnête, étiqueté `simulated`.

**Ne peut pas (ici) :**
- Exécuter Solar/Vision réels : qualification Windows, CEF, Pulsar
  (`lsdpd.exe`, `pulsar.exe`), caméra physique, Tesseract Windows.
  Le protocole de rejeu Windows est en §10.
- Mesurer le scanout physique, la parité pixel 4 voies, la parité Pulsar.
- Les chiffres `simulated` ne sont **pas** une qualification Solar/Vision.
  Ils valident le harnais, pas le moteur.

## 10. Protocole de rejeu réel (Windows, Solar + Vision réels)

Sur une machine Windows avec Solar `v3.0.1` (ou le candidat exact),
Vision épinglée (`check:bundle` vert), serveur LSDP natif Rust,
Pulsar CEF :

```powershell
$env:PULSAR_BROWSER_GPU = '1'
$env:SOLAR_PROOF_CEF_FPS = '120'
$env:SOLAR_PROOF_CAPTURE_FPS = '60'
$env:SOLAR_BURST_MODE = 'paced'
$env:SOLAR_PACED_DURATION_MS = '2500'
# 1. Admission du bundle signé (nouveau, cf. §3)
# 2. Rejouer scripts/proof/qualify-native-burst.mjs (512 / 2500 ms)
# 3. Sustained : adapter le producteur à 300/s pendant 10 s (3 000 mutations)
# 4. python scripts/proof/analyse-render-cadence.py --prefix <prefix>
# 5. python scripts/proof/analyse-native-counter.py --prefix <prefix> --final-deadline-ms 2800 --video-window-offset-ms 1000 --minimum-distinct-values 60
# 6. python scripts/proof/verify-counter-clip.py --prefix <prefix>
# 7. Consigner sous evidence/ avec date UTC, verdict PASS/FAIL/NOT_RUN
```

Le critère C1 (300/s) s'applique au pas 3 ; le critère C2 (120/s) au
pas 2. Toute divergence avec le baseline `simulated` est consignée,
pas lissée.

## 11. Fichiers

- Spec : `docs/bench/BANC-TEST-SPEC.md` (Solar) / `files/BANC-TEST-SPEC.md` (goal).
- Prototype : `scripts/bench-solar-vision/bench.mjs` (Node ≥ 22, zéro
  dépendance), `scripts/bench-solar-vision/README.md`.
- Résultats : `scripts/bench-solar-vision/results/<date>-<mode>-<classe>.json`
  + `.md` résumé.
- Ne pas modifier : `scripts/proof/*`, `src/*`, `tests/*`, Orion, Prism,
  Blue, `zabrender`.

## 12. Références

- `docs/proposals/solar-vision-security.md` (§7.4–§7.7 : S1–S8, B1–B8,
  bornes, 4 voies, matrice de rejets).
- `docs/development/render-cadence.md` (frontière de présentation,
  fenêtres fixes, 120/s).
- `docs/runbooks/qualification.md` (consignation, anti-verdict-semé).
- `RAPPORT-ELARGI.md` §7, `RAPPORT-AUDIT-APPROFONDI.md` (ordre des
  mesures, plan Salve 3).
- `scripts/proof/qualify-native-burst.mjs`,
  `scripts/proof/analyse-render-cadence.py`,
  `scripts/proof/verify-counter-clip.py` (harnais existants, à réutiliser,
  pas à remplacer).
