# Solar — émetteur de hints de scène pour Pulsar

Module neuf, branche `Anaïs-Recherche-pulsar-roi-solar` (ZabLaboratory/Solar,
depuis main `c71eab93`). Voir l'interface exacte dans la branche Pulsar :
`docs/encoder-bench/phase3/roi-solar/SOLAR-EMITTER-INTERFACE.md`.

## Fichiers

- `src/engine/scene-hints-emitter.ts` — construction pure du hint
  (`buildSceneHint`) + client obs-websocket v5 minimal (`SceneHintsEmitter`,
  `BrowserWebSocketTransport`, `webCryptoSha256Base64`). Aucun import Solar :
  le module prend des rectangles déjà classés et une URL.
- `src/engine/scene-hints-resolver.ts` — **phase 5** : résolution des
  rectangles changés depuis les deltas LSDP (`resolveChangedRects`) et
  classification texte / fond (`isSceneCut`). Voir le § « Résolution »
  ci-dessous.
- `tests/unit/scene-hints-emitter.test.ts` — tests vitest (couverture visée
  100 %, seuil du repo).
- `tests/unit/scene-hints-resolver.test.ts` — **phase 5** : tests du
  résolveur (marche de mise en page, appariement, classification, bornage,
  déduplication).

## Usage (câblé, phase 5)

```ts
// MountOptions — opt-in, lane Program seulement (décision de l'hôte) :
mountSolar({
  // …
  sceneHints: {
    pulsarWebSocketUrl: "ws://127.0.0.1:4455", // obs-websocket Pulsar, fourni par l'hôte
    pulsarWebSocketPassword: "<mot de passe obs-websocket, jamais en dur>", // facultatif si Pulsar n'en exige pas
    heartbeatMs: 250, // défaut 250
  },
});
```

`NativeLsdpRuntime` crée l'émetteur au montage, le démarre dans `start()`,
l'arrête dans `disconnect()`, et l'appelle à chaque changement LSDP accepté
(chemin scalaire rapide et chemin complet). Sans `sceneHints`, le runtime se
comporte exactement comme avant (aucun émetteur créé). Toute erreur de
l'émetteur est rapportée via `onError` (`SCENE_HINTS_FAILED`, récupérable)
et ne fait jamais échouer le runtime.

Règles : max 16 régions (fond plein cadre −0,1 + 15 changées max, +0,1 par
défaut), côtés ≥ 16 px (sinon rect abandonné), heartbeat 250 ms (TTL Pulsar
500 ms), fail-open total (aucune erreur ne remonte dans le runtime Solar).

## Résolution des rectangles (phase 5)

`resolveChangedRects(opérations, projection, document, documentPrécédent)`
convertit un delta LSDP en `ChangedRect[]` :

- **Les rectangles viennent du document LSML** (marche de mise en page :
  `frame` absolu, `stack` directionnel avec `gap`, `repeat` instancié —
  voir l'en-tête du module pour les règles exactes). Ils ne sont **pas**
  lus dans la projection : c'est une correction de l'interface phase 3
  (§4.5), qui supposait un appariement `ownerPath` ↔ chemin JSON-patch —
  `ownerPath` est une chaîne d'identifiants Vision
  (`prism.native-composition.root.v1`, `vision.owner.<nodeId>`), jamais des
  segments LSML, et le reçu Vision ne porte aucun identifiant de nœud LSML.
  La projection ne sert qu'à borner les rectangles à son viewport.
- **Fail-open strict** : un rectangle n'est émis que si sa position est
  prouvable. Sinon, l'opération retombe sur le rectangle du plus proche
  ancêtre plaçable, ou ne produit rien (le hint part avec le fond seul).
  En particulier, les lignes d'un `repeat` imbriqué dans un `frame` ne
  sont pas placées (règle de mise en page inconnue) — une limitation connue,
  pas un bug : il faudrait que Vision publie les identifiants LSML dans son
  reçu de composition, ou que la règle soit confirmée dans le code Vision.
- **Classification** : `text` si le nœud est un nœud texte, ou si l'aire de
  texte de ses descendants couvre plus de la moitié de son rectangle
  (« bbox texte dominante ») ; sinon `background`. La priorité reste +0,1
  pour tout rectangle changé (il a changé, il lui faut les bits).
- **`cut`** : vrai quand le rendu ouvre une nouvelle scène visible
  (`rendering === "document"` ou `"coordinated"`). Le Take réel reste la
  seule source de vérité des coupes côté Pulsar.

## Points ouverts de la phase 3 — décisions (phase 5)

1. **Qui fournit URL + mot de passe ?** L'hôte (Prism / application Solar),
   via `MountOptions.sceneHints`. Solar ne les connaît pas autrement, ne les
   met jamais en dur et ne les commite jamais. Le mot de passe obs-websocket
   de Pulsar doit être configuré côté Pulsar et distribué à l'hôte par le
   canal de secrets de l'installation (hors repo).
2. **Rects sans projection native** : résolus depuis la géométrie LSML (voir
   ci-dessus). La projection n'est plus requise pour placer les rectangles.
3. **Classification** : implémentée (texte / bbox texte dominante / fond).
4. **Lanes A/B** : l'option `sceneHints` n'est renseignée que sur l'hôte de
   la lane Program — c'est une décision de l'hôte, Solar ne connaît pas le
   rôle Program/Preview (seulement le slot physique A/B).
5. **Carte ROI par défaut opt-in** : inchangée (côté Pulsar,
   `PULSAR_SCENE_HINTS_DEFAULT_MAP`, défaut off). Garder off tant que la
   bande n'est pas re-mesurée sur vraie scène.

## Vérifications

```bash
npm test -- tests/unit/scene-hints-emitter.test.ts tests/unit/scene-hints-resolver.test.ts
npm run typecheck
npm run lint
```

Vérifié dans la VM de recherche (Node 24, toolchain Solar locale) :
émetteur 20/20, résolveur 26/26, câblage runtime 40/40 (fichier
`native-lsdp-runtime.test.ts`) + 21/21 (fichier
`native-lsdp-runtime-composition.test.ts`, dont viewport de projection et
`cut` coordonné). Reste à prouver sur Windows : round-trip Solar → Pulsar
(`accepted:true`, `applied_regions`), PSNR de la bande texte sur vraie
scène (valide l'hypothèse A1 du résolveur sur les `repeat` en `stack`),
latence Take p95.
