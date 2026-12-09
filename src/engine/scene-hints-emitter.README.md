# Solar — émetteur de hints de scène pour Pulsar

Module neuf, branche `Anaïs-Recherche-pulsar-roi-solar` (ZabLaboratory/Solar,
depuis main `c71eab93`). Voir l'interface exacte dans la branche Pulsar :
`docs/encoder-bench/phase3/roi-solar/SOLAR-EMITTER-INTERFACE.md`.

## Fichiers

- `src/engine/scene-hints-emitter.ts` — construction pure du hint
  (`buildSceneHint`) + client obs-websocket v5 minimal (`SceneHintsEmitter`,
  `BrowserWebSocketTransport`, `webCryptoSha256Base64`). Aucun import Solar :
  le module prend des rectangles déjà classés et une URL.
- `tests/unit/scene-hints-emitter.test.ts` — tests vitest (couverture visée
  100 %, seuil du repo).

## Usage (après câblage, voir l'interface §4)

```ts
import { SceneHintsEmitter } from "./scene-hints-emitter";

const emitter = new SceneHintsEmitter({
  url: "ws://127.0.0.1:4455",          // obs-websocket Pulsar, fourni par l'hôte
  password: process.env.PULSAR_WS_PASSWORD, // jamais en dur
  onError: (error) => console.warn("[scene-hints]", error),
});
emitter.start();
// À chaque changement LSDP accepté (chemin scalaire + chemin complet) :
emitter.emitChange({
  frameId: sequence,                   // séquence LSDP (monotonie garantie côté émetteur)
  viewport: { width: 1280, height: 720 },
  changed: [{ x: 248, y: 256, width: 560, height: 120, cls: "text" }],
  cut: false,
});
emitter.stop();
```

Règles : max 16 régions (fond plein cadre −0,1 + 15 changées max, +0,1 par
défaut), côtés ≥ 16 px (sinon rect abandonné), heartbeat 250 ms (TTL Pulsar
500 ms), fail-open total (aucune erreur ne remonte dans le runtime Solar).

## Vérifications

```bash
npm test -- tests/unit/scene-hints-emitter.test.ts
npm run typecheck
npm run lint
```

Non exécutées dans la VM de recherche (pas de toolchain Solar ici) — à
lancer dans le repo Solar avant tout merge. Vérifié hors repo (Node 24,
type-stripping, module seul) : chargement + hint nominal/bornes + cycle
Identify → `SetSceneHints` (op 9) + monotonie après resync simulé.
