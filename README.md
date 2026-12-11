# Solar

**Client LSDP côté hôte pour les scènes versionnées — Prism preview, contrôle on-air et sources navigateur CEF de Pulsar. Retina, porteur PC/desktop de Vision (chapeau maître du rendu LSML), est le seul moteur de rendu de ce chemin ; Solar l'héberge.**

> **Nommage (décision 2026-12-11) :** **Vision** est le chapeau maître du
> rendu LSML. Son porteur PC/desktop — celui que Solar héberge, présenté
> jusqu'ici simplement comme « Vision » — s'appelle **Retina**. Son porteur
> mobile Android, base pour construire d'autres apps, s'appelle **Iris**
> (dans [Lumencast/lumencast-vision](https://github.com/Lumencast/lumencast-vision)).
> Les identifiants techniques existants (`public/vision/`,
> `presentation=vision`, noms de fichiers et de contrats) sont inchangés
> tant qu'ils n'ont pas été renommés dans le code.

## Statut

- **Dernière vérification : 2026-12-08.**
- Package `@zablab/solar` **v3.0.1**, privé (`"private": true`), Node `>= 22`.
- Dernier commit lu en phase 1 : `1bbb975d` (2026-12-08, corrections de documentation [Anaïs]).
  Dernier commit fonctionnel : 2026-11-21, PR #90, « Integrate verified native scene presentation and Vision provenance ».
- Statut : **actif, qualifié localement, pas encore intégré à Prism.**
- Verdict de qualification locale (5 octobre 2026) : `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` — prêt pour l'intégration Prism, **pas une preuve de production**. Voir [docs/development/maturity.md](docs/development/maturity.md).
- Issues ouvertes : **1** — [#5](https://github.com/ZabLaboratory/Solar/issues/5), `chore(ci)`, priorité basse, ouverte depuis 2026-06-04.
- 0 star / 0 fork. Mainteneur visible : un seul auteur (ClodoCapeo).

## Ce que c'est

Solar est le client LSDP côté hôte de la plateforme Zab. Le serveur LSDP natif
fournit l'identité de scène faisant autorité (`scene_version` = hash de la
révision publiée) et l'état feuille en direct ; Solar récupère la révision
LSMLZ **exacte** correspondante auprès de ZabCanvas, avec son manifeste Blue
épinglé, et la monte dans Retina. Un changement de scène est une transition
d'état LSDP, pas un re-rendu compilé.

Une fois la mutation reçue sur LSDP, Solar la vérifie et l'applique, puis
Retina la rend. Ce contrat de mutation est indépendant de son producteur :
aucune requête Orion, aucun accusé producteur, aucune projection `x-orion`
n'est requise. Les événements de réception et de présentation de Solar
identifient la transaction et l'état natifs ; ils ne portent pas de
projections producteur. La coordination de la sélection de scène est un
contrat séparé.

## Ce que ce n'est pas

- **Pas un second moteur de rendu.** Retina (porteur PC/desktop de
  Vision) est le seul moteur de ce chemin ; Solar l'héberge. Il n'y a
  qu'un seul chemin de rendu côté PC.
- Solar ne compile pas Blue, ne demande ni ne rend de bundle de scène
  compilé, et ne retient pas d'arbre React. L'ancien renderer React, le
  chemin bundle compilé, l'atlas/overlay et le sideband de prévisualisation
  éditable sont supprimés.
- Solar n'exécute pas Blue. L'exécution Blue reste sur son chemin serveur
  validé (Orion) ; les déclarations et la validation Blue arrivent avec le
  manifeste source de ZabCanvas, et les mutations LSML arrivent via LSDP.
- Solar n'est pas standalone : il dépend du serveur LSDP natif (Rust) et de
  ZabCanvas pour l'acquisition exacte de la source.
- Solar n'est pas en production : l'intégration Prism reste à faire.

## Place dans l'écosystème

```
Figma (lumencast-figma) → LSML / LSMLZ
  → ZabCanvas (authoring, révisions, capsules signées, bundles LSMLZ)
  → Orion (exécute Blue, publie les mutations LSML sur LSDP natif)
  → Solar (client LSDP côté hôte, récupère la révision LSMLZ exacte par scene_version)
  → Vision — Retina, porteur PC/desktop (parse LSML/LSMLZ, scène retained, rendu GPU)
     (Iris, porteur mobile Android de Vision, est l'autre porteur ; hors chemin Solar)
  → canvas frontal complet pour CEF / Prism preview / Pulsar on-air
```

| Composant | Rôle | Ce qu'il ne fait pas |
|---|---|---|
| ZabCanvas | Source : authoring, révisions, capsules signées, LSMLZ | Ne rend pas, n'exécute pas Blue |
| Orion | Exécute Blue, publie les mutations LSML sur LSDP | Ne rend pas |
| **Solar** | Client LSDP hôte, acquisition source épinglée, capture locale, peer streams receive-only, textures caméra | Ne rend pas, ne compile pas Blue, n'exécute pas Blue |
| Vision / Retina | Vision = chapeau du rendu LSML ; Retina = son porteur PC/desktop, seul moteur de ce chemin : parse LSML/LSMLZ, scène retained, layout, GPU | Ne fetch pas, ne parle pas LSDP, n'exécute pas Blue |
| Vision / Iris | Porteur mobile Android de Vision, base pour construire d'autres apps (dans `lumencast-vision`) | Hors chemin Solar / Prism / Pulsar décrit ici |
| Prism | Station de contrôle, cible d'intégration de Solar | — |
| Pulsar | Diffusion headless OBS, consommateur CEF du canvas frontal | Rejette encore surfaces / masques / blends non supportés |

## Version

| Élément | Version vérifiée 2026-12-08 |
|---|---|
| `@zablab/solar` | **3.0.1** (`package.json`) |
| Node | `>= 22.0.0` |
| `@lumencast/protocol`, `@lumencast/canonical`, `@lumencast/runtime` | 0.18.2 |
| Retina (assets JS/WASM épinglés, identifiants `vision` inchangés) | révision source signée, SHA-256 dans `public/vision/vision-assets.json` |
| Wire LSDP | **LSDP-TCP/2.0-draft2** (serveur natif Rust), pas LSDP/1 WebSocket JSON |

Attention : Solar parle LSDP-TCP/2.0-draft2, alors que la spec publiée
Lumencast est LSDP/1 (WebSocket JSON). Ce sont deux wires incompatibles qui
partagent le nom LSDP. Aucun adaptateur LSDP/1 ↔ LSDP-TCP/2.0 n'est livré.
Voir [docs/adr/ADR-003-lsdp-tcp-only.md](docs/adr/ADR-003-lsdp-tcp-only.md)
et le work item P0 correspondant dans [WORK-ITEMS.md](WORK-ITEMS.md).

## Stack

TypeScript strict, Vite 6, Vitest 4, ESLint 9, Prettier. Cinq tsconfigs
(lib / host / serveur / tests / node). Dépendances directes : `@lumencast/*`
0.18.2, `@noble/hashes` 1.8.0, `fast-json-patch` 3.1.1, `fflate` 0.8.3.
`@lumencast/runtime` n'est conservé que pour son entrée viewer WebRTC
receive-only ; son renderer de scène compilé est exclu des deux builds Solar.

Trois frontières d'entrée : API ESM `mount()`, hôte navigateur standalone
(`host.html`), hôte de réception Node (`@zablab/solar/server`, Node 22+ /
Electron-main). Le navigateur ne crée jamais de processus ; l'hôte
applicatif possède l'instance unique du serveur natif et fournit TCP vers
Orion et WebSocket vers Solar.

## API publique

```ts
import { createCanvasSceneSourceProvider, mount } from "@zablab/solar";

const handle = mount({
  target: document.getElementById("scene")!,
  nativeLSDP: { url: "ws://127.0.0.1:4007/lsdp", resource: "solar/program" },
  token: showToken,
  mode: "broadcast",
  sceneSourceProvider: createCanvasSceneSourceProvider({
    apiUrl: "https://zabgate.cyell.dev/canvas/api/v1",
    token: canvasToken,
  }),
});

handle.setToken(rotatedShowToken);
handle.disconnect();
```

Le provider source demande par identifiant de scène, épingle chaque fetch
au `scene_version` LSDP, vérifie l'identité et les hashes de la réponse, et
transporte le manifeste Blue de la révision à côté des octets LSMLZ.
`createCachedSceneSourceProvider` et `FileSceneSourceStore` préservent les
sources / assets / fermetures Blue immuables vérifiés à travers la même
frontière quand l'hôte applicatif les fournit. L'hôte standalone Solar
acquiert la scène sélectionnée directement et ne fait ni synchronisation de
catalogue ni préchargement de scènes inactives. La synchronisation au
lancement et le stockage local source par compte restent une tâche
d'intégration. Voir [docs/development/source-cache.md](docs/development/source-cache.md).

L'hôte servi ne tient son identité de scène que de LSDP. Un hôte d'embedding
de confiance pose `globalThis.__SOLAR_CONFIG__ = { nativeLSDP, canvasApiUrl,
canvasToken }` avant de charger Solar. L'API Canvas par défaut est
`/canvas/api/v1` de ZabGate ; sans token Canvas configuré, Solar réutilise
le token du show. Program et Preview utilisent des ressources distinctes,
stables par rôle. Un hôte de lane physique de confiance peut aussi poser
`nativeComposition` / `nativeCompositionLSDP` (`solar/composition`, graphe
`A` | `B`) : c'est un contrat de planification / publication, pas une
affirmation de rendu natif Solar-band terminé — le consommateur Pulsar
actuel rejette encore les contenus surface, masque et blend non supportés.

## Contrats

- **Contrat hôte Solar ↔ Vision** : [docs/contracts/solar-vision-host-contract-v1.md](docs/contracts/solar-vision-host-contract-v1.md) —
  acquisition épinglée par `scene_version`, assets Vision SHA-256,
  reçus de présentation, pas de bundle compilé.
- **Contrat LSDP natif** : [docs/contracts/lsdp-native-contract.md](docs/contracts/lsdp-native-contract.md) —
  LSDP-TCP/2.0-draft2, snapshot fragmenté, abonnement au hash Merkle,
  application atomique `lsdp.apply/1`, reçus natifs.
- **Source et capsule Blue indissociables** : la source LSML conserve son
  adresse `scene_version` ; programme Blue, `artifact_set_digest` et
  révision signée ont leurs propres identités ; `x-orion-artifact-set`
  transporte l'ensemble admis dans le document natif.
- **Cache immuable** : seules les sources / assets / déclarations /
  programmes immuables et la sélection désirée sont conservés. Les
  opérations LSDP live, résultats Blue et observations restent en RAM ;
  après perte du parent, les derniers résultats dynamiques sont abandonnés.
- **Reprise** : un snapshot périmé pendant la préparation du rendu est
  relu (quatre tentatives bornées, vérifications de hash intactes) ; une
  transaction d'issue incertaine n'est pas réémise sous une nouvelle identité.
- **Caméras** : les feuilles caméra appartiennent à Solar et restent hors
  des bindings Vision. Une libération explicite de slot reste vide pendant
  les changements de roster.

## Risques connus

- Qualification **locale uniquement** (5 octobre 2026) : 512 transactions
  distinctes cadencées sur 2500 ms, 137 puis 144 états distincts / s, 60
  images / 60 valeurs de compteur vérifiées image par image, ~191–192 tests
  unitaires. Cela ne prouve ni l'accès authentifié en production, ni le
  comportement caméra physique, ni la composition Pulsar, ni le déploiement.
- **Pulsar rejette encore les contenus surface, masque et blend non
  supportés — la parité Vision → Pulsar n'est pas établie.**
- Le checkpoint Vision dit explicitement : pas de preuve de parité pixel
  universelle avec Solar, pas de borne dure 10 ms pour toutes les scènes,
  scanout physique non mesuré.
- **La route source du Canvas déployé répondait 404** dans la preuve de
  qualification ; le flux mTLS / delegation broker n'a pas été exercé.
- Synchronisation au lancement et stockage local source par compte :
  tâches d'intégration restantes (Prism).
- Caméra qualifiée en WebRTC local ; WAN / TURN et release Linux hors des
  preuves Windows. La stabilité longue durée Pulsar est acceptée par
  l'utilisateur, pas prouvée ici.
- Les bundles Solar vendus dans Prism (v0.2.9–12) sont périmés — voir
  Prism #784. Solar ne doit être consommé que par manifeste / paquet
  vérifié, jamais par bundle vendu périmé.
- Bus factor 1 : un seul auteur visible sur tout l'écosystème.

## Développement et vérifications

```bash
npm ci
npm run dev
npm run lint
npm run typecheck
npm run check:architecture
npm test
npm run build
npm run check:bundle
```

`npm run build` émet l'API ESM publique et une page hôte autonome pour le
serving statique Orion et Pulsar CEF. `npm run check:layout` rejette les
assets Vision dupliqués, manquants ou modifiés, et toute collision quand
l'hôte est promu racine runtime installée. Les quatre fichiers moteur / hôte
sont épinglés SHA-256 dans `public/vision/vision-assets.json`. Après un
changement du code Rust Vision ou du presenter, régénérer les assets
checkés-in depuis la source `lumencast-vision` configurée, puis lancer
`npm run check:bundle`.

Ces vérifications prouvent le code local et la construction des artefacts.
Elles ne prouvent pas l'accès authentifié au ZabCanvas de production, la
permission caméra physique, la composition CEF Pulsar ou le déploiement.

## Docs

- [Maturité locale et preuves](docs/development/maturity.md)
- [Architecture et index du code courant](docs/development/architecture.md)
- [Code, symboles et consommateurs](docs/development/code-map.md)
- [Qualification native, CEF et paquet installé](docs/runbooks/qualification.md)
- [Intégration Prism](docs/runbooks/prism-integration.md)
- [Incident rendu](docs/runbooks/incident-render.md)
- [Maintenance et outils de qualification](scripts/README.md)
- [Proposition Solar / Vision (sécurité, preuve de rendu, intégration Prism)](PROPOSITION-SOLAR-VISION.md)
- [Work items vers 20/20](WORK-ITEMS.md)
- [Reste à faire](docs/RESTE-A-FAIRE.md)

`npm run code:map` régénère l'index dérivé ; `npm run code:check` rejette
le drift. `npm run code:read -- <path-or-symbol>` et
`npm run code:find -- <query>` inspectent le graphe source courant.
`npm run check:architecture` vérifie aussi la documentation locale active
et les commandes nommées. Les ADR historiques et les preuves décrivent
leur propre candidat, pas le runtime courant.

## Issues ouvertes

- [#5](https://github.com/ZabLaboratory/Solar/issues/5) — chore(ci) : découpler
  check-bundle-size des noms de chunks `@lumencast/runtime` (basse priorité,
  ouverte depuis 2026-06-04).

## Repos liés

- [Lumencast/lumencast-vision](https://github.com/Lumencast/lumencast-vision) — Vision, chapeau du rendu LSML : Retina (porteur PC/desktop, Rust GPU retained) que Solar héberge, et Iris (porteur mobile Android)
- [Lumencast/lumencast-protocol](https://github.com/Lumencast/lumencast-protocol) — spécifications LSDP/1 et LSML
- [Lumencast/lumencast-lsdp-native](https://github.com/Lumencast/lumencast-lsdp-native) — serveur LSDP natif (LSDP-TCP/2.0-draft2) auquel Solar se connecte
- [ZabLaboratory/Orion](https://github.com/ZabLaboratory/Orion) — runtime de show, exécute Blue et publie LSML sur LSDP
- [ZabLaboratory/ZabCanvas](https://github.com/ZabLaboratory/ZabCanvas) — authoring de scènes, révisions et bundles LSMLZ
- [ZabLaboratory/Prism](https://github.com/ZabLaboratory/Prism) — station de contrôle, cible d'intégration de Solar
- [ZabLaboratory/Pulsar](https://github.com/ZabLaboratory/Pulsar) — diffusion headless OBS, consommateur CEF du canvas frontal de Solar
- [ZabLaboratory/Blue](https://github.com/ZabLaboratory/Blue) — moteur de blueprints dont Orion exécute les programmes
