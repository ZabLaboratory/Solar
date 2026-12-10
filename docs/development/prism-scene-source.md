# Source de scènes Prism — contrat HTTP (décision A, Q-M8)

> **Statut : implémenté côté Solar, 2026-12-10, branche
> `Anaïs-Recherche-solar-m8-sceneresolver` (chantier 6/9). Décision A
> tranchée par Mathias 2026-12-10 15:38 CET (« Go tout traiter ») :
> Prism fournit le registre des scènes ET les bundles par `scene_id`.
> La bibliothèque Solar expose les identifiants des scènes de la session via
> `SceneSourceLibrary.listSceneIds()`. Les réponses HTTP du contrat ci-dessous
> appartiennent au serveur de scènes Prism. Le consommateur
> `orion/state` → scène reste NON auto-démarré.**

## 1. Rôle

Solar est un exécuteur bête. Prism décide (via Orion/`orion/state`) et
fournit le contenu : le registre (quelles scènes, quelles lanes) et les
bytes LSML au moment du switch. Aucune synchronisation gateway côté
Solar, aucun registre local de production. Le banc (`native-burst` /
`native-burst-alt`, mode patch) n'est pas une production.

Module Solar : `src/engine/prism-scene-source.ts`
(`prismSceneResolver`, `fetchPrismRegistry`) ; branchement :
`SolarReceptionServer.startOrionSceneControl({ prism })` — voir §5.

## 2. Endpoints que Prism doit servir

Base : `baseUrl` fournie par l'hôte au démarrage (jamais codée en dur
côté Solar — gate egress : liste fermée `allowed-origins`).

| Méthode | Chemin | Réponse |
| --- | --- | --- |
| `GET` | `{baseUrl}/scene-registry` | Registre v1, JSON (schéma §3) |
| `GET` | `{baseUrl}/scenes/{scene_id}?version={scene_version}` | Bundle de la révision exacte (§4) |

Chemins modifiables via `registryPath` / `scenesPath` dans
`PrismSceneSourceConfig`. `scene_id` et `scene_version` sont
`encodeURIComponent`-és par Solar.

## 3. Registre — schéma v1

Identique à `docs/development/m8-scene-registry.md` §2 : `version: 1`,
`lanes` (lane Orion → cible LSDP, `type` optionnel `solar.lsml/1`),
`scenes` (allowlist de `scene_id`, label seulement),
`counterKey`/`counterTotal` (mode patch, banc seulement). Validation
fail-closed côté Solar (`validateRegistry`) : tout écart =
`ORION_SCENE_REGISTRY_INVALID`, démarrage refusé.

## 4. Bundle — deux formes acceptées

Prism sert l'une ou l'autre ; Solar accepte les deux, dans cet ordre :

1. **Delivery `solar.scene-cache.v1`** (zip) — le même format que la
   bibliothèque Solar (`decodeSceneSource`) : `metadata.json` +
   `source` (`scene.lsml` ou LSMLZ). Vérification d'identité
   (`sceneId` / `sceneVersion` de la delivery) + `requireLSML`.
   Avec `capsuleTrustStore` configuré, la capsule détachée
   (`capsule.json`) est exigée et vérifiée comme sur le chemin
   bibliothèque.
2. **LSML JSON brut** — les bytes sont le document LSML JSON lui-même
   (`requireLSML` + vérification d'identité). Avec `capsuleTrustStore`
   configuré, cette forme est refusée (pas de capsule possible).

Dans les deux cas : jamais d'approximation — une décision sans
`scene_version` ne résout rien (`null`, comme le résolveur
bibliothèque), une identité différente de la décision ne résout rien.

## 5. Branchement hôte (Prism)

```ts
await server.startOrionSceneControl({
  prism: {
    baseUrl: "https://<prism-host>/scenes-api",
    timeoutMs: 5_000, // défaut ; par requête (registre + bundles)
    onError: (report) => logger.warn(report), // panne Prism observable
    // capsuleTrustStore, // optionnel : exige la capsule signée
  },
  journal, // persisté via onJournal, repassé au redémarrage
  onJournal,
  onEvent,
  onSlots: (slots) => controller.applyReservedLeaves({ slots }),
});
```

- `prism` est mutuellement exclusif avec `resolveScene` et
  `sceneLibrary` (`ORION_SCENE_CONTROL_RESOLVER_AMBIGUOUS` sinon).
- Le registre est récupéré et validé au démarrage ; un redémarrage du
  consommateur (déconnexion peer, recovery serveur) le récupère à
  nouveau — le registre peut donc évoluer entre deux démarrages.
- Le reste du contrat hôte est inchangé (`m8-scene-registry.md` §5) :
  journal persisté (`onJournal`, sinon `ID_REUSED` au redémarrage),
  `onSlots` branché, observation (`status()`, `appliedScenes()`,
  événements), arrêt par `stopOrionSceneControl()`.
- **Non auto-démarré** : `SolarReceptionServer.start()` ne démarre pas
  le consommateur ; Prism appelle explicitement `startOrionSceneControl`
  (ressource `orion/state` + connexion live exigées).

## 6. Pannes — ce qui se passe, par cas

| Cas | Côté Solar | Scène | Consommateur |
| --- | --- | --- | --- |
| `scene_id` inconnu (Prism 404) | résolveur → `null`, `onError` `unknown-scene` | maintenue | vivant |
| Bundle invalide (bytes illisibles, non-LSML, identité ≠ décision) | résolveur → `null`, `onError` `invalid-bundle` | maintenue | vivant |
| Prism indisponible (réseau, 5xx, timeout 5 s) | résolveur → `null`, `onError` `unavailable` | maintenue | vivant |
| Registre indisponible au démarrage (réseau, non-200, timeout) | `fetchPrismRegistry` lève `PRISM_REGISTRY_UNAVAILABLE` | — | **ne démarre pas** |
| Registre invalide (non-JSON, schéma v1 violé) | lève `ORION_SCENE_REGISTRY_INVALID` | — | **ne démarre pas** |

La décision non résolue est une scène maintenue, pas un switch
partiel — c'est la sémantique tranchée pour la décision A. Dérogation
documentée à la règle §3.4 de `m8-scene-registry.md` (« un résolveur
qui lève arrête le consommateur ») : cette règle visait une
bibliothèque locale corrompue ; une panne réseau transitoire de Prism
en plein direct ne doit pas tuer le consommateur. L'hôte observe la
panne via `onError` (cause exacte) et l'événement `unknown-scene`
(raison `unresolved`) du consommateur ; la décision suivante est
re-tentée normalement dès que Prism répond.

## 7. Tests

`tests/unit/prism-scene-source.test.ts` (17 tests) : nominaux (LSML
JSON brut, delivery zip), `scene_version` absente (aucun fetch),
404 / 500 / panne réseau / timeout (→ `null` + `onError`), bundle
invalide, mismatch d'identité, registre nominal / invalide / non-JSON
/ 500 / panne / timeout. `tests/unit/orion-scene-control.test.ts`
(+1 test) : consommateur avec résolveur Prism — décision pendant la
panne Prism (scène maintenue, consommateur vivant), puis swap normal
après rétablissement. `tests/unit/prism-integration-local.test.ts`
(3 tests, Bastion B8) : le même adaptateur contre un mock Prism réel
en HTTP loopback — registre validé + bundle résolu par `fetch`
réel, cycle lancement → Program / Preview → mutation live → panne
Prism → reprise → arrêt → reprise à froid (journal persisté puis
journal perdu), et refus de démarrage registre indisponible.
