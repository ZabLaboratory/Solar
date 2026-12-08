# Banc de test isolé Solar / Vision / ZabRender — prototype

Node ≥ 22, zéro dépendance. Voir la spec complète dans
`../BANC-TEST-SPEC.md` (goal) / `docs/bench/BANC-TEST-SPEC.md` (Solar).

## Lancer

```sh
node bench.mjs --mode paced|sustained|burst --scene-class <classe|all> [--seed 42] [--out results]
```

- `paced` : 512 mutations cadencées / 2500 ms — reproduction du profil de
  la qualification du 5 octobre 2026 (contrôle de régression, C1 n/a).
- `sustained` : charge offerte 330/s pendant 10 s — tranche C1 (≥ 300
  appliquées/s par fenêtre complète de 1000 ms).
- `burst` : 512 mutations immédiates — requalification de la rafale
  historique (C1/C4/C5 ; C2/C3 n/a, coalescence légitime).

Exit 0 = PASS, 1 = FAIL, 2 = NOT_RUN / erreur (admission refusée, etc.).

## Ce qui est mesuré

Trois compteurs séparés, jamais confondus : mutations appliquées,
états distincts présentés, images du stream (60 fps). Fenêtres fixes
complètes de 1000 ms ancrées à l'époque du producteur. Admission
fail-closed d'un bundle signé (SHA-256, signature `sha256-placeholder` —
la vraie signature est définie par le volet 2, figement LSDP/LSML).

## Limites honnêtes

Ce prototype mesure le pipeline **simulé** sur l'hôte local. Il valide
le harnais, pas le moteur Solar/Vision réel. Le rejeu réel est Windows +
CEF + Pulsar (spec §10). Les chiffres `simulated` ne sont pas une
qualification Solar/Vision.
