# Solar — Work items vers 20/20

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1,
> verdict `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` (5 octobre 2026).
> Note groupe Solar / Vision : **14/20** (rapport complet, 8 décembre
> 2026). Objectif : 20/20. Chaque item : repo, gravité, preuve, action
> concrète. P0 = bloque la production / l'on-air ; P1 = bloque la
> confiance (preuve, parité, performance) ; P2 = hygiène et finitions.
> Rien ici n'est fait — ce sont des items à traiter, pas des faits.

## P0 — Sécurité / Production-ready

### S-P0-1 — Prouver no-fetch et `allowedHosts` statique au déploiement (modèle ZabRender)
- **Repo :** ZabLaboratory/Solar (+ Lumencast/lumencast-vision pour S1).
- **Preuve :** Solar fetch aujourd'hui deux origines (ZabCanvas via
  ZabGate, serveur LSDP natif) sans liste fermée versionnée ni test de
  déploiement ; Vision ne fetch jamais par construction, mais ce n'est
  prouvé nulle part. ZabRender, lui, prouve no-fetch / no-SSRF **au
  déploiement**, avec `allowedHosts` statique et deny-all egress C10
  asserté.
- **Action :** écrire la liste `allowedHosts` statique et versionnée
  (Canvas API, LSDP natif) ; ajouter un test de déploiement qui tente
  une origine hors liste et exige un refus journalisé ; couper le réseau
  en test d'admission Vision et exiger le succès. Voir
  [PROPOSITION-SOLAR-VISION.md](PROPOSITION-SOLAR-VISION.md) §2.2 (S1, S2, S6).

### S-P0-2 — Exercer le flux mTLS / delegation broker et lever le 404 Canvas déployé
- **Repo :** ZabLaboratory/Solar (avec ZabCanvas, ZabGate).
- **Preuve :** maturity.md, « Frontières externes » : la route source du
  Canvas **déployé** répondait 404 dans la preuve du 5 octobre 2026 ;
  le flux mTLS / delegation broker **n'a pas été exercé**.
- **Action :** publier / déployer le candidat Canvas ; exercer le flux
  broker de bout en bout (obtention et renouvellement des références,
  5 minutes) ; consigner le succès ou l'échec. Sans ça, aucune
  acquisition distante par Prism n'est prouvée. Gate d'entrée de
  l'intégration Prism (runbook `prism-integration.md`).

### S-P0-3 — Clearance Bastion avant tout auto-déploiement / on-air
- **Repo :** ZabLaboratory/Solar + Lumencast/lumencast-vision.
- **Preuve :** ZabRender a l'auto-déploiement désactivé en attendant la
  clearance Bastion RC8 ; Orion a la clearance #318 (C1–C8). Solar /
  Vision n'ont aucune clearance.
- **Action :** ouvrir une demande de clearance Bastion avec conditions
  numérotées B1–B8 (proposition §2.4) ; ne pas automatiser la release
  (assets Vision + `check:bundle`) avant son accord. Protéger le mode
  actuel (manuel et vérifié).

### S-P0-4 — Trancher LSDP/1 vs LSDP-TCP/2.0-draft2 (un seul wire, ou un adaptateur livré)
- **Repo :** écosystème (Solar, lumencast-protocol, lumencast-lsdp-native).
- **Preuve :** Solar parle LSDP-TCP/2.0-draft2 ; la spec publiée est
  LSDP/1 (WebSocket JSON). Deux wires incompatibles partagent le nom
  LSDP, sans adaptateur ni issue de migration (rapport §3, §9).
- **Action :** décision écrite : un seul wire, ou un adaptateur livré
  avec une issue de migration et une date. Tant que ce n'est pas tranché,
  Solar nomme LSDP-TCP/2.0-draft2 partout (ADR-003) et ne prétend pas
  parler LSDP/1.
- **Statut 2026-12-09 (branche `Anaïs-Recherche-solar-lsdp-2`) :** le gel
  LSDP/2.0 a tranché les noms (D-15 : TCP `lsdp.v2` / `lsdp/2.0-tcp`,
  WS `lsdp.v2-ws` texte JSON), mais pas la migration. Solar accepte
  désormais le HELLO `lsdp/2.0-tcp` en plus de draft2 (client vendored,
  pin mis à jour) et annonce toujours draft2 ; le sous-protocole WS
  n'est pas renommé (le `lsdp.v2-ws` gelé est du texte JSON, framing
  différent — le client texte-JSON B1 reste à écrire). Séquence de
  déploiement coordonnée en 5 étapes dans ADR-003 (serveur double
  acceptation + endpoint texte-JSON → B1 → bascule Solar → Orion →
  retrait draft2). Divergences ouvertes : D-9 (le hash d'arbre Solar
  rejette les entiers > 2^53 au lieu de les arrondir — le rapport
  d'impact disait « conforme de facto », c'est faux pour ce chemin) ;
  admission signée non spécifiée (format de capsule / racine de
  confiance absents du gel, voir
  `docs/contracts/signed-admission-state.md`).

### S-P0-5 — Parité Vision → Pulsar : matrice de rejets et gate on-air
- **Repo :** ZabLaboratory/Solar + Lumencast/lumencast-vision + ZabLaboratory/Pulsar.
- **Preuve :** README Solar, « Limites » : « Pulsar still rejects
  unsupported surface, mask and blend content — Vision → Pulsar parity
  is not established. » Une scène parfaite dans Vision peut être absente
  ou dégradée à l'antenne.
- **Action :** produire la matrice de rejets en exécutant les fixtures à
  travers Pulsar CEF (pas en lisant le code) ; ouvrir trois issues :
  capacité Pulsar manquante / fallback Vision explicite / interdiction
  Canvas à l'authoring ; interdire le drop silencieux (politique
  anti-drop : diagnostic `{nodeId, field, reason}`) ; gate on-air
  distinct du gate Prism. Voir proposition §4.2.

## P1 — Performance / Preuve de rendu / Stabilité

### P-P1-1 — Preuve de parité pixel à quatre voies, par classe de scène
- **Repo :** Lumencast/lumencast-vision (+ Solar).
- **Preuve :** checkpoint Vision : « does not prove universal Solar
  pixel parity » ; divergences connues documentées (insets CPU vs GPU,
  parité matériaux CPU non certifiée, trous de la matrice stroke).
- **Action :** fixtures par classe de scène (lower-third, données denses,
  caméra + texte, matériaux lourds, blends lourds, grande scène) ;
  comparaison CPU vs GPU vs WebGL vs canvas Solar, pixel-exact ou
  divergence nommée et bornée. Runbook Vision `qualification.md`.

### P-P1-2 — Bornes de latence par classe de scène + scanout physique mesuré
- **Repo :** Lumencast/lumencast-vision (+ Solar).
- **Preuve :** checkpoint : « no hard 10 ms bound for all scenes » ;
  « physical screen scanout was not measured » ; critère 120/s = soumission
  Vision + copie du front canvas, pas du scanout.
- **Action :** mesurer state-to-visible-pixels par classe (compteurs
  `RenderStats`) ; publier la borne mesurée par classe, pas une borne
  universelle 10 ms non tenue ; mesurer le scanout (capture haute vitesse
  ou horodatage d'affichage) sur matériel nommé.

### P-P1-3 — Intégration Prism (le chantier principal)
- **Repo :** ZabLaboratory/Solar (+ Prism, Orion, ZabCanvas).
- **Preuve :** statut : « not yet integrated into Prism » ; maturity.md
  § « Ce que Prism doit intégrer » (7 points) ; bundles Solar vendus
  périmés dans Prism (Prism #784, v0.2.9–12).
- **Action :** suivre le runbook `docs/runbooks/prism-integration.md`
  (pré-requis → 7 étapes → gates de sortie) ; purger d'abord les bundles
  vendus ; verdict `PASS_PRISM_INTEGRATION` consigné avec hashes. Ne
  pas confondre avec un verdict de production.

### P-P1-4 — Requalifier la rafale immédiate (ou la retirer des revendications)
- **Repo :** ZabLaboratory/Solar.
- **Preuve :** maturity.md : la rafale historique (512 ACK natifs en
  507 ms, 108 événements intermédiaires avant resynchronisation) « n'est
  pas requalifiée par le test cadencé » ; livraison exhaustive du tampon
  d'abonnement et temps interne d'application du serveur non déduits de
  la preuve.
- **Action :** requalifier la rafale immédiate avec un harnais daté, ou
  retirer toute revendication qui en dépend. Ne pas laisser un chiffre
  historique circuler comme s'il était courant.

### S-P1-5 — Une seule frontière réseau, nommée identiquement partout
- **Repo :** ZabLaboratory/Solar.
- **Preuve :** leçon ZabRender : README vs CLAUDE contradictoires sur la
  frontière réseau (`zab-internal` vs `zabrender-internal`) — le README
  est périmé sur le point de sécurité le plus important.
- **Action :** nommer la frontière réseau Solar / serveur natif une seule
  fois, identiquement dans README, CLAUDE.md, ADR et runbooks ; ajouter
  une vérification (`check:architecture` ou équivalent) qui rejette une
  divergence de nom.

### S-P1-6 — Binaire serveur natif vérifié et non-root, comme les assets Vision
- **Repo :** ZabLaboratory/Solar (+ lumencast-lsdp-native).
- **Preuve :** Solar vérifie déjà les assets Vision SHA-256
  (`check:bundle`) ; le binaire du serveur LSDP natif n'a pas de
  vérification équivalente documentée dans Solar.
- **Action :** étendre la vérification d'épingle au binaire natif
  (digest, version épinglée, pas `latest`) ; exécution non-root ;
  documenter dans le contrat LSDP natif.

## P2 — Ajustements / Innovation

### A-P2-1 — Fermer Solar #5 (CI bundle-size)
- **Repo :** ZabLaboratory/Solar, issue #5 (ouverte 2026-06-04, basse
  priorité, seule issue ouverte).
- **Preuve :** `scripts/check-bundle-size.mjs` assert des chunks
  (`tree`, `status-pill`, …) qui viennent du chunking interne de
  `@lumencast/runtime`, pas de Solar : un minor du runtime peut casser
  la CI sans changement Solar.
- **Action :** sommer contre un budget global gz unique, OU épingler
  `@lumencast/runtime` plus strictement que `^0.1.0`. Choisir, implémenter,
  fermer l'issue.

### A-P2-2 — Synchronisation au lancement et stockage par compte (Prism)
- **Repo :** ZabLaboratory/Solar (+ Prism).
- **Preuve :** README : « Launcher synchronization and account-scoped
  local source storage remain an integration task. » ; cache IndexedDB :
  persistance interprocessus non prouvée.
- **Action :** dans l'intégration Prism, choisir le cache commun par
  compte et prouver sa persistance interprocessus, ou documenter le
  choix du cache disque immuable (qualifié entre processus) et ses
  limites.

### A-P2-3 — Caméra WAN / TURN et release Linux
- **Repo :** ZabLaboratory/Solar.
- **Preuve :** maturity.md : caméra qualifiée en WebRTC local ; WAN /
  TURN et release Linux hors des preuves Windows.
- **Action :** qualifier WAN / TURN et la release Linux, ou déclarer
  explicitement le périmètre Windows / local et ses conséquences pour
  Prism.

### I-P2-4 — Innovation : généraliser les budgets bornés + compteurs comme contrat de performance
- **Repo :** Lumencast/lumencast-vision (puis Orion, Pulsar).
- **Preuve :** Vision expose déjà des budgets bornés et des compteurs
  réels (`RenderStats`) — rare dans l'écosystème, où les benchmarks sont
  « TBD » partout (Go, Rust, Vision, Solar).
- **Action :** si la preuve de rendu (§3 de la proposition) fait ses
  preuves, proposer le même pattern (budgets + compteurs + fixtures par
  classe) comme contrat de performance pour Orion et Pulsar, au lieu de
  benchmarks « TBD ».

### I-P2-5 — Innovation : la preuve de rendu à quatre voies comme signature du groupe
- **Repo :** Lumencast/lumencast-vision + ZabLaboratory/Solar.
- **Preuve :** aucun autre composant de l'écosystème ne produit une
  preuve de rendu de ce niveau ; c'est ce qui fera passer Solar / Vision
  de « qualifié localement » à « digne de l'antenne ».
- **Action :** publier la matrice de parité et la matrice de rejets
  Pulsar comme des artefacts versionnés, au même titre que les contrats.
  C'est le livrable différenciant du groupe.

## Ce qui peut être fusionné / assimilé

- **Fusionner :** Vision en un seul endroit (ADR-002 Vision : ce repo est
  la maison canonique ; retirer les `vision-*` de `lumencast-rs`). Un
  moteur, une qualification, un épinglage.
- **Assimiler :** le modèle ZabRender (propriétés prouvées au déploiement,
  pas le code PNG hors-ligne) et la politique anti-drop du compiler JS
  (appliquée à la parité Pulsar).
- **Ne pas fusionner :** Solar et Vision (séparation hôte / moteur déjà
  propre) ; LSDP/1 et LSDP-TCP/2.0 par la force (trancher d'abord, voir
  S-P0-4).
- **Ne pas assimiler :** les faiblesses de ZabRender (scaffold gelé,
  README vs CLAUDE contradictoires sur la frontière réseau).
