# Proposition Solar / Vision — sécurité, preuve de rendu, sandbox, bornes de performance, parité pixel, plan d'intégration Prism

> **Statut — dernière vérification : 2026-12-08.**
> Solar `@zablab/solar` v3.0.1 (`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION`,
> 5 octobre 2026) ; Vision workspace v0.1.0, Rust 1.93, 13 crates.
> **Proposition, pas une décision.** Rien ici n'est revendiqué comme
> fait, livré ou approuvé. Les faits cités sont ceux lus dans les deux
> repos et dans le rapport complet du 8 décembre 2026 (note groupe
> Solar / Vision : 14/20). Le modèle de référence est ZabRender — voir
> §1. Ce document vit dans les deux repos (Solar et lumencast-vision) :
> toute divergence entre les deux copies doit être résolue en faveur
> d'une version unique, dans Solar.
> Emplacement : `docs/proposals/solar-vision-security.md` dans les deux repos.

## 0. Thèse en une page

Solar et Vision sont le cœur de rendu de la pile, et ils sont sains :
un seul moteur (Vision), un seul hôte (Solar), une articulation tranchée
et prouvée localement. Ce qui manque n'est pas un moteur — c'est tout ce
qui transforme un moteur qualifié localement en un composant de production
digne de confiance : un modèle de sécurité écrit et prouvé au déploiement,
une preuve de rendu qui ne repose pas sur un seul fixture, des bornes de
performance mesurées par classe de scène, une parité pixel démontrée
jusqu'à Pulsar, et une intégration Prism avec des gates explicites.

ZabRender est le modèle à copier — pas parce qu'il rend des scènes en
direct (il ne fait que du PNG hors-ligne), mais parce que c'est le seul
composant de l'écosystème dont la sécurité est formulée comme des
propriétés prouvées au déploiement plutôt que comme des intentions. La
proposition ci-dessous applique ses propriétés, une par une, à
Solar / Vision — en disant à chaque fois ce qui se transpose tel quel, ce
qui doit être adapté, et ce qui ne s'applique pas.

## 1. Le modèle ZabRender — ce qui est copié, et d'où ça vient

Faits lus dans le rapport complet du 8 décembre 2026 (§7.6, §8.9) :

- ZabRender rend un `RenderBundle` Lumencast en PNG 1920×1080 dans
  Chromium Playwright durci, **sans jamais fetcher** ; `POST /render`,
  `GET /health`, port 4011, stateless, sans DB ni secret.
- **No-fetch / no-SSRF prouvé au déploiement** (pas seulement affirmé
  dans le code) ; `allowedHosts` statique ; sandbox Chromium conservée.
- Conteneur **non-root épinglé par digest** ; déploiement qui **assert
  le deny-all egress C10**.
- **Auto-déploiement désactivé** en attendant la **clearance Bastion RC8**.
- Faiblesses connues du modèle, à ne pas copier : scaffold gelé depuis le
  2026-06-20 (8 commits le même jour) ; incohérence README vs CLAUDE sur
  la frontière réseau (`zab-internal` vs `zabrender-internal`) — le README
  est périmé sur le point de sécurité le plus important ; câblage
  topologique « owned by Keeper ».

### Tableau de transposition

| Propriété ZabRender | Transposition Solar / Vision | Statut |
|---|---|---|
| No-fetch / no-SSRF prouvé au déploiement | Vision ne fetch jamais (déjà vrai par construction) ; Solar ne fetch que deux origines nommées (ZabCanvas via ZabGate, serveur LSDP natif) — à prouver au déploiement, pas seulement dans le code | À faire (P0) |
| `allowedHosts` statique | Liste fermée et versionnée des origines autorisées pour Solar (Canvas API, LSDP natif) et des sources d'assets LSML ; toute autre origine refusée, fail-closed | À faire (P0) |
| Sandbox Chromium conservée | CEF / Pulsar : sandbox conservée, pas désactivée pour « faire passer » un rendu ; toute désactivation = incident documenté | À faire (P0) |
| Conteneur non-root épinglé par digest | Serveur LSDP natif + hôte Solar packagé : image / binaire non-root, épinglé par digest, vérifié comme Solar vérifie déjà les assets Vision SHA-256 | À faire (P1) |
| Déploiement qui assert le deny-all egress C10 | Le déploiement Prism / Solar assert l'egress : aucune sortie réseau hors liste fermée, testée au déploiement | À faire (P0) |
| Clearance Bastion avant auto-déploiement | Pas d'auto-déploiement de Solar / Vision en production sans clearance Bastion explicite, avec conditions numérotées comme RC8 | À faire (P0) |
| Auto-déploiement désactivé en attendant | Le chemin de release actuel (assets Vision régénérés + `check:bundle`) reste manuel et vérifié ; ne pas l'automatiser avant la clearance | Déjà vrai — à protéger |
| README vs CLAUDE contradictoires sur la frontière | **Ne pas reproduire** : une seule frontière réseau nommée, identique dans README, CLAUDE.md, ADR et runbooks | À faire (P1) |

## 2. Modèle de sécurité proposé — Solar / Vision

### 2.1 Frontières (une seule version de la vérité)

1. **Frontière source** : ZabCanvas → Solar. Seule origine : l'API
   Canvas via ZabGate (`/canvas/api/v1` par défaut). Authentification :
   token Canvas dédié, ou réutilisation du token du show si aucun token
   Canvas n'est configuré (comportement actuel — à trancher : la
   réutilisation du token du show doit être explicite et journalisée,
   pas silencieuse).
2. **Frontière état** : serveur LSDP natif Rust → Solar.
   LSDP-TCP/2.0-draft2, binding WebSocket draft2. Le serveur est la
   seule autorité d'état ; Solar ne lit aucune identité de scène hors
   LSDP.
3. **Frontière rendu** : Solar → Vision. Octets LSML / LSMLZ + assets
   déjà acquis et vérifiés ; aucun fetch par Vision, jamais.
4. **Frontière présentation** : Vision → CEF / Prism / Pulsar. Canvas
   frontal complet ; Pulsar compose et diffuse.
5. **Frontière caméra** : capture locale + peer streams receive-only.
   Les feuilles caméra appartiennent à Solar, hors bindings Vision.

Chaque frontière nomme son protocole, son authentification, et ce qui
est refusé. Une frontière sans mécanisme de refus écrit n'est pas une
frontière.

### 2.2 Propriétés à prouver (pas à affirmer)

| # | Propriété | Preuve exigée |
|---|---|---|
| S1 | Vision ne fetch jamais | Test d'admission avec réseau coupé + revue de dépendances (aucune dépendance réseau dans les 13 crates) ; répété à chaque release |
| S2 | Solar ne fetch que les origines nommées | Liste `allowedHosts` statique et versionnée ; test de déploiement qui tente une origine hors liste et exige un refus ; journalisation du refus |
| S3 | Aucune source non vérifiée n'est présentée | Hash mismatch ou manifeste Blue absent → scène non présentée, arrêt consigné (déjà le comportement revendiqué — à couvrir par un test de non-régression) |
| S4 | Aucun bundle compilé n'est rendu | Le chemin `presentation=compiled` est un défaut de compatibilité Prism actuel ; un test refuse toute admission `compiled` en mode Vision |
| S5 | Les tokens ne traversent pas le renderer | Token show / Canvas jamais dans les logs de frontière, jamais dans les événements de présentation, jamais dans Vision |
| S6 | Egress deny-all au déploiement | Le déploiement (Prism installé + serveur natif) assert l'egress : tentative de sortie hors liste fermée → échec du déploiement, comme le C10 de ZabRender |
| S7 | Binaires et assets épinglés | Assets Vision SHA-256 (`check:bundle`, déjà en place) + binaire serveur natif vérifié comme Solar vérifie déjà ses assets ; version épinglée, pas `latest` |
| S8 | Sandbox conservée | CEF / Pulsar : sandbox active dans la configuration qualifiée ; toute désactivation = incident documenté avec raison et durée |

### 2.3 Ce que Solar / Vision ne doivent pas devenir

- Pas de serveur d'ingest de production dans Vision (`vision serve`
  reste loopback ; toute exposition exige une trust boundary revue
  séparément — déjà écrit dans SECURITY.md, à faire respecter).
- Pas de credentials dans Solar : pas de secret en dur, pas de token
  dans les preuves `evidence/`, pas de token dans les logs.
- Pas de debug-bypass : le mode debug-bypass de ZabGate (utilisé par
  Companion) ne doit jamais devenir un chemin d'accès à Solar / Vision.
- Pas de JWT HS256 à secret partagé introduit ici : si une
  authentification de service est ajoutée entre Solar et le serveur
  natif, elle suit le modèle mTLS workload déjà utilisé ailleurs
  (Orion / ZabGate), pas un secret partagé.

### 2.4 Clearance Bastion (proposée)

Comme ZabRender (RC8) et Orion (#318, conditions C1–C8) : **aucun
déploiement automatique de Solar / Vision en production sans clearance
Bastion explicite**, avec conditions numérotées, vérifiables une par une :

- B1 — `allowedHosts` statique en place et testée au déploiement.
- B2 — Egress deny-all asserté au déploiement.
- B3 — Assets Vision et binaire natif épinglés par digest / SHA-256.
- B4 — Flux mTLS / delegation broker exercé (aujourd'hui non exercé).
- B5 — Route source Canvas déployée répondant (aujourd'hui 404).
- B6 — Parité Pulsar : matrice de rejets établie (voir §4).
- B7 — Preuve de parité pixel et bornes de performance par classe de
  scène (voir §3–§4).
- B8 — Runbook incident rendu relu et rejoué une fois en conditions
  d'intégration Prism.

Tant que la clearance n'est pas accordée, le mode reste : qualification
locale + intégration Prism manuelle et vérifiée. C'est le statut actuel —
il doit être protégé, pas contourné.

## 3. Preuve de rendu — ce qui existe, ce qui manque

### 3.1 Ce qui existe (solide, à préserver)

- Qualification Solar du 5 octobre 2026 : 512 transactions cadencées sur
  2500 ms, 137 puis 144 états distincts / s, 60 images / 60 valeurs de
  compteur vérifiées image par image, 191–192 tests Solar, 144 tests Rust
  Vision + 13 tests JS.
- Oracle GPU natif Vision : 40 comparaisons RGBA exactes.
- Matrices pixel : 16 modes de blend à trois opacités ; matrice stroke ;
  matrices image.
- Budgets bornés et exposés par compteurs (`RenderStats`).

### 3.2 Ce qui manque (le plan de preuve)

1. **Fixtures par classe de scène** (versionnées, checkées-in) : lower-third
   simple ; scène de données dense (échelle template-stats) ; caméra +
   texte ; matériaux lourds (noise / texture / glass) ; blends lourds
   (16 modes) ; grande scène — en distinguant admission et rendu
   complet, comme le checkpoint l'exige.
2. **Comparaison à quatre voies par fixture** : CPU de référence vs GPU
   retained vs WebGL vs canvas frontal Solar — pixel-exact, ou divergence
   nommée et bornée (les divergences connues existent déjà : insets CPU
   vs GPU, parité matériaux CPU non certifiée, trous de la matrice
   stroke). Une divergence enregistrée avec sa cause et sa borne vaut
   mieux qu'une parité affirmée sans fixture.
3. **Latence state-to-visible-pixels par classe de scène**, avec les
   compteurs `RenderStats` (`composition_passes`,
   `reused_composition_contributions`, `uniform_uploads`,
   `reused_uniform_uploads`). Publier la borne mesurée par classe ; ne
   pas publier de borne universelle 10 ms tant que chaque classe ne la
   tient pas — et si aucune borne universelle ne tient, le dire et
   publier les bornes par classe.
4. **Scanout physique mesuré** (capture haute vitesse ou horodatage
   d'affichage) sur le matériel nommé. Les signaux de complétion GPU ne
   sont pas du scanout.
5. **Anti-preuve-faussement-verte** : chaque harnais échoue bruyamment
   quand il ne s'exécute pas (leçon de l'incident protocole #40 : job
   interop « pass » sans jamais exécuter un scénario). Aucun `|| true`,
   aucun exit 0 sur `n/a`, aucun verdict semé. Le runbook de
   qualification Vision détaille les étapes et les gates.

## 4. Parité pixel et parité Pulsar

### 4.1 Parité pixel (Vision interne + Solar)

- **Gate P-parité** : aucune revendication de parité tant que chaque
  classe de fixture n'a pas sa comparaison à quatre voies consignée
  (CPU / GPU / WebGL / Solar), avec matériel et profil navigateur fixes.
- Les matrices existantes (blend, stroke, image) sont étendues fixture
  par fixture, pas remplacées.
- La parité n'a pas besoin d'être universelle pour être utile : une
  parité démontrée sur les classes de scènes réellement diffusées, avec
  les classes non couvertes nommées, est une preuve honnête. Une parité
  « universelle » affirmée sans fixture est un mensonge.

### 4.2 Parité Vision → Pulsar (le P0)

C'est le point le plus important de cette proposition, et le moins
avancé : **Pulsar rejette encore les contenus surface, masque et blend
non supportés**. Tant que ce n'est pas traité, une scène peut être
parfaite dans Vision et absente ou dégradée à l'antenne.

Plan proposé :

1. **Matrice de rejets** : pour chaque primitive / effet LSML (surfaces,
   masques, blends, matériaux, strokes, instances, repeats), consigner
   dans une matrice versionnée : accepté par Vision / accepté par Pulsar
   / rejeté par Pulsar (avec le message de rejet exact). La matrice est
   produite en exécutant les fixtures à travers Pulsar CEF, pas en
   lisant le code.
2. **Trois issues, pas une** : (a) ce que Pulsar doit accepter
   (capacité manquante, côté Pulsar) ; (b) ce que Vision doit dégrader
   proprement (fallback nommé, jamais silencieux) ; (c) ce que
   ZabCanvas doit interdire à l'authoring pour l'antenne (validation
   `presentation=vision` + profil Pulsar).
3. **Règle de dégradation** : tout contenu rejeté par Pulsar est soit
   accepté après travail Pulsar, soit dégradé par un fallback explicite
   et visible dans la scène (jamais de drop silencieux — appliquer ici
   la politique anti-drop du compiler JS : tout champ spec'd non honoré
   ⇒ diagnostic `{nodeId, field, reason}`), soit interdit à l'authoring.
   Le drop silencieux est interdit.
4. **Gate on-air** : aucune scène contenant un élément de la matrice de
   rejets ne part à l'antenne sans décision explicite. Ce gate est
   distinct du gate d'intégration Prism : Prism peut intégrer Solar
   avant que Pulsar soit à parité, mais l'on-air ne peut pas.

## 5. Sandbox et déploiement

- **CEF / Pulsar** : sandbox conservée dans la configuration qualifiée.
  La qualification locale a été faite dans Pulsar CEF avec caméra
  physique ; la configuration sandbox de cette qualification est la
  configuration de référence. Toute dérogation est documentée comme un
  incident, avec raison et durée.
- **Serveur LSDP natif** : binaire packagé, vérifié comme Solar vérifie
  ses assets Vision ; exécution non-root ; aucune sortie réseau hors
  liste fermée (deny-all egress asserté au déploiement, cf. §2.2 S6).
- **Hôte Solar packagé** : mêmes règles — assets épinglés, pas de
  `latest`, pas de fetch hors liste.
- **Release** : une release Vision n'est complète que lorsque Solar a
  régénéré ses assets et que `npm run check:bundle` est vert sur les
  nouveaux assets. Une release Solar n'est complète que lorsque la
  qualification locale est rejouée sur le candidat exact. Pas
  d'auto-déploiement avant clearance Bastion (§2.4).

## 6. Bornes de performance (proposées comme cibles, pas comme faits)

Ces chiffres sont des **cibles à mesurer**, pas des résultats. Chaque
cible non mesurée reste « TBD » — et un « TBD » affiché vaut mieux qu'un
chiffre inventé.

| Mesure | Cible proposée | État |
|---|---|---|
| États distincts / s (scène de référence, cadence 512 / 2500 ms) | ≥ 120 états / s en fenêtres fixes de 1000 ms | Mesuré localement : 137 puis 144 — à re-mesurer par classe de scène |
| Latence state-to-visible-pixels | Borne par classe de scène ; 10 ms comme hypothèse à tester, pas comme promesse | Non mesurée (pas de borne dure pour toutes les scènes) |
| Scanout physique | Mesuré sur matériel nommé | Non mesuré |
| Admission grande scène | Temps d'admission vs temps de rendu complet, distingués | Non mesurée |
| Mémoire | Budgets existants respectés (fonts 1 GiB, images 128 MiB, glyph cache 8 MiB, composition 64 MiB) | Bornes en place, à surveiller en charge |
| Charge LSDP | 512 transactions sans resynchronisation (déjà prouvé en cadencé) ; rafale immédiate à requalifier | Partiel : la rafale historique (512 ACK en 507 ms, 108 événements avant resynchronisation) n'est pas requalifiée |

## 7. Plan d'intégration Prism (phases)

**Phase 0 — Pré-requis (avant de toucher à Prism).**
Purger les bundles Solar vendus périmés dans Prism (Prism #784,
v0.2.9–12). Publier / déployer le candidat ZabCanvas (route source
déployée en 404). Figer la matrice de rejets Pulsar (au moins une
première passe).

**Phase 1 — Intégration locale Prism (gates de sortie dans le runbook
Solar `prism-integration.md`).**
Serveur natif packagé commun ; synchronisation source / assets /
programme / déclarations au lancement, stockage stable par compte ;
sélection Program / Preview via `orion.scene-control.v1` ; suivi
`observed` et acquittement renderer ; flux mTLS / delegation broker
exercé ; cycle complet installé prouvé, mise à jour incluse. Verdict :
`PASS_PRISM_INTEGRATION` — qui ne couvre que Prism.

**Phase 2 — Preuve de rendu (en parallèle).**
Fixtures par classe, comparaison à quatre voies, latence par classe,
scanout mesuré. Verdict de parité séparé.

**Phase 3 — Parité Pulsar.**
Matrice de rejets → travail Pulsar / fallbacks Vision / interdictions
Canvas. Gate on-air distinct.

**Phase 4 — Clearance Bastion et production.**
Conditions B1–B8 (§2.4) vérifiées une par une. Alors seulement :
auto-déploiement envisageable, et on-air envisageable. Pas avant.

## 8. Ce qui peut être fusionné, assimilé, où innover

- **Fusionner : Vision en un seul endroit.** Trancher ADR-002 (ce repo
  est la maison canonique ; retirer les `vision-*` de `lumencast-rs`).
  C'est la fusion la plus rentable de l'écosystème : un moteur, une
  qualification, un épinglage.
- **Assimiler : le modèle ZabRender.** Pas le code (PNG hors-ligne ≠
  rendu live), mais ses propriétés prouvées au déploiement : no-fetch,
  `allowedHosts` statique, deny-all egress asserté, conteneur non-root
  épinglé par digest, clearance avant auto-déploiement. C'est de
  l'assimilation de culture de preuve, pas de la réutilisation de code.
- **Assimiler : la politique anti-drop du compiler JS.** L'appliquer à
  la parité Pulsar (§4.2) : rien n'est droppé silencieusement.
- **Ne pas fusionner : Solar et Vision.** Ils sont déjà séparés
  proprement (hôte / moteur) ; les fusionner recréerait le double
  moteur que l'analyse a écarté.
- **Ne pas fusionner : LSDP/1 et LSDP-TCP/2.0 par la force.** Trancher
  d'abord (un seul wire, ou un adaptateur livré avec issue de migration
  et date) ; fusionner deux wires incompatibles sans adaptateur, c'est
  casser les deux.
- **Innover :** la preuve de rendu à quatre voies avec matrices de
  rejets Pulsar est le chantier différenciant — personne d'autre dans
  l'écosystème ne produit une preuve de rendu de ce niveau, et c'est
  elle qui fera passer Solar / Vision de « qualifié localement » à
  « digne de l'antenne ». Deuxième innovation : les budgets bornés et
  exposés par compteurs (`RenderStats`) comme contrat de performance
  plutôt que comme tuning interne — à généraliser aux autres runtimes
  (Orion, Pulsar) si elle fait ses preuves ici.
