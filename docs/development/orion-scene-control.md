# Consommateur orion/state → scène (M8)

> **Statut : implémenté et testé localement, 2026-12-09, branche
> `Anaïs-Recherche-solar-lsdp-2`. Non auto-démarré, non prouvé contre
> le vrai `lsdpd` + le vrai sink Orion (le prototype `.mjs` l'a été,
> 8/8, le 2026-12-08).**

## Problème

`SolarReceptionServer` déclarait la ressource `orion/state`
(type `orion.state/1`) et un feedback `solar_presentation_{lane}`,
mais **aucun code ne consommait les décisions `orion/state`** : pas
de bascule automatique de scène à l'antenne. Le prototype
`~/workspace/vision-144fps/orion-state-consumer/` (8/8 contre vrai
`lsdpd` Linux + vrai sink Go Orion) existait mais n'était branché
nulle part.

## Design

- **Module** : `src/engine/orion-scene-control.ts` — port TypeScript
  fidèle du prototype. Une file sérielle, un journal
  `{lastApplied, lastStep, applied}`, idempotence par activation id
  (événement live) et `stream_id` par lane (catch-up), retry unique
  sur `BASE_MISMATCH`, retry `PATH_MISSING` → `add`, arrêt
  fail-closed sur patch refusé, `connection-lost` → `onDisconnect`.
- **Contrat d'entrée** : `orion/state` (`orion.scene-control.v1`),
  4 formes `add` / `replace` (`/scene_control`, `/defaults`,
  `/desired`, `/desired/<lane>`), lanes `program` / `preview`,
  sélection `{scene_id, scene_version, stream_id}`.
- **Deux modes.**
  - **Patch** (sans resolver) : écrit le compteur
    `/defaults/<counterKey>` — comportement du banc prouvé.
  - **Swap** (avec `SceneResolver`) : charge le LSML par
    `scene_id` + `scene_version`, l'applique par `route`, puis
    vérifie par re-lecture (`scene_id` / `scene_version` + hash).
    Resolver null → `unknown-scene` non fatal ; mismatch →
    `invalid-decision` ; throw du resolver → arrêt fatal.
  - `sceneLibraryResolver(library)` : `library.read` →
    `decodeSceneSource` → LSML (JSON direct ou `scene.lsml` dézippé)
    → `requireLSML` + vérification d'identité ; null en cas d'échec
    (fail-closed).
- **Branchement** : `SolarReceptionServer.startOrionSceneControl(config)`
  / `stopOrionSceneControl()` / `restartOrionSceneControl()` (privé,
  timer 500 ms, garde anti-boucle). **Non auto-démarré** : l'hôte
  Prism appelle explicitement. Exige la ressource `orion/state`
  (`ORION_SCENE_CONTROL_RESOURCE_REQUIRED`), une connexion live
  (`LSDP_NOT_READY`), un seul resolver
  (`ORION_SCENE_CONTROL_RESOLVER_AMBIGUOUS`), refuse le double
  démarrage (`ORION_SCENE_CONTROL_ACTIVE`). Le journal est créé une
  fois et conservé entre redémarrages — sans quoi un redémarrage
  re-appliquerait avec un id déterministe → `ID_REUSED` → arrêt.
  Redémarrage sur déconnexion peer et sur recovery serveur.
  `status()` expose `orionSceneControl: boolean`.
- **Tests** : `tests/unit/orion-scene-control.test.ts`, 11/11, avec
  faux serveur LSDP en mémoire (hash `nativeTreeHash` réel,
  `ID_REUSED`, `BASE_MISMATCH`, `PATH_MISSING`). Leçon du faux :
  patcher une cible `null` donne `PATH_MISSING` — le banc preview
  démarre à `null` et n'est jamais amorcé.

## Bloqueurs restants (décisions Mathias / architecture)

1. **Qui fournit le registre des scènes ?** Le registre du banc
   (`native-burst` / `native-burst-alt`, lanes program → `scene`,
   preview → `solar/preview`, `counterKey __lit.text.text_msxz43eh_1`,
   `counterTotal 512`) est un banc, pas une source de production.
2. **Qui fournit les bundles par `scene_id` ?** Prism ? La
   bibliothèque Solar synchronisée depuis la gateway ZabCanvas
   (`SceneSourceLibrary`) ? Le mode swap dépend de cette réponse.
3. **Rôle de Prism** : déclencheur des décisions vs Solar exécuteur —
   à confirmer explicitement avant d'activer en production.
4. **Sémantique `scene_changed` / remise de `seq` à 1** côté serveur
   pour un swap par `route` — à vérifier contre le `lsdpd` déployé.
5. **Preuve e2e** contre vrai `lsdpd` + vrai sink Orion à rejouer
   pour le module TypeScript (le prototype `.mjs` l'a été, 8/8).
