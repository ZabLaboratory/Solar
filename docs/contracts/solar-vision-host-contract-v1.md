# Contrat hôte Solar ↔ Vision — v1

> **Statut — dernière vérification : 2026-12-08.** `@zablab/solar` v3.0.1,
> Vision workspace v0.1.0. Contrat local, qualifié le 5 octobre 2026
> (`PASS_LOCAL_READY_FOR_PRISM_INTEGRATION`). Pas une preuve de production.

> **Nommage (décision 2026-12-11) :** **Vision** est le chapeau maître du
> rendu LSML ; la partie « Vision (moteur) » de ce contrat est son porteur
> PC/desktop, **Retina**. **Iris**, porteur mobile Android de Vision (dans
> `lumencast-vision`), n'est pas partie à ce contrat hôte. Le nom de
> fichier et les identifiants `vision` / `public/vision/` sont inchangés.

## 1. Parties et responsabilités

| Partie | Possède | Ne possède pas |
|---|---|---|
| Solar (hôte) | Connexion LSDP native ; acquisition source exacte ; manifeste Blue ; capture locale ; peer streams receive-only ; textures caméra | Rendu ; parsing LSML ; layout ; exécution Blue |
| Retina (porteur PC/desktop de Vision) | Parsing LSML / LSMLZ ; scène retained ; layout ; texte ; assets ; rendu GPU retained ; renderer CPU de référence | Fetch ; LSDP ; exécution Blue ; capture |

## 2. Acquisition de la source (fail-closed)

1. Le snapshot LSDP natif fournit l'identité faisant autorité :
   `scene_version` (hash de la révision publiée) et l'état feuille live.
2. Solar demande à ZabCanvas la révision **exacte** correspondant à ce
   `scene_version`. Toute révision différente est refusée.
3. Solar vérifie l'identité et les hashes de la réponse. Le manifeste Blue
   de la révision voyage à côté des octets LSMLZ ; il ne doit pas être
   retiré de `SceneSourceDelivery` (le LSML seul ne décrit pas chaque
   dépendance Blue validée).
4. Toute source projetée déclare l'inventaire complet des assets, polices
   comprises, par leurs chemins `assets/<sha256>.<ext>`, notamment dans
   `assets.files`. Les liens implicites hors LSML ne peuvent pas être
   devinés.
5. Une admission de source invalide laisse la scène active intacte (côté
   Vision) ; une transaction d'issue incertaine n'est pas réémise sous une
   nouvelle identité (côté Solar).

## 3. Assets Vision épinglés

- Les assets générés JS / WASM Vision sont servis depuis
  `public/vision/` et copiés dans `dist/host/vision/` uniquement par le
  build hôte. Le build librairie désactive la copie du répertoire public
  de Vite.
- Les quatre fichiers moteur / hôte sont épinglés SHA-256 dans
  `public/vision/vision-assets.json`, à partir de la révision source
  Vision signée.
- `npm run check:layout` rejette les assets Vision dupliqués, manquants ou
  modifiés, et toute collision quand l'hôte est promu racine runtime
  installée. Il tourne à la fin du build, dans `check:bundle`, avant le
  packing npm et immédiatement avant la création de l'archive de release.
- Après un changement du code Rust Vision ou du presenter, régénérer les
  assets checkés-in depuis la source `lumencast-vision` configurée, puis
  lancer `npm run check:bundle`.

## 4. Présentation et reçus

- Une mutation LSDP est vérifiée et appliquée par Solar, puis présentée
  par Vision. Les événements de réception et de présentation identifient
  la transaction et l'état natifs ; ils ne portent pas de projections
  producteur.
- Solar combine média et état sur un seul travail MessageChannel sans
  plafond RAF à 60 Hz. Vision conserve les maillages de glyphes, réutilise
  les uniforms inchangés et recompose au plus huit zones disjointes dans
  l'ordre des blends.
- Un snapshot devenu périmé pendant la préparation du rendu est relu
  (quatre tentatives bornées, vérifications de hash intactes) ; les autres
  erreurs restent visibles.
- Les feuilles caméra appartiennent à Solar et restent hors des bindings
  Vision. Les textures live sont uploadées comme `ImageBitmap` dans la
  texture déclarée par Vision ; les dimensions au-delà de 4096 sont mises
  à l'échelle proportionnellement à cette borne côté Vision.

## 5. Limites explicites du contrat

- Ce contrat ne couvre pas la composition Pulsar : Pulsar rejette encore
  les contenus surface, masque et blend non supportés.
- Il ne prouve pas la parité pixel universelle Solar, ni une borne dure
  de 10 ms pour toutes les scènes, ni le scanout physique (non mesuré).
- Il ne couvre pas l'accès authentifié en production, la caméra physique,
  WAN / TURN, la release Linux, ni le déploiement.
- La route source du Canvas déployé répondait 404 dans la preuve du
  5 octobre 2026 ; le flux mTLS / delegation broker n'a pas été exercé.

## 6. Versionnement

Toute modification incompatible de ce contrat (changement de la forme des
reçus, de l'épinglage des assets, de la règle d'acquisition exacte, ou du
chemin de présentation) exige une nouvelle version du contrat et une
requalification locale avant intégration Prism.
