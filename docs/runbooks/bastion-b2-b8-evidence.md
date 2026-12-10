# Bastion B1–B8 — preuves et décisions (SEC-P0-10)

> **Date :** 2026-12-10 après-midi CET · **Branche :** `Anaïs-Recherche-bastion-b1-b8`
> (base main `33a9ecc5`, merge SEC-P0-9) · **Statut :** branche de recherche,
> aucun merge, rien en prod, zéro CI Lumencast.
>
> La clearance reste une **décision externe (Bastion)**. Ce document ne
> l'accorde pas : il ferme ce qui peut l'être depuis cette VM, prouve ce
> qui est prouvable, et nomme exactement ce qui exige le PC, Prism ou
> Bastion. Les deux décisions tranchées ici (§ Décisions) sont celles
> demandées par Mathias le 2026-12-10 15:38 CET (« Go tout traiter »).

## B1 — `allowedHosts` statique en place et testée au déploiement : REMPLI (branche, mergé)

Liste fermée versionnée `config/allowed-origins.json` v1 + gate de
déploiement `tests/unit/deployment-allowed-hosts.test.ts` (3/3 rejoué
2026-12-10 : 6 refus journalisés, 0 fetch hors liste, contrôle positif
1 fetch) + coureur `scripts/check-deployment-allowed-hosts.mjs`.
Mergé en main `33a9ecc5` (SEC-P0-9). Reste : rejouer le gate sur le
candidat exact de la prochaine release.

## B2 — Egress deny-all asserté au déploiement : REMPLI (branche, gate livré)

**Livré ici :** `scripts/check-deployment-egress.mjs` +
`tests/unit/deployment-egress.test.ts`.

- Statique : liste v1 chargée, `deny.default == refuse`,
  `vision.fetch == none` ; scan de `src/` : seul hôte externe codé en
  dur = `zabgate.cyell.dev`, dans la liste (ddragon est dans la liste,
  son hôte n'est pas codé en dur comme URL complète dans `src/`).
- Isolé : sous `unshare -n`, 5 connexions TCP (Canvas API, ddragon,
  evil.example.com, 169.254.169.254, 10.0.0.5) + loopback → **0
  réussie** (`EAI_AGAIN` / `EPERM` / `ENETUNREACH`). Le gate prouve
  l'isolation du namespace sous lequel il tourne ; il ne la crée pas.
- Manifeste : aucun Dockerfile / compose / workflow de déploiement
  Solar dans ce repo — l'isolation doit être câblée dans le déploiement
  Prism (namespace sans interface, ou conteneur `--internal` /
  `--network none` avec seul egress listé proxifié), comme le C10 de
  ZabRender (`zabrender-internal internal=true`).

**Rejoué 2026-12-10 :** `node scripts/check-deployment-egress.mjs`
exit 0 ; vitest `deployment-egress` + `deployment-allowed-hosts` **6/6**.
**Reste hors de portée :** le câblage dans le déploiement Prism réel
(exige Prism + son déploiement, pas ce repo).

## B3 — Assets Vision et binaire natif épinglés par digest / SHA-256 : REMPLI sur v3.0.1, À RE-PROUVER sur le prochain candidat

**Rejoué 2026-12-10 (preuves, pas des citations) :**

| Artefact | Preuve | Résultat |
|---|---|---|
| Tarball publié `solar-v3.0.1.tgz` | SHA-256 recalculé `5f5716390f221f7f31cea26a89b7376e9d20bba09a774514e6ebfd7899f2be5d` == `artifact_sha256` du `solar-runtime-manifest.json` publié | MATCH |
| Assets Vision dans le tarball | Les 4 pins de son propre `host/vision/vision-assets.json` (source `cf7b190d…`) == SHA-256 et tailles des 4 fichiers du tarball | 4/4 MATCH |
| Binaires natifs `native-lsdp-24c0517` | `lsdpd-win32-x64.exe` == pin release.yml `89d6885f…`, `lsdpd-linux-x64` == pin `a6c76fdf…` (`sha256sum --check` OK) | 2/2 MATCH |
| Assets Vision du checkout (main) | `node scripts/check-vision-assets.mjs` exit 0 — 4/4 pins (source `776b8ff7…`) | 4/4 MATCH |

**Limite honnête :** les pins du checkout (source Vision `776b8ff7…`)
diffèrent de ceux du tarball v3.0.1 (source `cf7b190d…`) — les assets
ont été régénérés depuis. La release v3.0.1 est auto-cohérente mais
**n'est pas le candidat main actuel** (elle ne contient pas
`config/allowed-origins.json`, pré-SEC-P0-9). B3 est donc rempli pour
le candidat v3.0.1 publié, et **doit être re-prouvé sur le prochain
tag** (même procédure, 4 lignes ci-dessus). Anomalie mineure notée :
le manifeste v3.0.1 dit `wire: LSDP-TCP/2.0-draft2`, libellé périmé
depuis le merge `lsdp/2.0-tcp` — à corriger à la prochaine release.

**Non rejoué ici :** `check:native-package` exige `dist/native/`
construit (absent de ce checkout source) ; il tourne dans `release.yml`
à chaque tag (voir § Décision 2).

## B4 — Flux mTLS / delegation broker exercé : MANQUANT (non exerçable d'ici)

Confirmé par le code et la doc, pas seulement par le rapport :
`docs/contracts/lsdp-native-contract.md` (ligne 68) et
`docs/development/maturity.md` (ligne 171) disent le flux non exercé ;
`scripts/prove-authenticated-canvas.mjs` (ligne 83) marque la récupération
broker `NOT_TESTED_REQUIRES_MTLS_DELEGATION` ; le runbook
`prism-integration.md` §1 étape 4 / §2 l'exige avec expiration /
renouvellement des références (5 minutes) observés.

**Procédure exacte pour le fermer (quand Prism + broker existent) :**
acquisition distante d'une source Canvas via le flux broker autorisé,
référence expirée puis renouvelée (fenêtre 5 min) observée de bout en
bout, preuve consignée sous `evidence/` avec date et hashes.
**Bloqué par :** pas d'intégration Prism, pas de broker déployé
accessible, pas d'identité workload dans cette VM. Rien n'a été simulé
pour faire semblant.

## B5 — Route source Canvas déployée répondant : PARTIEL FORT (route prouvée vivante, preuve authentifiée manquante)

**Re-probé en live 2026-12-10 15:39 CET** (`https://zabgate.cyell.dev`,
anonyme, `curl`) :

| Requête | Réponse | Lecture |
|---|---|---|
| `GET /canvas/api/v1/` | **401** `AUTH_REQUIRED`, `source: zabgate.http` | Route routée, gardée par auth |
| `GET /canvas/api/v1/scenes` | **401** | Idem |
| `GET /canvas/api/v1/scene-assets` | **401** | Idem |
| `GET /canvas/api/v1/scene-assets/000…0/bytes` (hash bidon) | **404** `RESOURCE_NOT_FOUND`, `detail: Asset not found`, `source: zabcanvas.http`, `route: /api/v1/scene-assets/{content_hash}/bytes` | Route **vivante et sémantique** : le backend Canvas répond sur le hash, pas un 404 de routage |

Le 404 du 5 octobre 2026 (preuve de qualification) n'est plus
reproductible : la route répond. **Reste :** une acquisition
authentifiée d'un vrai asset (bearer <redacted> + hash réel) — exige un
jeton et un asset existant, hors de portée ici. B5 ne sera fermé que
par cette preuve (ou par la même preuve via le runbook Prism §2).

## B6 — Parité Pulsar : matrice de rejets établie : REMPLI (branche Vision)

SEC-P0-11, `Anaïs-Recherche-sec-p0-11-anti-drop`
(Lumencast/lumencast-vision, tête `d41a3afa`, parent main `88464f73`) :
matrice v1.0.0, 28 lignes — **ACCEPTED 10, DEGRADED 4, REJECTED 8,
UNPROVEN 6** — + anti-drop `{nodeId, field, reason}` testé 43/43 +
gate on-air de référence. Honnêteté : colonne Vision mesurée,
colonnes Pulsar = classification par lecture du code (pas d'exécution
CEF possible ici). Restent : poster les 3 issues (textes prêts) et la
checklist PC Windows (matrice v1.1.0). Voir
`p0-2026-12-10/sec-p0-11-vision-pulsar-parite.md`.

## B7 — Parité pixel et bornes de performance par classe de scène : PARTIEL (inchangé)

Existant (cité, non rejoué ici) : qualification Solar 5 octobre 2026
(512 transactions, 137 puis 144 états/s, 60 images vérifiées),
oracle GPU natif Vision 40 comparaisons RGBA exactes, matrices pixel
(16 blends × 3 opacités, stroke, images). Manquant : bornes par
classe de scène (fixtures versionnées par classe, comparaison à
quatre voies), scanout mesuré. Exige le PC Windows (vrai GPU) —
rien de plus ne peut être prouvé dans cette VM.

## B8 — Runbook incident relu et rejoué une fois en conditions d'intégration Prism : PARTIEL (relu + répété en local, pas en conditions Prism)

**Relu :** `docs/runbooks/incident-render.md` (statut 2026-12-08,
`@zablab/solar` v3.0.1, qualification locale + intégration Prism,
pas de procédure on-air — il n'y en a pas encore) et
`docs/runbooks/prism-integration.md` (plan d'intégration, aucune
étape revendiquée faite). Aucune incohérence relevée à la relecture ;
la mention « route source Canvas 404 » du runbook incident est
désormais périmée (voir B5 : la route répond) — à mettre à jour au
merge, pas dans cette branche.

**Répété en local 2026-12-10 15:44 CET** (2 chemins du runbook,
conditions locales simulées — **pas** des conditions d'intégration
Prism, qui n'existent pas encore) :

1. **Hash mismatch → scène non présentée (runbook §2, fail-closed).**
   Copie de `public/vision/ui/mainpresenter.mjs`, 1 octet ajouté :
   SHA-256 recalculé `a2290cad…` ≠ pin `8d22a413…` → **REFUSÉ**,
   scène non présentée, incident à consigner. Chemin conforme.
2. **Route source Canvas 404 (runbook §2).** Requête anonyme sur hash
   inexistant → 404 `RESOURCE_NOT_FOUND` émis par `zabcanvas.http`
   avec la route nommée (voir B5) : le 404 est le refus attendu sur
   un locator broker-only, pas une absence d'artefacts — lecture du
   runbook confirmée par la réponse live.

**Reste pour fermer B8 :** le rejeu complet en conditions
d'intégration Prism (application Prism installée, cycle
lancement → mutation live → arrêt + reprise à froid, runbook
`prism-integration.md` §2) — exige Prism intégré, hors de portée.

## Décisions

### D-BASTION-1 — Archivage ZabRender vaut verrou : ACTÉ

**Faits (re-vérifiés live par API GitHub 2026-12-10) :**
`ZabLaboratory/zabrender` `archived: true`, branche par défaut `main`,
dernier push 2026-06-22 ; workflows `_selfhosted-probe`, `CI`,
`Deploy` tous **`state: active`** ; `Deploy` déclenché par
`push: branches: [main]` + `workflow_dispatch` ; dernier run
**2026-08-08** (`workflow_dispatch`, success), aucun run depuis
l'archivage (2026-12-08).

**Tranché :** l'archivage **est** le verrou. L'auto-déploiement n'est
pas désactivé, il est **dormant** — le désarchivage seul le réarmerait
(premier push sur `main` → déploiement automatique). Le statut
« archivé + Deploy actif dormant » est documenté comme tel, et non
comme « auto-déploiement désactivé ».

**Garde-fous (règle, pas du code) :** (1) ne jamais désarchiver sans
décision explicite de Mathias **et** clearance Bastion RC8 ; (2) si
désarchivage un jour : première action = désactiver le workflow
Deploy (ou retirer le déclencheur `push`) **avant** tout push ;
(3) ne pas modifier le repo archivé maintenant : il est en lecture
seule, et le modifier exigerait le désarchivage — c'est-à-dire
l'action même qui réarmerait le déploiement. La correction du
workflow attend donc RC8, comme le dit déjà AJU-P1-6.

### D-BASTION-2 — Release Solar par tag : VALIDÉE comme mécanisme, pas gelée

**Faits :** `Solar/.github/workflows/release.yml` (`state: active`)
automatise déjà la release par tag semver (`push: tags: v*.*.*` →
`npm ci` + lint + typecheck + architecture + `npm test` + build +
`check:bundle` + binaires natifs épinglés par digest vérifiés +
publication du tarball `solar-<tag>.tgz` + manifeste en GitHub
Release). Dernier tag `v3.0.1` (release publiée, tarball vérifié §B3).
Le mécanisme a été **restauré** en #26 (commit `7fd68de`) parce que
les hot-pushes manuels VPS ne laissaient aucune source de vérité
versionnée des artefacts `dist/` consommés par Orion et Prism.

**Tranché : VALIDER la release par tag, ne pas la geler.** Motifs :
(1) la release n'est pas un déploiement : elle publie un artefact
versionné et vérifié (gates + digests dans le workflow lui-même) ;
le déploiement/on-air reste interdit sans clearance Bastion, et la
consommation du tarball (Orion `deploy.yml`, vendoring Prism) reste
manuelle et vérifiée ; (2) geler reviendrait aux hot-pushes non
versionnés — exactement l'échec que #26 a corrigé — et détruirait
la seule chaîne de provenance vérifiable (B3 repose dessus) ;
(3) le workflow fait déjà tourner les gates B1/B3 à chaque tag.

**Conditions de la validation :** (a) un tag ne part que d'un
candidat qualifié (gates verts, B3 re-prouvé sur ce tag par la
procédure §B3) ; (b) aucun auto-déploiement du tarball publié tant
que la clearance B1–B8 n'est pas accordée ; (c) `release.yml`
inchangé par ce chantier ; (d) corriger le libellé `wire`
périmé (`LSDP-TCP/2.0-draft2`) dans le manifeste à la prochaine
release. Si Bastion veut un gel, c'est Bastion qui le tranche —
mais le gel casserait B3, pas l'inverse.

## Bilan B1–B8

| # | Statut |
|---|---|
| B1 | Rempli (mergé main `33a9ecc5`) |
| B2 | Rempli (branche : gate + test, 6/6 rejoué) |
| B3 | Rempli sur v3.0.1 publié ; à re-prouver sur le prochain tag |
| B4 | Manquant — exige Prism + broker + identité workload |
| B5 | Partiel fort — route vivante prouvée ; preuve authentifiée manquante |
| B6 | Rempli (branche Vision `d41a3afa`, matrice v1.0.0) |
| B7 | Partiel — exige PC Windows (vrai GPU) |
| B8 | Partiel — relu + répété en local ; rejeu Prism manquant |

**Clearance : non accordée par ce chantier.** Ce qui la bloque encore :
B4 (entier), B5 (preuve authentifiée), B7 (bornes par classe),
B8 (rejeu Prism), B3 (re-preuve sur le prochain candidat). Tant que la
clearance n'est pas accordée : qualification locale + intégration
Prism manuelle et vérifiée, pas d'auto-déploiement, pas d'on-air.
