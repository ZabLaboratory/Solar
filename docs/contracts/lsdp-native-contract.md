# Contrat LSDP natif (tel qu'utilisé par Solar)

> **Statut — dernière vérification : 2026-12-09 (chantier 2/7).**
> Wire : **`lsdp.v2`** (D-15, valeur unique tranchée ; l'ancienne
> valeur `lsdp/2.0-tcp` de la ligne 139 du §3 de la spec était un
> erratum, corrigé côté `lumencast-protocol`). Serveur : serveur LSDP
> natif Rust (`Lumencast/lumencast-lsdp-native`, `lsdpd`). Ce n'est
> **pas** LSDP/1 (WebSocket JSON, spec publiée). Voir
> [ADR-003](../adr/ADR-003-lsdp-tcp-only.md). Pendant la fenêtre D-15,
> les HELLO `LSDP-TCP/2.0-draft2` et `lsdp/2.0-tcp` restent acceptés
> en entrée (marqueur `D15-WINDOW`).

## 1. Ce que Solar attend du serveur

- Une ressource LSML complète, lue via la binding WebSocket draft2 du
  serveur Rust.
- Un snapshot de ressource fragmenté, puis un abonnement au hash Merkle
  de ce snapshot.
- Des notifications atomiques `lsdp.apply/1`, appliquées dans l'ordre,
  avec vérification de tous les hashes intermédiaires et sans
  resynchronisation dans le cas nominal (512 transactions distinctes
  cadencées sur 2500 ms dans la qualification du 5 octobre 2026).
- Des reçus natifs (ACK) identifiant transaction et état.

## 2. Ce que Solar fournit au serveur

- `nativeLSDP: { url, resource, selector? }` (requis par `mount()`).
  `selector` épingle une entrée dans `solar/generations` ou
  `solar/sessions` ; les entrées non liées ne redirigent jamais le
  renderer. Les sessions de test souscrivent à `solar/sessions` avec
  l'ID de session API Orion réel comme sélecteur ; fermer cette entrée
  efface le renderer.
- Program et Preview utilisent des ressources distinctes, stables par rôle.

## 3. Règles de reprise

- Un snapshot devenu périmé pendant la préparation du rendu est relu
  (quatre tentatives bornées, vérifications de hash intactes).
- Une transaction d'issue incertaine n'est pas réémise sous une nouvelle
  identité.
- La reprise démontrée dans la qualification est dans la validité des
  références réelles (cinq minutes) et de la readiness (une minute) ;
  aucune autorité Blue hors ligne indéfinie n'est ajoutée.
- Reprise `since_sequence` (gel LSDP/2.0, préparée, **dormante**) :
  `NativeLSDPOptions.resume` (défaut `false`) fait tenter un replay
  (`subscribe` avec `stateHash` courant + `since_sequence`) avant le
  snapshot complet ; tout échec (`VERSION_GAP`, champ inconnu,
  connexion perdue) retombe sur le snapshot complet. Le serveur actuel
  rejette le champ : le flag doit rester OFF tant que le serveur
  n'annonce pas le support. Voir
  [ADR-003](../adr/ADR-003-lsdp-tcp-only.md).

## 4. Consommateur orion/state → scène

- `SolarReceptionServer.startOrionSceneControl(config)` branche le
  consommateur `orion/state` (`orion.scene-control.v1`) sur la ressource
  `orion/state` : chaque décision `{scene_id, scene_version, stream_id}`
  sur une lane `program` / `preview` est appliquée dans l'ordre, avec
  idempotence (activation id / `stream_id`), retry unique sur
  `BASE_MISMATCH`, et arrêt fail-closed sur patch refusé. Deux modes :
  **patch** (compteur `/defaults/<counterKey>`, comportement du banc
  2026-12-08) et **swap** (avec `SceneResolver` : chargement du LSML
  par `scene_id` + `scene_version` depuis la bibliothèque de scènes,
  vérification par re-lecture). Non auto-démarré : l'hôte Prism appelle
  explicitement. Voir
  [orion-scene-control.md](../development/orion-scene-control.md).

## 5. Hors contrat

- Le flux mTLS / delegation broker n'a pas été exercé dans la
  qualification du 5 octobre 2026.
- Le 404 obtenu avec le bearer opérateur sur un locator broker-only est
  le refus attendu ; il ne prouve pas une absence d'artefacts.
- La livraison exhaustive en rafale immédiate du tampon d'abonnement
  natif et le temps interne d'application du serveur ne sont pas déduits
  de la preuve cadencée (la rafale historique — 512 ACK natifs en 507 ms,
  108 événements intermédiaires avant resynchronisation — n'est pas
  requalifiée par le test cadencé).
- L'authentification / TLS du serveur LSDP est hors de ce contrat : elle
  appartient au serveur natif et à son déploiement, pas à Solar.
