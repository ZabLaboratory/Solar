# Sécurité — Solar

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1.
> Actif, qualifié localement, pas encore intégré à Prism. Ce document
> décrit la posture de sécurité de Solar telle qu'elle est lue dans le
> code et les docs — pas comme une certification. Le modèle de sécurité
> complet proposé (inspiré de ZabRender) est dans
> [proposals/solar-vision-security.md](proposals/solar-vision-security.md)
> : **proposition, pas une décision**.

## Ce qui est vrai aujourd'hui

- **Admission fail-closed.** Une source invalide (hash mismatch,
  manifeste Blue absent) n'est pas présentée ; la scène active reste
  intacte. Une transaction d'issue incertaine n'est pas réémise sous une
  nouvelle identité.
- **Pas de bundle compilé rendu.** Solar ne compile pas Blue, ne demande
  ni ne rend de bundle de scène compilé. Le chemin
  `presentation=compiled` n'est qu'un défaut de compatibilité Prism.
- **Assets épinglés.** Les assets JS / WASM Vision sont épinglés SHA-256
  (`public/vision/vision-assets.json`, vérifiés par
  `npm run check:bundle`) ; régénérer après chaque changement Rust
  Vision ou presenter.
- **Vision ne fetch jamais.** Le moteur ne fait aucune requête réseau ;
  Solar lui fournit octets LSML / LSMLZ et assets déjà acquis et
  vérifiés.
- **Capture locale, peer streams receive-only.** Les feuilles caméra
  appartiennent à Solar, hors bindings Vision.
- **Pas de secret dans le repo.** Pas de secret en dur, pas de token
  dans les preuves `evidence/`, pas de token dans les logs de frontière
  ni dans les événements de présentation (exigence S5 de la proposition).

## Ce qui n'est pas prouvé

- **Origines autorisées.** Solar fetch aujourd'hui deux origines
  (API Canvas via ZabGate, serveur LSDP natif), mais il n'existe pas de
  liste `allowedHosts` statique et versionnée, ni de test de déploiement
  qui exige un refus hors liste (proposition S2, condition B1).
- **Egress.** Aucun assert deny-all egress au déploiement (proposition
  S6, condition B2 ; modèle : ZabRender C10).
- **Frontière réseau unique.** La frontière doit être nommée une seule
  fois, identiquement, dans README, CLAUDE.md, ADR et runbooks
  (proposition §1 — ne pas reproduire l'incohérence ZabRender
  `zab-internal` vs `zabrender-internal`).
- **Flux mTLS / delegation broker non exercé contre le vrai broker** ;
  route source Canvas déployée répondante depuis le 2026-12-10 (401
  `AUTH_REQUIRED` anonyme, 404 `RESOURCE_NOT_FOUND` sémantique sur hash
  bidon — conditions B4–B5, voir `bastion-b2-b8-evidence.md`).
- **Sandbox CEF / Pulsar.** La sandbox doit rester active dans la
  configuration qualifiée ; toute désactivation = incident documenté
  (proposition S8).

## Signalement

Aucun contact de sécurité n'est publié pour Solar à ce jour — c'est un
manque (voir [work-items.md](work-items.md), W16). En attendant : ouvrir
une issue privée sur le repo et contacter le mainteneur, sans inclure de
secret ni de token. Ne pas publier d'exploit dans une issue publique.
