# Work items — Solar / Vision : vers 20/20

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1,
> Vision workspace v0.1.0. Note groupe Solar / Vision : **14/20**
> (rapport complet du 8 décembre 2026). Cette liste est le plan pour
> monter, pas un état des lieux : chaque item nomme sa preuve et son
> action. Le pendant Vision est dans
> [lumencast-vision `docs/work-items.md`](https://github.com/Lumencast/lumencast-vision/blob/main/docs/work-items.md) ;
> les deux listes se recouvrent volontairement, chacune avec son angle
> (hôte vs moteur).

## P0 — Bloque l'antenne ou l'intégration Prism

| # | Item | Preuve | Action |
|---|---|---|---|
| W1 | Intégration Prism non faite | Verdict `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` (5 oct. 2026) = prêt pour l'intégration, pas une preuve de production ; `docs/development/maturity.md` | Exécuter le runbook [prism-integration.md](runbooks/prism-integration.md), gates de sortie comprises ; viser `PASS_PRISM_INTEGRATION` |
| W2 | Parité Vision → Pulsar non établie | Pulsar rejette surfaces / masques / blends non supportés ; checkpoint Vision ; rapport §4 | Matrice de rejets Pulsar exécutée (pas lue) ; 3 issues : capacité Pulsar / fallback Vision / interdiction Canvas ; gate on-air distinct (proposition §4.2) |
| W3 | Route source Canvas déployée en 404 ; flux mTLS / delegation broker non exercé | Preuve de qualification du 5 oct. 2026 | Publier / déployer le candidat ZabCanvas ; exercer le flux mTLS (conditions B4–B5 de la proposition) |
| W4 | Vision dupliquée : `vision-*` aussi dans `lumencast-rs` | Arborescence `lumencast-rs` ; rapport §6.4 | Trancher [ADR-002](https://github.com/Lumencast/lumencast-vision/blob/main/docs/adr/ADR-002-vision-canonical-home.md) (décision Mathias) ; retirer d'un côté |
| W5 | Pas de `allowedHosts` statique, pas de deny-all egress prouvé au déploiement | Proposition §2.2 (S2, S6) ; modèle ZabRender | Liste fermée versionnée des origines Solar ; test de déploiement qui exige un refus hors liste ; assert egress comme le C10 ZabRender |
| W6 | Deux wires LSDP incompatibles : LSDP/1 (spec) vs LSDP-TCP/2.0-draft2 (Solar) | [ADR-003](adr/ADR-003-lsdp-tcp-only.md) | Un seul wire, ou adaptateur livré + issue de migration + date |
| W7 | Pas de clearance Bastion avant production | Proposition §2.4 (B1–B8) ; modèle ZabRender RC8, Orion #318 | Vérifier B1–B8 une par une ; pas d'auto-déploiement avant |

## P1 — Preuve de rendu et limites honnêtes

| # | Item | Preuve | Action |
|---|---|---|---|
| W8 | Pas de preuve de parité pixel universelle Solar | Checkpoint Vision, dit explicitement | Comparaison à quatre voies (CPU / GPU / WebGL / Solar) par classe de fixture ; divergences nommées et bornées (proposition §3) |
| W9 | Pas de borne dure 10 ms pour toutes les scènes | Checkpoint Vision | Bornes de latence state-to-visible-pixels par classe de scène ; 10 ms = hypothèse à tester, pas promesse |
| W10 | Scanout physique non mesuré | Checkpoint Vision | Mesure scanout sur matériel nommé (capture haute vitesse / horodatage affichage) |
| W11 | Une seule frontière réseau nommée partout | Proposition §1 (leçon ZabRender : README vs CLAUDE contradictoires sur la frontière) | Même frontière, mêmes noms, dans README, CLAUDE.md, ADR et runbooks |
| W12 | Tokens : réutilisation du token du show si aucun token Canvas | Proposition §2.1 | Trancher : explicite et journalisé, pas silencieux |
| W13 | `presentation=compiled` reste le défaut de compatibilité Prism | [ADR-002](adr/ADR-002-solar-vision-single-render-path.md) | Test qui refuse toute admission `compiled` en mode Vision (S4) |

## P2 — Hygiène, adoption, dette

| # | Item | Preuve | Action |
|---|---|---|---|
| W14 | Bundles Solar vendus périmés dans Prism (v0.2.9–12) | Prism #784 | Purger ; un seul endroit où vit Solar, version épinglée |
| W15 | Un seul auteur visible, 0 star / 0 fork ; silence depuis 2026-11-21 (Solar et Vision) | Issues / commits lus 2026-12-08 | Adoption : intégration Prism (W1) d'abord, puis visibilité |
| W16 | Solar n'avait pas de SECURITY.md | Vérifié 2026-12-08 (404) | **Fait 2026-12-08 :** [security.md](security.md) créé dans ce pass ; reste à nommer un contact de signalement |
| W17 | READMEs de crates Vision sans tampon de statut | Vérifié 2026-12-08 (5 READMEs) | **Fait 2026-12-08 :** tampon `last verified` ajouté aux 5 READMEs de crates |
| W18 | [Documentation de Vision](https://github.com/Lumencast/lumencast-vision/tree/291bde0c61b64590c27c7c812a0aa9fb57985d67/docs/vision) sans tampon de statut | Vérifié 2026-12-10 : 4 .md avec tampon 2026-12-08 + 2 .json | **Fait 2026-12-08 :** tampon ajouté aux 4 .md ; référence mise à jour 2026-12-10 (Vision main 291bde0c) |
| W19 | Issue ouverte Solar #5 (CI bundle-size, low, depuis 2026-06-04) | Issues lues 2026-12-08 | Traiter ou fermer avec raison |

## Fait dans ce pass (2026-12-08)

- `docs/` structuré : index, `architecture/`, `contracts/`, `runbooks/`,
  `proposals/`, `security.md`, cette liste.
- ADR-002 (chemin de rendu unique) et ADR-003 (LSDP-TCP seul) publiés.
- Contrats LSDP natif et hôte Solar ↔ Vision publiés.
- Runbooks incident rendu et intégration Prism publiés.
- Proposition Solar / Vision (modèle ZabRender) publiée dans les deux
  repos sous `docs/proposals/solar-vision-security.md`.
- README racine pointe vers `docs/` (section Documentation).
- **Non fait, volontairement :** `docs/runbooks/qualification.md` local
  (brouillon) non poussé — la version live est plus complète ;
  README / CLAUDE / ARCHITECTURE brouillons locaux non poussés tels
  quels — les versions live (anglaises) font autorité.
