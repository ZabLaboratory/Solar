# Solar — Architecture (développement)

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1,
> dernier commit lu `1bbb975d` (2026-12-08, docs), dernier commit
> fonctionnel 2026-11-21 (PR #90). Actif, qualifié localement
> (`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION`, 5 octobre 2026), pas encore
> intégré à Prism. Solar est le client LSDP côté hôte ; Vision est le seul
> moteur de rendu — un seul chemin de rendu, pas deux moteurs. Voir le
> [README](../../README.md).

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
  Runtime --> Vision[Vision: LSML + GPU]
  Vision --> Front[complete front canvas for CEF]
```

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

La validation Blue appartient à ZabCanvas et l'exécution à Orion. Solar
vérifie l'identité source, l'intégrité du manifeste, l'état de transport et
les reçus d'exécution / présentation ; il ne décide pas si le résultat
métier d'une Blue est vrai. Le démarrage applicatif, le provisionnement de
capacités, le renouvellement de credentials et la politique de stockage
durable par compte restent des responsabilités de l'hôte.

L'application des mutations et le rendu commencent à la frontière de
réception LSDP native. Solar vérifie / applique l'état reçu et Vision le
présente sans lire l'état de contrôle producteur ni attendre Orion. Les
événements de mutation portent l'identité native et la progression de
présentation, sans projections producteur. La coordination explicite de la
sélection de scène est séparée de ce contrat.

La carte de code générée ([code-map.md](code-map.md)) couvre chaque fichier
source, symboles, imports / dépendances, consommateurs produit, propriétaire
le plus proche et tests directs. Interroger le graphe live avec
`npm run code:read -- <path-or-symbol>` / `npm run code:find -- <query>` ;
régénérer avec `npm run code:map`. L'usage statique est vérifié séparément
des source maps émises, des épingles par octet, des contrats unitaires, du
packaging installé et des preuves CEF réelles.

Validation : `npm run check:architecture`, `npm run test:architecture`,
lint / types / tests unitaires, build / layout / bundle / épingles natives
et le driver installé / CEF pertinent. L'audit de maintenance du 5 octobre
2026 (`evidence/local-20261005-solar-audit/forge/20261005T184644Z-audit.md`)
consigne les suppressions, les contrats publics conservés, les hashes de
compatibilité d'installation et les vérifications de documentation
courantes. Son périmètre est Solar local ; la preuve CEF reste attachée à
ses octets de renderer qualifiés.
