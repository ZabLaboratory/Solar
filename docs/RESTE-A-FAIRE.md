# Solar — Reste à faire

> Rédigé 2026-12-10 (soir). Tête main au moment de la rédaction : `84127494`
> (vérifiée par API). Zéro CI volontaire (Lumencast non payé, CI hors service).
> Chaque entrée cite sa preuve ou son rapport de référence ; rien n'est inventé.
> Les items marqués « à confirmer » n'ont pas de source ferme à ce jour.
>
> État : **Solar ≈ 16/20 avec Vision** (inchangé).

## À faire

### 1. Activer l'admission signée (capsule)

- **Quoi :** basculer l'admission des bundles sur la vérification de signature
  (`lsdp-signed-capsule/1`). Le code est implémenté et mergé, **rien n'est activé** :
  sans racine configurée, le comportement legacy est inchangé ; avec le seed
  (zéro clé), tout est refusé fail-closed.
- **Pourquoi :** sans activation, n'importe quel bundle non signé reste admis —
  la preuve d'admission signée n'existe pas encore.
- **Qui bloque :** Mathias (validation de la politique + Go de bascule, voir §2).
- **Preuve / référence :** Solar `Anaïs-Recherche-capsule-trust-seed` / `57edb8d8`
  (mergée `341372bb` → `8c717c8d`) : `loadTrustStoreFromFile` +
  `OrionSceneControlConfig.capsuleTrustStorePath` + seed ; tests
  `signed-capsule` 16/16, `tsc` 0. Rapports :
  `TOUT-MERGES-SOLAR-2026-12-10.md` §2, `TOUT-TRAITER-2026-12-10.md` §7.
  Contrats : `docs/contracts/signed-capsule-1.md`,
  `docs/contracts/signed-admission-state.md`.

### 2. Clé de production capsule + bascule antenne

- **Quoi :** générer la clé de production hors ligne, déployer la clé publique
  sur les 3 vérifieurs (natif, Vision, Solar), puis basculer à l'antenne.
  **Aucune clé de production générée à ce jour.**
- **Bascule proposée : vendredi 8 janvier 2027, 10:00 CET**
  (répétition staging vendredi 18 décembre 2026). 4 conditions cumulatives :
  clé prod hors ligne + publique déployée ≥ 72 h avant sur les 3 vérifieurs ;
  répétition sans refus inexpliqué depuis le 18/12 ; preuves PC vertes ;
  rollback prêt. **Sans Go de Mathias : aucune bascule.**
- **Qui bloque :** Mathias (générer la clé hors ligne, valider la politique,
  Go de bascule).
- **Preuve / référence :** `TOUT-TRAITER-2026-12-10.md` §7 (politique décidée :
  racines locales `lsdp-trust-roots/1`, durée de vie 90 jours, une clé par rôle
  émetteur, `zabcanvas` seul producteur pour le live).
- **Restes connexes :** `vision-web` (WASM) non branché ; seed synchrone Solar
  non branché ; Mathias doit trancher le branchement `vision-web`.

### 3. Preuve du flux encodé 144 Hz

- **Quoi :** prouver le flux **encodé** à 144 Hz (pas seulement la sortie RVB
  locale). La sortie RVB Programme locale est prouvée par Jarvis :
  Vision publie 3 × 10 s à 144 Hz, 4 320/4 320 sorties, 0 période manquée ;
  Pulsar affiche Programme 2 × 30 s, 4 320/4 320 présentés/rafraîchissements
  DXGI, P95 69,5 ms (rafales) / 59,0 ms (continu). Le flux encodé, lui,
  **n'est pas prouvé**.
- **Qui bloque :** PC Windows de Mathias (Jarvis) — pack encodeur Pulsar
  toujours sans chiffres : 100 Takes × 3 modes, round-trips ROI, preuve ROI
  vraie scène, VMAF, ingest Twitch ≥ 10 min, zéro-copie en mesure seulement.
- **Preuve / référence :** `CODEX-SYNC-2026-12-10.md` (Pulsar PR #307 `8dfb2d99`
  + #308 `9554b73c`, Vision PR #13 + #14, main Pulsar `9554b73c`, main Vision
  `291bde0c`). Portée déclarée : sortie RVB locale uniquement, pas le flux
  encodé.

### 4. Bastion B4 réel (flux réel)

- **Quoi :** exercer le flux réel mTLS / delegation broker contre Prism.
  Statut actuel : **partiel** (était « manquant », promu par le fix du
  2026-12-10). Preuve locale : mock fidèle au contrat, driver
  `npm run prove:bastion-b4` **10/10 PASS**, preuve
  `evidence/bastion-b4-local-2026-12-10T18-07-50-390Z.json`, vérifieur 12/12,
  broker 7/7. Audit statique : **Prism n'a aucune implémentation
  broker/mTLS/delegation** (0 hit dans l'arbre de 7 780 fichiers).
- **Qui bloque :** hors VM — VPS + Prism + jeton de Mathias (procédure exacte
  en 8 étapes dans le runbook).
- **Preuve / référence :** `FIX-TRAITABLE-2026-12-10.md` §6,
  `docs/runbooks/bastion-b2-b8-evidence.md` (§ B4), main Solar `84127494`.

### 5. Bastion B7 (PC Windows)

- **Quoi :** compléter B7, **partiel, inchangé** par les travaux du 2026-12-10.
- **Qui bloque :** PC Windows de Mathias (vrai GPU).
- **Preuve / référence :** `TOUT-TRAITER-2026-12-10.md` §5 ;
  `FIX-TRAITABLE-2026-12-10.md` §6 (« B7 non touché »).

### 6. Bastion B8 installé (Prism installé)

- **Quoi :** prouver B8 contre le vrai Prism installé (Electron, package
  Windows). Statut actuel : **partiel fort**. Preuve locale : test
  `prism-integration-local` **3/3** (mock Prism réel en HTTP loopback, fetch
  réel, consommateur `OrionSceneControl` : lancement → Program/Preview →
  mutation live → panne Prism → reprise → arrêt → reprise à froid) ; 2 chemins
  du runbook re-probés (hash mismatch refusé, 404 broker-only live).
- **Qui bloque :** PC Windows de Mathias (Prism installé ; procédure exacte en
  6 étapes dans le runbook). Prism ni cloné ni exécuté à ce jour.
- **Preuve / référence :** `FIX-TRAITABLE-2026-12-10.md` §6,
  `docs/runbooks/bastion-b2-b8-evidence.md` (§ B8), main Solar `84127494`.

### 7. Bastion B5 authentifiée (jeton + asset)

- **Quoi :** exercer B5 avec un vrai jeton et un vrai asset (pas seulement le
  live 401/404 sémantique déjà re-probé le 2026-12-10 à 17:52 UTC).
- **Qui bloque :** jeton de Mathias + asset.
- **Preuve / référence :** `FIX-TRAITABLE-2026-12-10.md` §6
  (« Reste bloqué hors VM : B4 réel, B5 authentifiée, B8 installé, B7 »).

### Clearance Bastion — non accordée

Les items 4–7 ci-dessus sont les restes qui empêchent la clearance.
**Clearance Bastion toujours non accordée** au 2026-12-10 soir
(`FIX-TRAITABLE-2026-12-10.md` §6). B1 rempli, B2 rempli, B3 rempli sur
v3.0.1 (à re-prouver sur le prochain tag, voir Vigilance), B5 partiel fort,
B6 rempli.

## Fait — ne pas refaire

- **Q-M8 (décision A : Prism fournit tout) — mergé.** `prismSceneResolver`
  + `fetchPrismRegistry`, mode de panne tranché (404 / bundle invalide /
  Prism indisponible → résolveur `null`, scène maintenue). Tests 44/44
  (prism 17/17, orion-scene-control 17/17, native-reception 10/10).
  Main `8c717c8d` → `309c8897`. Reste hors périmètre M8 : qualifier le parcours en session Prism installée après distribution du paquet Solar compatible (voir Vigilance).
  Réf. : `TOUT-MERGES-SOLAR-2026-12-10.md` §3.
- **`check:docs` rouge corrigé et mergé.** Cause : merge Bastion (`341372bb`),
  4 échecs (3 chemins manquants dans `bastion-b2-b8-evidence.md`, 1 outil
  absent de son README). Corrigé dans `Anaïs-Recherche-solar-fix-check-docs`
  (`02f93cd4`), `npm run check:docs` rejoué en local sur l'arbre mergé : **0 échec**.
  Main Solar `87a83e68` → `b32cb166`. Réf. : `SOLAR-FIX-CHECK-DOCS-2026-12-10.md`,
  `FIX-TRAITABLE-2026-12-10.md` §2.
- **Référence au [dossier de documentation de Vision](https://github.com/Lumencast/lumencast-vision/tree/291bde0c61b64590c27c7c812a0aa9fb57985d67/docs/vision) corrigée.** Ce dossier n'a jamais existé dans
  Solar (0 commit sur ce chemin) ; la référence a été corrigée, rien recréé.
  Main Solar `87a83e68` → `b32cb166`. Réf. : `FIX-TRAITABLE-2026-12-10.md` §2.

## Décisions tranchées (pas à rouvrir sans Mathias)

- **Release Solar par tag — validée, pas gelée** (décision du 2026-12-10).
  `release.yml` publie un artefact versionné vérifié (gates B1/B3 + digests
  natifs) ; une release n'est pas un déploiement, la consommation du tarball
  reste manuelle. Geler reviendrait aux hot-pushes non versionnés que #26 a
  corrigés et casserait B3. Conditions : tag uniquement depuis un candidat
  qualifié (B3 re-prouvé), aucun auto-déploiement du tarball sans clearance,
  `release.yml` inchangé. Réf. : `TOUT-TRAITER-2026-12-10.md` §5.
- **ZabRender — l'archivage vaut verrou, acté** (décision du 2026-12-10).
  Ne jamais désarchiver sans décision Mathias + clearance RC8.
  Réf. : `TOUT-TRAITER-2026-12-10.md` §5.

## Vigilance (non bloquant, à surveiller)

- **B3 à re-prouver sur le prochain tag** (tarball sha256 == manifeste,
  4/4 pins Vision, 2/2 binaires natifs == pins `release.yml`).
  Réf. : `TOUT-TRAITER-2026-12-10.md` §5.
- **Endpoints Prism + preuve e2e** (hors périmètre M8) : qualifier le parcours en session Prism installée après distribution du paquet Solar compatible.
  Réf. : `TOUT-TRAITER-2026-12-10.md` §6.
- **`vision-web` (WASM) non branché ; seed synchrone Solar non branché**
  (capsule). Réf. : `TOUT-TRAITER-2026-12-10.md` §7.
- **Identifiants obs-websocket pour Solar : toujours en attente.**
  Réf. : `CODEX-SYNC-2026-12-10.md`.
- **Lint des vecteurs D-9 corrigé sur le candidat 3.0.2.** Les tests passent par la conversion décimale explicite vers float64.
  Réf. : `TOUT-MERGES-SOLAR-2026-12-10.md`.
- **`native-state` : timeout 5 s flaky sous charge VM**, 26/26 en isolation —
  pas une régression des merges. Suite complète 683/684 au dernier point.
  Réf. : `TOUT-MERGES-SOLAR-2026-12-10.md`, `FIX-TRAITABLE-2026-12-10.md` §6.

## Compte

- À faire : **7** (§1–§7, dont clearance Bastion qui les recouvre).
- Fait : **3** (Q-M8, `check:docs`, référence documentaire de Vision).
- Décisions tranchées : **2** (release par tag, ZabRender).
- Vigilance : **6**.

Rapports sources (hors repo, `~/workspace/obs-refonte-analysis/`) :
`FIX-TRAITABLE-2026-12-10.md`, `TOUT-TRAITER-2026-12-10.md`,
`TOUT-MERGES-SOLAR-2026-12-10.md`, `CODEX-SYNC-2026-12-10.md`,
`SOLAR-FIX-CHECK-DOCS-2026-12-10.md`.
