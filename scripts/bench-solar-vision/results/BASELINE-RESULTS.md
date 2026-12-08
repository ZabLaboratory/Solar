# Baseline simulé — résultats du prototype

> **2026-12-08, hôte :** Linux x86_64, 4 CPU, Node v24.22.1. **Simulé** : le prototype mesure le pipeline simulé (application d'état + planification de présentation façon `frame-patches.ts` / `vision-frames.ts`), pas Solar/Vision réels. Ces chiffres valident le harnais, pas le moteur. Le rejeu réel est Windows + CEF + Pulsar (spec §10).

## Résultats (18 runs, 3 modes × 6 classes)

| Mode | Classe | Verdict | Mutations/s | Fenêtres mut. | Fenêtres états | Apply p95 (ms) | Perdues | Resync | C1 ≥300 | C6 stretch | RSS (Mo) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| paced | camera-text | PASS | 205.2 | 205/205 | 205/205 | 0.0028 | 0 | 0 | None | False | 67.4 |
| paced | dense-data | PASS | 205.2 | 205/205 | 205/205 | 0.0103 | 0 | 0 | None | False | 66.9 |
| paced | heavy-blend | PASS | 205.3 | 205/205 | 205/205 | 0.0087 | 0 | 0 | None | False | 73.1 |
| paced | heavy-material | PASS | 205.2 | 205/205 | 205/205 | 0.0042 | 0 | 0 | None | False | 67.4 |
| paced | large-scene | PASS | 205.3 | 205/205 | 205/205 | 0.001 | 0 | 0 | None | False | 73.4 |
| paced | lower-third | PASS | 205.2 | 205/205 | 205/205 | 0.0166 | 0 | 0 | None | False | 66.1 |
| sustained | camera-text | PASS | 330.1 | 330/331/330/330/329/331/330/330/330 | 330/331/329/331/329/331/330/330/330 | 0.002 | 0 | 0 | True | True | 75 |
| sustained | dense-data | PASS | 330.1 | 331/330/330/330/330/330/330/330/330 | 331/330/330/330/330/330/325/325/329 | 0.005 | 0 | 0 | True | True | 72.2 |
| sustained | heavy-blend | PASS | 330.1 | 331/330/330/330/329/331/330/330/330 | 331/330/330/330/329/331/330/330/329 | 0.0069 | 0 | 0 | True | True | 75.6 |
| sustained | heavy-material | PASS | 330.1 | 330/331/330/330/330/330/330/330/329 | 330/331/330/330/330/330/330/330/328 | 0.002 | 0 | 0 | True | True | 75.3 |
| sustained | large-scene | PASS | 330.1 | 331/330/329/330/331/330/330/330/330 | 331/328/329/330/331/330/330/330/330 | 0.0009 | 0 | 0 | True | True | 76 |
| sustained | lower-third | PASS | 330.1 | 331/329/331/330/330/330/330/330/330 | 331/329/331/330/330/330/330/330/330 | 0.0054 | 0 | 0 | True | True | 71.3 |
| burst | camera-text | PASS | 1138605.2 | 512 | 1 | 0.0004 | 0 | 0 | True | False | 65.9 |
| burst | dense-data | PASS | 339538.8 | 512 | 1 | 0.003 | 0 | 0 | True | False | 65 |
| burst | heavy-blend | PASS | 134743.9 | 512 | 1 | 0.0064 | 0 | 0 | True | False | 71.5 |
| burst | heavy-material | PASS | 466726.6 | 512 | 1 | 0.0017 | 0 | 0 | True | False | 65.9 |
| burst | large-scene | PASS | 898398.5 | 512 | 1 | 0.0005 | 0 | 0 | True | False | 71.7 |
| burst | lower-third | PASS | 250877.6 | 512 | 1 | 0.0036 | 0 | 0 | True | False | 63.9 |

## Lecture honnête

- **Paced (512/2500 ms)** : 205,2 mutations/s par construction — c'est le profil de la qualification du 5 octobre 2026, pas le profil 300/s. C1 y est `null`. États distincts présentés : 205/s, au-dessus du critère historique de 120/s.
- **Sustained (charge offerte 330/s × 10 s)** : 330,1 mutations/s appliquées, **chaque fenêtre complète de 1000 ms ≥ 329** ; états distincts présentés ≥ 325/s par fenêtre. C1 **tient** et le stretch C6 (≥ 300 états distincts/s) **tient aussi** — sur le pipeline simulé.
- **Burst (512 immédiates)** : 512/512 appliquées, 0 perdue, 0 resync — la rafale historique (qui avait nécessité une resynchronisation) est requalifiée sur le prototype. Les 512 mutations coalescent en **1 seul état présenté** : c'est le modèle Solar (les arrivées avant la tâche partagent une soumission), pas une perte. Le « mutations/s global » affiché en burst (~250 000–1 100 000) n'est pas un débit significatif : 512 mutations en ~2 ms.
- **Apply p95** : 0,0004–0,017 ms par mutation sur cet hôte — le coût d'application simulé est négligeable ; le vrai coût sera celui de Vision (composition GPU, uniforms), à mesurer sur Windows.
- **Ce qui n'est PAS prouvé ici** : le rendu réel Vision, la parité pixel 4 voies, la parité Pulsar, le scanout physique, le serveur LSDP natif. Le baseline réel (Windows) reste à faire avec le protocole de la spec §10.

## Fichiers

- Détail par run : `results/<horodatage>-<mode>-<classe>.json` (18 fichiers).
- Consolidé : `results/baseline-consolidated-2026-12-08.json`.
