# M8 — Registre des scènes + bundles par `scene_id`, rôle Prism

> **Statut : spécifié, décision A tranchée et implémentée côté Solar,
> 2026-12-10, branche `Anaïs-Recherche-solar-m8-sceneresolver`
> (chantier 6/9). Q-M8 tranchée par Mathias 2026-12-10 15:38 CET
> (« Go tout traiter ») : option A — Prism fournit tout. Le
> consommateur `orion/state` → scène existe et est testé ; l'adaptateur
> Prism (`prismSceneResolver` + `fetchPrismRegistry`) existe et est
> testé ; ce qui manque pour l'antenne n'est plus une décision
> d'architecture mais la mise en service côté Prism (les deux endpoints
> de `docs/development/prism-scene-source.md`) et la preuve e2e. Le
> consommateur reste non auto-démarré.

## 1. Ce qui existe déjà (code, testé)

| Pièce                                                                                                    | Fichier                                                                                                            | État                                                   |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Consommateur `orion/state` → scène, modes patch + swap, file sérielle, journal, idempotence, fail-closed | `src/engine/orion-scene-control.ts`                                                                                | 16/16 tests (`orion-scene-control.test.ts`)            |
| Branchement serveur explicite `start/stopOrionSceneControl`, restart journalisé                          | `src/server/native-server.ts`                                                                                      | tests `native-reception.test.ts` (refus, double start) |
| Résolveur bibliothèque disque                                                                            | `sceneLibraryResolver()` dans `orion-scene-control.ts`                                                             | swap testé contre faux serveur                         |
| Projection slots `__cam.slots.*` depuis `orion/state` (option A)                                         | `src/engine/orion-slot-projection.ts` + `onSlots`                                                                  | 5 tests dédiés (cf. §4)                                |
| Observabilité                                                                                            | `status().orionSceneControl`, `appliedScenes()`, `slotSnapshot()`, événements `decision-applied` / `slots-changed` | testé                                                  |

## 2. Registre des scènes — schéma v1 (implémenté, figé par le code)

```ts
interface OrionSceneRegistry {
  version: 1;
  /** lane Orion → cible LSDP qui porte la scène (ex. program → "scene"). */
  lanes: Record<string, { target: string; type?: "solar.lsml/1" }>;
  /** scene_id connus. La valeur ne porte qu'un label : l'identité d'une
   *  révision est (scene_id, scene_version) dans la décision, pas ici. */
  scenes: Record<string, { label?: string }>;
  /** Mode patch (banc) seulement : feuille compteur écrite par décision. */
  counterKey?: string;
  counterTotal?: number;
}
```

Règles appliquées par `validateRegistry()` (tout écart =
`ORION_SCENE_REGISTRY_INVALID`, refus avant toute connexion) :

- `version` doit être `1` ; au moins une lane et une scène.
- `target` : motif `^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$`, sans `//`.
- `type`, quand présent, vaut `solar.lsml/1`.
- Mode patch sans résolveur : `counterKey` + `counterTotal ≥ 1` obligatoires.
- Une décision vers un `scene_id` absent du registre est ignorée
  (`unknown-scene`, scène courante maintenue) — le registre est une
  allowlist, pas un annuaire passif.

Le registre du banc (`native-burst` / `native-burst-alt`, lanes program →
`scene`, preview → `solar/preview`) n'est PAS un registre de production :
il n'a aucune source en production aujourd'hui — c'est exactement Q-M8.

## 3. Bundles par `scene_id` — contrat de résolution (implémenté)

```ts
type SceneResolver = (
  sceneId: string,
  sceneVersion: string | null,
) => Promise<LSMLDocument | null>;
```

Contrat (appliqué par `applySwap`, testé) :

1. Le résolveur retourne le document LSML pour (`scene_id`,
   `scene_version`), ou `null` quand il est inconnu — jamais d'approximation
   (pas de « version la plus proche »).
2. Le consommateur vérifie l'identité : `document.scene_id` doit égaler
   la décision, et `document.scene_version` doit égaler
   `scene_version` quand la décision en porte une. Mismatch →
   `invalid-decision`, scène maintenue.
3. Le document est appliqué par une transaction `route` (id déterministe
   SHA-256 de l'`activationId`), puis vérifié par re-lecture
   (`scene_id` / `scene_version` + `nativeTreeHash`). Échec →
   `patch-refused`, arrêt fail-closed.
4. Un résolveur qui lève (`throw`) arrête le consommateur (fail-closed) :
   une bibliothèque indisponible ne doit jamais produire un switch partiel.

Deux fournisseurs existent côté Solar :

- **`prismSceneResolver(config)` — décision A (2026-12-10).**
  `src/engine/prism-scene-source.ts` : fetch HTTP du bundle exact
  pour (`scene_id`, `scene_version`) au moment du switch, timeout 5 s
  par défaut. Accepte la delivery `solar.scene-cache.v1` (zip, même
  format que la bibliothèque) ou du LSML JSON brut ; vérification
  d'identité dans les deux cas. Échec = `null`, jamais de throw :
  404 → `unknown-scene`, bundle invalide → `invalid-bundle`, Prism
  indisponible (réseau, 5xx, timeout) → `unavailable` — chaque cas est
  rapporté via `onError`, la scène est maintenue et le consommateur
  reste vivant (sémantique tranchée §6). Avec `capsuleTrustStore`, la
  capsule détachée est exigée comme sur le chemin bibliothèque (le
  LSML JSON brut, sans capsule, est alors refusé).
- **`sceneLibraryResolver(library)`** — `SceneSourceLibrary` disque :
  `library.read(sceneId, sceneVersion)` → `decodeSceneSource` → LSML
  (JSON direct ou `scene.lsml` dézippé) → `requireLSML` + vérification
  d'identité. Seules les révisions courantes, autorisées et publiées
  sont exposées ; la bibliothèque est synchronisée depuis la gateway
  ZabCanvas (`SceneSourceLibrary(root, gateway, account)`).
  Limite connue : la vérification de signature de capsule n'existe pas
  (format absent du gel — voir `docs/contracts/signed-admission-state.md`).
  La bibliothèque est la frontière de confiance, pas le vérificateur.
- **`resolveScene` fourni par l'hôte** — n'importe quelle source (Prism,
  cache local, autre) tant qu'elle respecte le contrat ci-dessus.
  Mutuellement exclusif avec `sceneLibrary`
  (`ORION_SCENE_CONTROL_RESOLVER_AMBIGUOUS`).

## 4. Slots `__cam.slots.*` depuis `orion/state` (option A — lecture confirmée et implémentée)

**Confirmation.** Solar ne lisait PAS les slots depuis `orion/state` :
il les lisait depuis les `defaults` du document de scène
(`readReservedPeerLeaves`, projetés par
`NativeLsdpRuntime.reserved()` → `peers.onReservedLeaves` → contrôleur
antenne) — c'est le chemin 1.1, alimenté par le miroir Orion
(`slot_mirror.go`), qui meurt avec le miroir. L'option A (Orion ADR 020
§4) déplace les feuilles dans `orion/state` ; la lecture côté Solar
n'existait pas, elle est ajoutée ici.

**Implémentation.**

- `src/engine/orion-slot-projection.ts` (pur, sans I/O) :
  `extractSlotsFromState` (snapshot : clés `__cam.slots.*` à la racine
  de `orion/state`), `extractSlotsFromOp` (`add`/`replace` sur
  `/__cam.slots.<ref>`, sous-arbre `/__cam.slots`, remplacement
  d'état `/`), `applySlotDelta` (`null` = libération).
  Règles fail-closed : `slotRef` non vide, ≤ 128 car., sans `/` ni `~` ;
  valeur = chaîne non vide (assignation) ou `null` (libération) ; tout
  le reste ignoré, jamais coercé.
- `OrionSceneControl` : `onSlots(slots)` — snapshot COMPLET à chaque
  fois (même sémantique que `ReservedCamLeaves` : une slot absente est
  LIBRE). Émis une fois au démarrage (lecture catch-up, même vide —
  un redémarrage libère les bindings que `orion/state` ne porte plus),
  puis à chaque changement. Événement `slots-changed` en plus.
  `slotSnapshot()` expose la carte courante.
- `SolarReceptionServer.startOrionSceneControl` : `onSlots` traversant
  (`OrionSceneControlConfig.onSlots`).
- Câblage hôte attendu : `onSlots: (slots) =>
controller.applyReservedLeaves({ slots })` (contrôleur antenne,
  `reconcileSlots` snapshot — déjà compatible, aucune modification
  côté `peers.ts` / `antenne-controller.ts` requise).

**Reste côté Orion (hors Solar) :** l'émission elle-même n'est pas
implémentée sur la branche Orion (ADR 020 §4 : mécanisme spécifié,
implémentation reportée). Tant qu'Orion n'émet pas, `onSlots` ne reçoit
que le snapshot vide au démarrage — sans effet sur le rendu.

## 5. Rôle Prism — contrat hôte (ce que Prism doit faire)

Prism est le déclencheur, Solar l'exécuteur. Séquence exacte :

1. **Préparer** : construire le registre (§2) et la source de bundles
   (§3) — décision A : Prism sert les deux sur HTTP
   (`docs/development/prism-scene-source.md`) et Solar les consomme via
   `startOrionSceneControl({ prism })` ; la bibliothèque Solar
   (option B) reste disponible en repli sans changement de code.
   Synchroniser la bibliothèque si le mode swap l'utilise (sinon chaque
   décision est `unknown-scene` et la scène reste en place).
2. **Démarrer** : `server.startOrionSceneControl({ registry,
resolveScene | sceneLibrary | prism, journal?, onJournal, onEvent, onSlots })`
   — après `server.start()` (connexion live exigée, `LSDP_NOT_READY`
   sinon) et avec la ressource `orion/state` déclarée
   (`ORION_SCENE_CONTROL_RESOURCE_REQUIRED` sinon). En mode Prism
   (`prism`), le registre est récupéré et validé au démarrage
   (`PRISM_REGISTRY_UNAVAILABLE` / `ORION_SCENE_REGISTRY_INVALID`
   refusent le démarrage) et `registry` est omis.
3. **Persister le journal** : `onJournal` à chaque décision appliquée ;
   repasser le journal au redémarrage. Sans lui, un redémarrage
   ré-applique avec un id déterministe → `ID_REUSED` → arrêt
   fail-closed. Le journal est la seule mémoire de reprise.
4. **Brancher les slots** : `onSlots` → `applyReservedLeaves({ slots })`
   (§4). Sans ce branchement, les `meet.peer` restent sur le chemin 1.1
   et s'éteignent avec le miroir.
5. **Observer** : `status().orionSceneControl`, `appliedScenes()`,
   événements `decision-applied` / `slots-changed` / `unknown-scene` /
   `patch-refused` / `connection-lost`. Le consommateur redémarre seul
   (500 ms) sur déconnexion peer et sur recovery serveur, depuis son
   journal.
6. **Arrêter** : `stopOrionSceneControl()` — coupe le wanted-flag, le
   timer et les peers.

**Non auto-démarré — décision confirmée (chantier 5/7).** Le
consommateur ne démarre PAS dans `SolarReceptionServer.start()`, et ne
doit pas :

- il exige un registre et une source de bundles que seul l'hôte peut
  fournir ; Solar n'a ni registre par défaut ni source par défaut (le
  registre du banc n'est pas une production) ;
- en mode patch, un démarrage automatique écrirait une feuille compteur
  sur une cible live sans qu'aucune décision n'ait été prise ;
- en mode swap avec une bibliothèque non synchronisée, chaque décision
  serait `unknown-scene` ; avec un mauvais registre, il switcherait
  l'antenne sans intention opérateur ;
- un démarrage avec un journal vide après un redémarrage processus
  risque l'arrêt `ID_REUSED` (§5.3).

## 6. Question fermée Q-M8 — TRANCHÉE : option A (2026-12-10)

> **Q-M8 : en production, qui fournit à Solar le registre des scènes et
> les bundles par `scene_id` — Prism, la bibliothèque Solar, ou
> `orion/state` ?**
>
> **Décision Mathias, 2026-12-10 15:38 CET (« Go tout traiter ») :
> A — Prism fournit tout.** Registre + bundles servis par Prism sur
> HTTP, consommés par Solar via `prismSceneResolver` /
> `fetchPrismRegistry` (`src/engine/prism-scene-source.ts`) et
> `startOrionSceneControl({ prism })`. Contrat HTTP, timeouts et
> sémantique de panne : `docs/development/prism-scene-source.md`.
> Option B (bibliothèque Solar) reste disponible en repli sans
> changement de code.

| Option                                  | Contenu                                                                                                                                                                                                             | Conséquences                                                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A — Prism fournit tout**              | Prism construit le registre (lanes → cibles, scènes autorisées) et le résolveur (il sert les bytes LSML, p. ex. depuis ZabCanvas) et les passe à `startOrionSceneControl`. Solar n'a ni registre ni source propres. | Solar reste un exécuteur bête, cohérent avec « Prism déclenche, Solar exécute ». Prism doit servir les bytes au moment du switch (latence + mode de panne à définir : décision non résolue = scène maintenue). Aucun sync gateway côté Solar.       |
| **B — Bibliothèque Solar**              | Prism ne fournit que le registre (lanes → cibles, scènes) ; les bundles viennent de `SceneSourceLibrary`, synchronisée par Solar depuis la gateway ZabCanvas avant le démarrage.                                    | Solar autonome une fois synchronisé ; le mécanisme existe déjà (`sceneLibraryResolver`). Exige un sync gateway fiable + une fenêtre de synchronisation avant l'antenne, et la racine de confiance capsule reste à spécifier (format absent du gel). |
| **C — `orion/state` porte le registre** | Orion publie le registre dans `orion/state` (nouveau sous-arbre, p. ex. `/scene_registry/...`) ; Solar le lit en direct comme il lit les décisions. Les bytes des bundles restent à fournir (A ou B).               | Une seule autorité d'état (le serveur détient tout, cohérent avec ADR Orion 019). Exige un changement Orion (spec + sink + émission) et ne résout pas à elle seule la source des bytes.                                                             |

**Recommandation (à confirmer) : A par défaut, B en repli.**
A est le seul choix qui ne demande aucun nouveau mécanisme des deux
côtés et qui garde la décision de contenu chez celui qui la prend
(Prism/Orion décident, Solar exécute) ; B reste disponible sans
changement de code si Prism ne peut pas servir les bytes au moment du
switch. C n'apporte rien tant que la source des bytes n'est pas tranchée.

**Mode de panne tranché pour A (2026-12-10, chantier 6/9).** La
question ouverte de l'option A (« latence + mode de panne à définir :
décision non résolue = scène maintenue ») est tranchée : Prism
indisponible, bundle invalide ou scène inconnue au moment du switch
→ décision non résolue → scène maintenue, consommateur vivant, cause
observable via `onError` ; seule l'indisponibilité du registre au
démarrage refuse le démarrage. Détail :
`docs/development/prism-scene-source.md` §6.

**Reste avant activation en production :** endpoints Prism à servir
(`docs/development/prism-scene-source.md` §2), pas de registre de
production tant qu'ils ne le sont pas, et pas de preuve e2e complète
(vrai `lsdpd` + vrai sink Orion + module TypeScript — le prototype
`.mjs` l'a été, 8/8, le module TS ne l'a pas été).
