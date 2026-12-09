# ADR-003 — Solar parle LSDP-TCP/2.0-draft2, pas LSDP/1

- **Statut : Accepté comme état de fait, non résolu comme divergence —
  dernière vérification 2026-12-08.**
- **Repo :** ZabLaboratory/Solar, `@zablab/solar` v3.0.1.

## Contexte

La spécification publiée Lumencast est **LSDP/1** (v1.1) : WebSocket
uniquement, frames texte JSON, sous-protocoles `lsdp.v1` / `lsdp.v1.1`,
enveloppe `{"v": 1, "type", "seq"?, "ts"?}`, `snapshot` / `delta` /
`scene_changed` / `error` / `pong`. Solar, lui, utilise le client
navigateur Lumencast épinglé par octet et **LSDP-TCP/2.0-draft2** : il lit
un snapshot de ressource fragmenté, souscrit à son hash Merkle, et applique
des notifications atomiques `lsdp.apply/1`. Le serveur est le serveur LSDP
natif Rust (`Lumencast/lumencast-lsdp-native`, `lsdpd`).

## Décision

- Solar **ne prétend pas** parler LSDP/1. Sa documentation, ses contrats
  et ses runbooks nomment LSDP-TCP/2.0-draft2 partout où le wire est en jeu.
- Le serveur natif Rust est la seule autorité de transport pour Solar ;
  aucun fallback LSDP/1 n'est implémenté.
- La divergence LSDP/1 ↔ LSDP-TCP/2.0-draft2 est un risque ouvert de
  l'écosystème, pas un détail d'implémentation Solar : un consommateur
  LSDP/1 ne parle pas à un serveur LSDP-TCP/2.0, et inversement.

## Conséquences

- Ne pas présenter Solar comme « client LSDP/1 » dans Prism, dans les
  README ou dans les contrats. Le nom exact du wire est
  LSDP-TCP/2.0-draft2.
- Tout nouvel intégrateur doit cibler le serveur natif Rust et sa binding
  WebSocket draft2, documentée dans
  [docs/development/native-lsdp.md](../development/native-lsdp.md).
- La convergence (un seul wire, ou un adaptateur livré avec une issue de
  migration et une date) est un work item P0 de l'écosystème — voir
  [WORK-ITEMS.md](../../WORK-ITEMS.md). Tant qu'elle n'est pas livrée,
  LSDP-TCP/2.0 reste un draft : son numéro de version et son statut draft
  doivent rester visibles dans chaque document qui le cite.

## Addendum — Gel LSDP/2.0 (2026-12-09, branche `Anaïs-Recherche-solar-lsdp-2`)

Le gel LSDP/2.0 + LSML 1.2 (`Lumencast/lumencast-protocol`, main
`46bafae4`, 18 décisions D-1 à D-18) renomme le wire. État côté Solar :

- **Noms gelés (D-15).** Binding TCP : sous-protocole `lsdp.v2`, champ
  HELLO `wire: "lsdp/2.0-tcp"` (§3 de la spec). Binding WebSocket :
  sous-protocole `lsdp.v2-ws`, **frames texte JSON uniquement, binaire
  interdit** (§4). Tension réelle : D-15 nomme le binding TCP `lsdp.v2`
  mais le HELLO porte `lsdp/2.0-tcp` — deux chaînes différentes (nom de
  sous-protocole vs champ `wire`). Ne pas les confondre.
- **Ce qui est fait.** Le client navigateur vendored
  (`vendor/lsdp-native-browser/src/browser.js`) accepte désormais le
  HELLO serveur `lsdp/2.0-tcp` en plus de `LSDP-TCP/2.0-draft2` et
  retient le nom négocié (`this.wire`) ; le pin octet est mis à jour
  (`scripts/check-native-client.mjs`). Solar annonce toujours
  `LSDP-TCP/2.0-draft2` (`NATIVE_WIRE`) tant que le binaire packagé
  n'a pas migré ; `NATIVE_WIRE_V2` est déclaré à côté, non utilisé pour
  l'envoi.
- **Ce qui n'est PAS fait — et pourquoi.** Le sous-protocole WS n'est
  pas renommé en `lsdp.v2-ws` : le `lsdp.v2-ws` gelé est du texte JSON,
  framing différent du binaire actuel. Renommer sans le client
  texte-JSON (chantier **B1**, réécriture du client vendored) offrirait
  un binding que le client ne sait pas honorer. B1 n'est pas dans cette
  branche.
- **Séquence de déploiement coordonnée (rien ne bascule seul).**
  1. Le serveur déploie l'acceptation double (`draft2` + `lsdp/2.0-tcp`)
     et l'endpoint `lsdp.v2-ws` texte-JSON.
  2. Le nouveau client WS texte-JSON (B1) est livré.
  3. Solar bascule l'envoi + le manifest + les pins.
  4. Orion migre son client.
  5. Retrait de `draft2`.
- **D-9 — divergence constatée, code non touché (décision Mathias en
  attente).** Le rapport d'impact disait « Solar conforme de facto » ;
  c'est vrai pour le rendu (`JSON.stringify`, 13/13 cas du corpus) mais
  faux pour le hash d'arbre : `nativeTreeHash` passe par `strictJSON`,
  qui **rejette** les entiers > 2^53 (`UNSAFE_NUMBER`) au lieu de les
  arrondir (règle 5 du gel). Même position que Vision et le serveur
  natif. Le test `tests/unit/native-document-lsdp-2-0.test.ts` épingle
  ce comportement tel quel. Ne rien changer avant confirmation de
  Mathias (perte de précision, gel §5 point 1).
- **D-11 — corpus en tests.** Les 32 entrées `host-entries.json` et les
  13 cas `number-canon.json` sont en fixtures verbatim
  (`tests/fixtures/lsdp-2.0/`) et exercés par
  `tests/unit/native-document-lsdp-2-0.test.ts`. Conséquence : l'hôte
  factice historique des tests, `images.example`, est rejeté par le
  corpus (TLD `.example` réservé, comme `host.example`) ; les fixtures
  sont passées à `images.example.com` (forme acceptée du corpus).
- **Images (LSML 1.2 §5, T2).** `http:` est désormais refusé pour les
  images, y compris en redirection. Déviation connue, hors périmètre :
  `data:image/svg+xml` reste admis alors que la spec §6.4 le rejette
  (« can carry script »). Le harnais de qualification
  `scripts/qualify-instance-runtime.mjs` sert ses fixtures en
  `http://127.0.0.1` et cassera avec le refus strict — il doit passer
  en HTTPS local auto-signé avant d'être relancé.
- **Reprise `since_sequence` (dormante).** Préparée côté Solar
  (`native-lsdp-subscription.ts`, `native-lsdp-runtime.ts`,
  `NativeLSDPOptions.resume`, défaut `false`) avec repli best-effort
  vers le snapshot complet sur tout échec. Le serveur actuel rejette
  le champ (validation `exact()` côté `subscribe`) : le flag doit
  rester OFF tant que le serveur n'annonce pas le support.
- **Admission signée : non implémentée, voir
  [signed-admission-state.md](../contracts/signed-admission-state.md).**
- **Consommateur `orion/state` → scène : voir
  [orion-scene-control.md](../development/orion-scene-control.md).**
