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
