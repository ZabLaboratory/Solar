# LSDP Signed Capsule v1 — format de capsule signée + racine de confiance

**Statut :** proposition implémentée en branches de recherche, 2026-12-09
(chantier 4/7, ordre Mathias 2026-12-09 18:35 CET). Non activée en production,
aucune clé de production générée. Ce document est miroir dans
`lumencast-lsdp-native`, `lumencast-vision` et `Solar` (contenu identique) ;
en cas de divergence, la version du repo `lumencast-protocol` (à y verser
au merge) fait foi.

**Problème :** le gel LSDP/2.0 + LSML 1.2 ne spécifie aucun format de
signature. Aujourd'hui `scene_version` (SHA-256) prouve l'intégrité, pas
l'authenticité : n'importe qui peut recalculer le hash d'un bundle bien
formé et le faire admettre. L'admission signée était inexistante partout
(natif : capsule = simple présence d'un identifiant ; Vision : helper
`signed_source()` trompeur, SHA-256 seulement ; Solar : `requireLSML` ne
vérifie que le format, bypass `provenance`).

## 1. Principes

1. **On signe les octets transportés, pas le document logique.** Le hash
   signé est le SHA-256 des octets exacts du payload (`scene.lsml`) tels
   que reçus. Aucune re-canonisation à la vérification : le format est
   donc **indépendant de D-9 / #41** (arrondi des nombres). La
   `scene_version` reste un contrôle d'identité séparé, propre à chaque
   consommateur (Vision : hash JCS canonique ; natif : hash des octets
   stockés ; Solar : hash canonique avec `scene_version` zéroïsée).
   Conséquence assumée : une même scène re-sérialisée avec d'autres
   octets exige une nouvelle signature.
2. **Capsule détachée.** La capsule est un document JSON séparé du
   payload (`capsule.json`, frère de `scene.lsml` dans l'archive LSMLZ,
   ou side-car). Aucune forme « enveloppe avec payload embarqué » :
   elle rendrait le hash ambigu (octets du payload re-sérialisés).
3. **Ed25519, une seule primitive.** Pas d'ECDSA/RSA en v1. Vérification
   via `ring` (Rust) et `node:crypto` (TypeScript) — aucune nouvelle
   dépendance externe.
4. **Fail-closed partout.** Capsule absente, mal formée, hash différent,
   clé inconnue / révoquée / hors fenêtre de validité, signature
   invalide → refus. Aucun repli silencieux vers l'admission non signée.
5. **Legacy explicite et opt-in.** Les bundles non signés sont refusés
   par défaut. Un mode `allow_unsigned_legacy` existe uniquement pour
   l'authoring local / dev, défaut `false`, journalisé à chaque usage,
   jamais activable sur le chemin antenne.

## 2. Format de la capsule (`lsdp-signed-capsule/1`)

Fichier `capsule.json` (UTF-8, objet JSON, champs inconnus **rejetés**) :

```json
{
  "format": "lsdp-signed-capsule/1",
  "alg": "Ed25519",
  "key_id": "zabcanvas-2026-01",
  "payload_sha256": "<64 hex minuscules, sans préfixe>",
  "issued_at": "2026-12-09T18:00:00Z",
  "signature": "<base64 standard, 64 octets>"
}
```

- `format` : exactement `lsdp-signed-capsule/1`.
- `alg` : exactement `Ed25519`.
- `key_id` : `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`. Ce charset fermé garantit
  que l'entrée de signature ne contient jamais de caractère à échapper.
- `payload_sha256` : SHA-256 hexadécimal minuscule des octets du payload.
- `issued_at` : optionnel, RFC 3339. S'il est présent, il doit être
  syntaxiquement valide ; il sert à l'audit, pas à l'expiration
  (l'expiration vit dans la racine de confiance, §3).
- `signature` : base64 standard (avec `=` final), décodant en
  exactement 64 octets.

### Entrée de signature (signing input)

Octets exacts, sans espace superflu, clés triées (déjà l'ordre alphabétique) :

```
{"alg":"Ed25519","format":"lsdp-signed-capsule/1","key_id":"<key_id>","payload_sha256":"<hex>"}
```

La signature est `Ed25519.sign(clé privée, signing_input)`. Signer
l'en-tête + le hash du payload (et non le payload lui-même) lie la
signature au contenu par le hash tout en gardant l'entrée de signature
courte et canonique par construction — aucune implémentation JCS n'est
requise pour signer ou vérifier.

## 3. Racine de confiance (`lsdp-trust-roots/1`)

Fichier JSON chargé par chaque vérifieur (chemin en configuration,
jamais embarqué dans le bundle — un bundle ne désigne jamais sa propre
clé de confiance) :

```json
{
  "format": "lsdp-trust-roots/1",
  "keys": [
    {
      "key_id": "zabcanvas-2026-01",
      "public_key_b64": "<base64 standard, 32 octets>",
      "role": "zabcanvas",
      "valid_from": "2026-12-01T00:00:00Z",
      "valid_until": null,
      "status": "active"
    }
  ],
  "revoked_key_ids": []
}
```

- `public_key_b64` : clé publique Ed25519 brute (32 octets), base64 standard.
- `role` : émetteur (`zabcanvas`, …). En v1, tout rôle présent dans la
  racine est autorisé pour toute scène ; le périmètre par scène est hors
  scope (à trancher : Prism ou la racine elle-même).
- `status` : `active` (vérifie), `retiring` (vérifie encore, le
  producteur ne doit plus signer avec), `revoked` (refuse).
- `valid_from` / `valid_until` : fenêtres optionnelles (RFC 3339).
  Hors fenêtre → refus.
- `revoked_key_ids` : liste explicite, ceinture + bretelles avec
  `status: revoked`. Un `key_id` révoqué est refusé même si une entrée
  `keys` l'annonce encore `active` (la révocation gagne toujours).

### Rotation des clés (procédure, pas de code)

1. Générer la clé N+1 hors ligne (HSM / machine de signature ZabCanvas,
   jamais sur le VPS ni dans un repo). Publier sa publique dans la racine
   (`status: active`, `valid_from` = date de bascule).
2. Fenêtre de chevauchement : ZabCanvas signe avec N+1 ; les vérifieurs
   acceptent N et N+1 (les deux `active`).
3. Passer N en `retiring` (les capsules N déjà émises restent valides),
   puis en `revoked` + ajout à `revoked_key_ids` après expiration de la
   dernière capsule N (durée de vie d'une scène en antenne à définir ;
   défaut recommandé : révocation après 30 jours).
4. Redéployer la racine sur les trois vérifieurs **avant** la bascule de
   signature — ordre inverse = refus massif fail-closed.
5. Une clé compromise : révocation immédiate (statut + liste), sans
   attendre la fenêtre. Aucune rotation ne passe par le bundle.

**Décisions à trancher par Mathias :** qui détient la clé de production
(ZabCanvas ? une autorité dédiée ?), où vit la racine en production
(fichier déployé ? endpoint ?), durée de vie des clés, périmètre par
rôle/scène, et date d'activation (voir §6).

## 4. Algorithme de vérification (identique Rust / TS)

Entrées : octets du payload, octets de `capsule.json`, racine de confiance.
Sortie : `Ok(key_id)` ou refus avec motif (jamais de détail secret ;
le diagnostic ne contient ni clé ni signature).

1. Parser la capsule (JSON strict, objet, aucun champ inconnu).
2. `format == "lsdp-signed-capsule/1"`, `alg == "Ed25519"`, `key_id`
   conforme au charset, `payload_sha256` = 64 hex minuscules,
   `signature` = base64 de 64 octets, `issued_at` valide si présent.
3. `SHA-256(payload) == payload_sha256`, sinon refus `HASH_MISMATCH`.
4. Chercher `key_id` dans la racine : absent → refus `UNKNOWN_KEY` ;
   présent dans `revoked_key_ids` ou `status == "revoked"` → refus
   `REVOKED_KEY` ; hors fenêtre `valid_from`/`valid_until` → refus
   `KEY_NOT_VALID` ; `status` ni `active` ni `retiring` → refus.
5. Reconstruire l'entrée de signature (§2) et vérifier Ed25519 avec la
   publique de la racine. Échec → refus `BAD_SIGNATURE`.
6. Accepter ; journaliser `key_id` (audit, pas la signature).

Limites : capsule ≤ 4 Ko, payload ≤ 8 Mio (mêmes bornes que
l'admission LSML existante). Toute erreur de parsing = refus, jamais
d'acceptation partielle.

## 5. Branchement par consommateur

| Consommateur | Point d'ancrage | Comportement |
|---|---|---|
| Serveur natif | `admission::admit_bundle` prend désormais la capsule JSON + `TrustStore` ; l'ancien paramètre `capsule: &str` (simple identifiant) est supprimé | Capsule vérifiée avant manifeste/assets ; refus `AUTH_DENIED` sur signature/clé, `BUNDLE_FETCH_FAILED` sur hash |
| Vision | `vision-source::capsule::verify_capsule` + `Document::parse_signed(bytes, capsule_json, trust_store, options)` ; `Document::parse` inchangé (intégrité seule, authoring local / tests) | Le chemin antenne (`vision-host`, `vision-web`) doit appeler `parse_signed` ; `parse` seul n'est plus une admission |
| Solar | `src/scenes/signed-capsule.ts` + `verifySceneSource(source, { capsuleTrustStore })` (exige `capsule.json` dans l'archive LSMLZ ou les assets) + `sceneLibraryResolver(library, { capsuleTrustStore })` | Sans racine configurée : comportement actuel (legacy, journalisé) ; avec racine : capsule exigée, refus = scène non commutée, scène courante maintenue |

**Cas legacy :** bundle sans capsule + `allow_unsigned_legacy = true`
(dev/local uniquement) → admis avec provenance `legacy-unsigned`
journalisée. Défaut `false` partout. La bascule antenne exige une
racine configurée + `allow_unsigned_legacy = false`.

**Bypass `provenance` (Solar) fermé :** `NativeSceneAssets` ne saute
plus le contrôle sur la seule présence du marqueur : pour une origine
`local-authoring`, le digest de la source est re-calculé (`sha256(data)
== sourceDigest`) et la `scene_version` re-validée au point d'usage.
Le marqueur seul ne suffit plus. Reste un chemin non signé explicite
(authoring local, hors antenne) : seule une capsule valide donne une
admission antenne.

## 6. Ce qui reste à décider par Mathias

1. **Racine de confiance de production** : qui signe, où vit la clé
   publique en prod, qui opère la rotation.
2. **Durée de vie des clés** et fenêtre de révocation (recommandé :
   chevauchement actif, révocation N à +30 jours).
3. **Périmètre par rôle/scène** : une clé ZabCanvas pour toutes les
   scènes, ou des clés par émetteur / par partenaire ?
4. **Activation** : date de bascule antenne (racine déployée sur les
   trois vérifieurs avant toute signature en production) et sort du
   mode legacy (défaut `false` déjà en place dans le code).
5. **D-9** : sans rapport avec la capsule (octets signés), mais la
   `scene_version` canonique reste à trancher séparément.

## 7. Vecteur de test interop

`fixtures/signed-capsule-v1-test-vector.json` (miroir dans les trois
repos) : payload LSML 1.2 minimal, capsule signée, racine avec la
publique correspondante. Paire éphémère générée 2026-12-09, clé privée
détruite après signature, jamais stockée. **Vecteur de test uniquement,
jamais une clé de production.** Les trois implémentations (natif,
Vision, Solar) vérifient ce même vecteur dans leurs tests.

## 8. Seed de la racine (2026-12-10)

- **Seed :** `config/trust-roots.example.json` — racine vide (zéro clé,
  fail-closed par construction), à copier vers le chemin de déploiement
  de l'opérateur. Politique : voir le document trust-roots-policy du
  dépôt natif (miroir de référence, hors Solar) — racines locales, durée
  de vie 90 jours, une clé par rôle émetteur, bascule antenne proposée
  2027-01-08 (répétition 2026-12-18), sans activation sans Go de Mathias.
- **Chargement :** `src/scenes/trust-roots-file.ts`
  (`loadTrustStoreFromFile`, Node uniquement — le vérifieur
  `signed-capsule.ts` reste utilisable dans le navigateur, sans
  `node:fs`) ; `OrionSceneControlConfig.capsuleTrustStorePath` le
  branche dans `startOrionSceneControl` (exclusif avec
  `capsuleTrustStore`, chargé une fois au démarrage). Sans chemin
  configuré, comportement legacy inchangé.
- **Outil de signature :** `lsdp-sign` côté natif (référence) ; aucune
  signature n'est produite ici. Le chemin seed synchrone des
  ressources initiales reste non branché (ressources initiales =
  `null` après perte de receiver, jamais ressuscitées depuis un seed).
