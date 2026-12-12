# Solar — Architecture

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1,
> dernier commit lu en phase 1 : `1bbb975d` (2026-12-08, docs), dernier commit
> fonctionnel 2026-11-21 (PR #90). Actif, qualifié localement
> (`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION`, 5 octobre 2026), pas encore
> intégré à Prism. Solar est le client LSDP côté hôte ; Retina, porteur
> PC/desktop de Vision (chapeau maître du rendu LSML, décision 2026-12-11),
> est le seul moteur de rendu de ce chemin — un seul chemin de rendu, pas
> deux moteurs. Iris est le porteur mobile Android de Vision (dans
> `lumencast-vision`) ; il est hors du chemin Solar.

## Principe

Solar est un renderer avec trois frontières d'entrée : l'API ESM `mount()`,
l'hôte navigateur standalone, et l'hôte de réception Node. Program et
Preview souscrivent à des ressources natives différentes ; elles ont des
instances de renderer indépendantes et peuvent partager les adaptateurs
immuables source / cache / capture. L'identité de scène vient du document
natif, jamais d'un sélecteur de scène d'URL obsolète.

```mermaid
flowchart LR
  Canvas[ZabCanvas source + assets + Blue manifest] --> Scenes[scenes: exact immutable source/cache]
  Host[Node/Electron application host] --> Server[server: one native receiver process]
  Server --> Native[internal: atomic state + native worker]
  Scenes --> Runtime[engine: lifecycle + coordinated presentation]
  Native --> Runtime
  Captures[sources + peer-viewer: local/remote capture] --> Runtime
  Runtime --> Retina[Retina (Vision PC): LSML + GPU]
  Retina --> Front[complete front canvas for CEF]
```

## Responsabilités et frontières d'extension

| Responsabilité | Propriétaire / règle d'extension |
|---|---|
| API publique `mount()` / options et configuration hôte | `src/index.ts`, `src/types/index.ts`, `src/mount.ts`, entrées HTML. La sélection de test utilise `nativeLSDP.selector` ; les options `scene` / `testSession` supprimées n'avaient pas de consommateur. |
| Source immuable, épingles révision / asset / Blue, cache borné | `src/scenes/`. Étendre `SceneSourceProvider` / `SceneSourceStore` ; les variantes live n'entrent jamais dans le cache immuable. |
| Checksums natifs, intégrité Merkle, opérations atomiques | `src/internal/`. Partager les primitives normatives entre navigateur et Node ; garder intacts les octets de transport et les vérifications d'intégrité. |
| Machine à états du renderer, coalescing, média, animations, compensation | `src/engine/`. Ajouter le comportement de présentation chez son propriétaire existant ; les commandes ordonnées drainent les frames scalaires. |
| Mapping de capture et rooms / slots receive-only | `src/sources/`, `src/peer-viewer/`. Ajouter un adaptateur hôte, préserver la propriété stream / bitmap et les slots explicitement vides. |
| Processus récepteur, ressources, readiness, récupération enfant | `src/server/`. L'application possède démarrage / arrêt ; le code navigateur ne crée jamais de daemon. |
| Compatibilité amont, installation uniquement | `scripts/peer-viewer/`. Seuls les modules WebRTC consommés peuvent être patchés ; aucune correction de renderer legacy. |
| Build / découverte / qualification | `scripts/`. Les outils courants ont des propriétaires ; les générateurs spécifiques à une phase restent avec les preuves historiques. |

Les racines de lifecycle gardent ensemble l'état lié et la propriété des
callbacks : les découper par nombre de lignes obscurcirait génération,
annulation et compensation. Chaque fichier manuscrit reste dans la politique
de 1000 lignes ; les lockfiles / colles WASM générées ont des exceptions
individuelles. Aucun tiroir d'utilitaires générique ni renderer alternatif
n'est conservé. Le formatage exclut cartes générées, lockfiles, preuves
historiques et fichiers runtime amont épinglés par octet via
`.prettierignore` ; leurs générateurs dédiés et vérifications d'épingle
restent l'autorité.

## Ce qui n'appartient pas à Solar

La validation Blue appartient à ZabCanvas et l'exécution à Orion. Solar
vérifie l'identité source, l'intégrité du manifeste, l'état de transport et
les reçus d'exécution / présentation ; il ne décide pas si le résultat
métier d'une Blue est vrai. Le démarrage applicatif, le provisionnement de
capacités, le renouvellement de credentials et la politique de stockage
durable par compte restent des responsabilités de l'hôte.

L'application des mutations et le rendu commencent à la frontière de
réception LSDP native. Solar vérifie / applique l'état reçu et Retina le
présente sans lire l'état de contrôle producteur ni attendre Orion. Les
événements de mutation portent l'identité native et la progression de
présentation, sans projections producteur. La coordination explicite de la
sélection de scène est séparée de ce contrat.

## Propriété du code (vérifié 2026-12-08, CLAUDE.md)

- `src/engine/vision-presenter.ts` — cycle de vie du canvas Retina
  (identifiants `vision-*` inchangés),
  patches, redimensionnement, appels de texture live.
- `src/engine/native-lsdp-runtime.ts` — snapshots de ressources natives,
  abonnements épinglés par hash, projection génération / session exacte,
  épingles source / Blue, réception d'état atomique, reçus de présentation
  séparés après soumission de frame.
- `src/engine/frame-patches.ts` — coalescing scalaire et reçus de
  présentation couvrants ; commandes et structure gardent leur exécution
  ordonnée.
- `src/engine/vision-frames.ts` — une seule soumission état / média en vol
  via MessageChannel. Le presenter stage les pixels caméra dans sa file
  Rust / WASM sérialisée avant la même soumission.
- `src/internal/native-tree.ts` — hachage Merkle draft2, vérifié contre les
  vecteurs amont épinglés par octet et le vrai serveur natif.
- `src/internal/native-state.ts` — application d'opérations atomiques
  immuables et intégrité incrémentale, navigateur et abonnements de
  réception.
- `src/engine/live-media.ts` — abonnements média live locaux / distants,
  pools de capture caméra, upload de frames, nettoyage des textures et
  des streams.
- `src/scenes/` — contrat de provider source, acquisition ZabCanvas,
  vérifications contenu / version, intégrité du manifeste Blue.
- `src/sources/` — résolution de capture hôte et accès aux peer streams
  distants.
- `src/host-entry.ts` — parsing URL / config de l'hôte standalone. Ne lit
  aucune identité de scène dans la configuration ; le snapshot LSDP fait
  autorité.
- `scripts/native-lsdp-local.mjs`, `scripts/native-lsdp-tools.mjs` —
  processus Rust local éphémère, serving d'archive en lecture seule,
  endpoint de mutation ; voir `docs/development/native-lsdp.md`.
- `src/server/` — vérification du binaire natif, cycle de vie du processus
  récepteur, ressources déclarées, livraison de diff d'état natif,
  livraison d'opérations, sondes.

## Validation

`npm run check:architecture`, `npm run test:architecture`, lint / types /
tests unitaires, build / layout / bundle / épingles natives, et le driver
installé / CEF pertinent. L'audit de maintenance du 5 octobre 2026
(`evidence/local-20261005-solar-audit/`) consigne les suppressions, les
contrats publics conservés, les hashes de compatibilité d'installation et
les vérifications de documentation courantes. Son périmètre est Solar
local ; la preuve CEF reste attachée à ses octets de renderer qualifiés.

Les ADR historiques consignent une implémentation antérieure ; elles ne
sont pas le contrat opérationnel courant. Voir
[docs/adr/ADR-002-solar-vision-single-render-path.md](docs/adr/ADR-002-solar-vision-single-render-path.md)
et [docs/adr/ADR-003-lsdp-tcp-only.md](docs/adr/ADR-003-lsdp-tcp-only.md)
pour les décisions courantes.
