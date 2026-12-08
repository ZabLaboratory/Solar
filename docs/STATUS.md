# Solar — Statut

> Dernière vérification : 2026-12-08.

| | |
|---|---|
| **Version** | Package `@zablab/solar` **v3.0.1**, privé (`"private": true`), Node `>= 22`. |
| **Activité** | Dernier commit fonctionnel 2026-11-21 (PR #90). **Actif, qualifié localement, pas encore intégré à Prism** — environ 17 jours sans commit fonctionnel à la date de vérification ; commits de documentation le 2026-12-08. Un seul mainteneur visible (ClodoCapeo). |
| **Issues ouvertes** | **1 issue ouverte** — #5 (`chore(ci)`, basse priorité, depuis 2026-06-04). |
| **Tests** | 191–192 tests Solar (audit / matrice de qualification) ; 144 tests Rust Vision + 13 tests JavaScript cités dans la qualification. |
| **Rôle** | Client LSDP côté hôte pour les scènes versionnées — le seul hôte ; Vision est le seul moteur de rendu. Solar acquiert la source exacte par `scene_version` auprès de ZabCanvas et la présente dans Vision. |
| **Divergence** | Solar parle LSDP-TCP/2.0-draft2, pas LSDP/1 (spec publiée) — divergence non tranchée. Voir `docs/adr/ADR-003-lsdp-tcp-only.md`. |
| **Limites** | Qualifié localement, pas en production. Pas de preuve de parité pixel universelle Solar, pas de borne dure 10 ms pour toutes les scènes, scanout physique non mesuré. Parité Vision → Pulsar non établie. Intégration Prism à faire ; route source Canvas déployée en 404 ; flux mTLS / delegation broker non exercé. |

Index complet : [README.md](README.md). Work items : [work-items.md](work-items.md).
