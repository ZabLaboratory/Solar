# Solar — CLAUDE.md

## Statut

Dernière vérification **2026-12-08**. Package `@zablab/solar` **v3.0.1**.
Dernier commit lu en phase 1 : `1bbb975d` (2026-12-08, docs), dernier commit fonctionnel
2026-11-21 (PR #90). Statut : **actif, qualifié localement, pas encore
intégré à Prism.** Verdict de qualification locale (5 octobre 2026) :
`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` — prêt pour l'intégration Prism,
pas une preuve de production. Voir
[docs/development/maturity.md](docs/development/maturity.md) et le
[README](README.md) pour le statut complet, la place dans l'écosystème et
l'articulation Solar ↔ Vision : Solar est le client LSDP côté hôte, Vision
est le seul moteur de rendu — un seul chemin de rendu, pas deux moteurs.

## Runtime courant

Solar est le client LSDP côté hôte de la plateforme de broadcast Zab. LSDP
natif fournit l'identité de scène faisant autorité et l'état feuille
mutable. Solar demande la révision de scène exacte par identifiant à
ZabCanvas et présente son archive LSMLZ avec Lumencast Vision. Les
mutations reçues sont appliquées par Solar et rendues par Vision
indépendamment de leur producteur. Aucune requête Orion ni retour
producteur n'est requis, et les observations locales de mutation ne
contiennent aucune projection producteur. La coordination explicite de la
sélection de scène a son propre contrat.

Le `nativeLSDP: { url, resource, selector? }` requis lit une ressource LSML
complète depuis le vrai serveur Rust Lumencast via sa binding WebSocket
draft2. Solar garde la source / les assets d'origine et le manifeste Blue
épinglés, applique les changements de défaut plats dans Vision, et ne
reconstruit les variantes structurelles qu'en mémoire. Le harnais local
`native:start` n'écrit ni config ni LSML muté. `src/server/` est l'hôte de
réception produit, exporté comme `@zablab/solar/server`. Un hôte Node /
Electron-main lance une instance pour les ressources Solar / Orion
déclarées, attend les lectures de capacité / ressource, et possède
l'arrêt / la réinitialisation de session. Prism doit câbler ce cycle de vie
dans son intégration. Le harnais local utilise ce même hôte. Le LSML
complet utilise la route de diff d'état existante de Rust.

Il y a un seul renderer pour le broadcast, le contrôle et les abonnements
de test. Solar ne compile pas de programmes Blue, ne fetch ni ne rend de
bundle de scène compilé, et ne retient pas d'arbre de scène React. Un
changement de scène est une transition d'état LSDP : Solar charge la
version épinglée par le snapshot entrant, applique les mutations en file,
puis présente la nouvelle scène Vision.

L'API publique est `mount()` plus les types. `MountOptions.sceneSourceProvider`
est requis. `createCanvasSceneSourceProvider()` est le provider ZabCanvas
en ligne ; `createCachedSceneSourceProvider()` enveloppe cette frontière
avec un store local vérifié. La synchronisation au démarrage applicatif
reste possédée par l'hôte.

## Blue et préparation locale de scène

Chaque livraison ZabCanvas inclut les déclarations Blue, le record de
validation, la fermeture de binding et le résultat de readiness épinglés à
la révision source exacte. Solar retient ce manifeste à côté de la source
active et dans des capsules vérifiées de cache immuable scène / Blue.
L'exécution Blue reste possédée par le serveur ; ses changements de scène
arrivent par mutations LSDP. Solar n'exécute pas Blue localement.

Le provider en ligne fetch les scènes depuis ZabCanvas. Le provider en
cache optionnel ne retient que des révisions exactes immuables et des
manifestes Blue offline complets ; `FileSceneSourceStore` publie les
capsules une fois et refuse les octets conflictuels. L'hôte navigateur
servi utilise l'acquisition directe et ne synchronise pas le catalogue ni
n'utilise IndexedDB. La synchronisation locale de source appartient au
launcher applicatif. Les consommateurs Node fournissent un répertoire
spécifique au compte et une politique de rétention. Voir
[docs/development/source-cache.md](docs/development/source-cache.md).
**Ne pas retirer le manifeste Blue de `SceneSourceDelivery` : le LSML seul
ne décrit pas chaque dépendance Blue validée nécessaire à la préparation
offline.**

## Caméras et média live

Vision rapporte les descripteurs de média live pendant le chargement LSMLZ.
Solar résout les références caméra, écran, fenêtre et application locales
via la carte de capture hôte, et rejoint les rooms caméra distantes via le
peer viewer receive-only. Solar ajuste chaque frame vidéo à la texture
déclarée par Vision et l'upload comme `ImageBitmap`. La disponibilité de
capture n'est pas restreinte par le mode Solar ; les sources manquantes ou
refusées restent transparentes et rapportent des erreurs récupérables.

`@lumencast/runtime` n'est conservé que pour son entrée viewer WebRTC
receive-only. Le renderer de scène compilé est exclu des deux builds Solar.

## Propriété de la source

Voir [ARCHITECTURE.md](ARCHITECTURE.md) pour la carte complète. Points
d'entrée à retenir : `src/engine/vision-presenter.ts` (cycle de vie canvas
Vision), `src/engine/native-lsdp-runtime.ts` (snapshots natifs, épingles,
réception atomique), `src/engine/frame-patches.ts` (coalescing scalaire),
`src/engine/vision-frames.ts` (une soumission état / média en vol),
`src/internal/native-tree.ts` (Merkle draft2),
`src/internal/native-state.ts` (opérations atomiques),
`src/engine/live-media.ts` (média live), `src/scenes/` (provider source),
`src/sources/` (capture), `src/host-entry.ts` (hôte standalone),
`src/server/` (vérification binaire natif, cycle de vie récepteur).

L'ancien renderer React, le chemin bundle compilé, l'atlas / overlay et le
sideband de prévisualisation éditable sont supprimés. Les fichiers ADR et
les entrées de changelog historiques consignent le design précédent et ne
sont pas des instructions de runtime courantes.

## Validation

```bash
npm run lint
npm run typecheck
npm run check:architecture
npm run check:native-client
npm test
npm run build
npm run check:bundle
```

Ces vérifications prouvent le code local et la construction des artefacts.
Elles ne prouvent pas l'accès authentifié au ZabCanvas de production, la
permission caméra physique, la composition CEF Pulsar ou le déploiement.

## Découverte

Utiliser `npm run code:read -- <path-or-symbol>` et
`npm run code:find -- <query>`. L'index généré est
[docs/development/code-map.md](docs/development/code-map.md) ; les outils
actifs de maintenance / qualification et l'historique conservé ont une
propriété explicite dans [scripts/README.md](scripts/README.md).
`npm run check:architecture` vérifie la portée module / export /
dépendance, l'index dérivé, la documentation locale et les tailles de
fichiers.
