# ADR-002 — Un seul chemin de rendu : Solar héberge, Vision rend

- **Statut : Accepté — dernière vérification 2026-12-08.**
- **Repo :** ZabLaboratory/Solar, `@zablab/solar` v3.0.1.
- **Remplace comme contrat courant :** `docs/adr/001-dual-build-host-bundle.md`
  (historique — il décrit une implémentation antérieure, pas le runtime
  courant ; le conserver comme trace, ne pas s'en servir comme instruction).

> **Amendement de nommage (décision 2026-12-11, sans changement de
> décision) :** **Vision** est désormais le chapeau maître du rendu LSML.
> Le porteur PC/desktop visé par cet ADR — présenté ci-dessous comme
> « Vision » — s'appelle **Retina** ; c'est lui que Solar héberge. **Iris**
> est le porteur mobile Android de Vision (dans `lumencast-vision`, base
> pour construire d'autres apps) et n'est pas dans le périmètre de Solar.
> Le corps de l'ADR ci-dessous est conservé tel quel comme trace de la
> décision ; seuls les noms de porteur ont changé.

## Contexte

Le rapport d'analyse initial (8 décembre 2026) posait comme risque n°1 du
groupe Solar / Vision un possible double moteur de rendu : Solar (TypeScript,
rendu de scènes, CEF) et Vision (Rust, rendu GPU retained). La lecture
complète des deux repos a tranché : il n'y a pas de double moteur.

## Décision

- **Vision est le seul moteur de rendu** de la pile Lumencast / Zab :
  parsing LSML / LSMLZ, scène retained, layout, texte, assets, rendu GPU
  retained (et renderer CPU de référence).
- **Solar est le client LSDP côté hôte** : connexion LSDP native,
  acquisition de la source exacte par `scene_version` auprès de ZabCanvas,
  manifeste Blue épinglé, capture locale, peer streams receive-only,
  textures caméra. Solar ne rend rien lui-même.
- Un changement de scène est une **transition d'état LSDP**, pas un
  re-rendu compilé. Solar charge la version épinglée par le snapshot
  entrant, applique les mutations en file, puis présente la nouvelle scène
  Vision.
- L'ancien renderer React, le chemin bundle compilé, l'atlas / overlay et
  le sideband de prévisualisation éditable sont supprimés et ne doivent pas
  être réintroduits.

## Conséquences

- Toute nouvelle fonctionnalité de rendu va dans Vision (ou dans son
  contrat d'admission), jamais dans Solar.
- Toute nouvelle fonctionnalité de transport / acquisition / capture va
  dans Solar, jamais dans Vision (Vision ne fetch pas, ne parle pas LSDP).
- Les assets JS / WASM Vision sont épinglés SHA-256 dans Solar
  (`public/vision/vision-assets.json`, vérifiés par
  `npm run check:bundle`) ; régénérer après chaque changement Rust Vision
  ou presenter.
- Le défaut historique `presentation=compiled` de ZabCanvas ne sert que la
  compatibilité du Prism actuel ; le chemin cible est
  `presentation=vision`.
- Preuve : qualification locale du 5 octobre 2026,
  `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` ; Vision PR #1 mergée, assets
  Vision SHA-256 épinglés dans Solar.

## Ce qui reste ouvert

- La parité Vision → Pulsar n'est pas établie (Pulsar rejette surfaces /
  masques / blends non supportés) — voir WORK-ITEMS.md, P0.
- Pas de preuve de parité pixel universelle Solar, pas de borne dure 10 ms
  pour toutes les scènes — voir WORK-ITEMS.md, P1.
