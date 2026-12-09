// Solar — résolution des rectangles changés pour les hints Pulsar.
//
// Pulsar objectif 2, chantier 3/6 (phase 5, 2026-12-09). `resolveChangedRects`
// convertit des deltas LSDP (opérations JSON-patch déjà rebasées sur le
// sélecteur) en rectangles de scène, bornés et dédupliqués, classés texte /
// fond, pour `buildSceneHint` (`scene-hints-emitter.ts`).
//
// Correction d'une hypothèse de la phase 3 (`SOLAR-EMITTER-INTERFACE.md`
// §4.5) : les surfaces de la projection NE PEUVENT PAS être appariées aux
// chemins JSON-patch. `NativeCompositionSurface.ownerPath` est une chaîne
// d'identifiants Vision (`prism.native-composition.root.v1`,
// `vision.owner.<nodeId>`) — jamais des segments du document LSML — et le
// reçu de composition Vision ne porte aucun identifiant de nœud LSML. Il
// n'existe donc dans Solar aucune correspondance chemin LSML ↔ surface.
// Les rectangles sont résolus depuis le document LSML lui-même (marche de
// mise en page), jamais inventés depuis la projection : la projection ne
// sert qu'à borner les rectangles à son viewport quand elle est fournie.
//
// Règle de sécurité (fail-open) : un rectangle n'est émis que si sa position
// est prouvable depuis le document. À la moindre incertitude (règle de mise
// en page inconnue, taille manquante, `repeat` dont le nombre d'instances
// est irrésolvable, coordonnée non finie), le nœud n'est pas placé et
// l'opération retombe sur le rectangle du plus proche ancêtre plaçable —
// jamais sur une position devinée. Un rectangle trop large (sur-couverture)
// coûte des bits au voisinage ; un rectangle mal placé flouterait le texte
// au mauvais endroit. Sans ancêtre plaçable, l'opération ne produit rien :
// le hint part quand même, avec le fond seul.
//
// Règles de mise en page implémentées (LSML 1.x, telles qu'observées dans
// les documents du repo — `frame`, `stack`, `repeat`, `text`, `image`,
// `shape`) :
//   - `size: {w, h}` (nombres > 0) et `position: {x, y}` (défaut 0, 0),
//     relatifs au parent. `position`/`size` peuvent être pilotés par des
//     bindings : `bindAnimate["transform.translate"]` (défaut `[x, y]`),
//     `bindUniversal.width` / `height`, `bind["position.x" | "position.y" |
//     "size.w" | "size.h"]`. Un binding présent est prioritaire sur le
//     littéral ; un binding irrésolvable rend la coordonnée improuvable.
//   - `frame` : enfants en position absolue dans le cadre.
//   - `stack` : enfants séquentiels le long de `direction`
//     (`vertical` | `horizontal`), séparés par `gap` (défaut 0, < 0 → 0).
//     Un enfant sans taille sur l'axe principal bloque le placement des
//     suivants (leurs décalages deviennent improuvables).
//   - `repeat` : le gabarit (`template`) est instancié une fois par élément
//     de `bind.items` (chemin dans `defaults`, résolu avec les portées des
//     `repeat` englobants), plafonné par `limit`. Les instances sont
//     disposées comme des enfants de la `stack` parente, avec son `gap`
//     (hypothèse A1 — à valider sur vraie scène : si la bande texte ne
//     gagne rien au round-trip Windows, c'est ce point qu'il faut
//     re-mesurer). Un `repeat` hors `stack` n'est pas placé.
//   - Tout autre type de nœud avec enfants n'est pas descendu (règle de
//     mise en page inconnue) : seul son propre rectangle est utilisable.
//
// Classification : `text` si le nœud est un nœud texte, ou si l'aire de
// texte de ses descendants couvre plus de la moitié de son rectangle
// (« bbox texte dominante ») ; sinon `background`. La priorité n'est pas
// fixée ici : tout rectangle changé porte +0,1 par défaut dans
// `buildSceneHint` (il a changé, il lui faut les bits) ; le fond plein
// cadre à −0,1 est ajouté par l'émetteur, pas par ce module.
//
// Le module ne dépend d'aucun état Solar : il prend des opérations, une
// projection optionnelle et un document. Il ne lève jamais : toute entrée
// malformée donne `[]` ou un rectangle abandonné.

import type { Operation } from "fast-json-patch";
import type { ChangedRect, SceneHintClass } from "./scene-hints-emitter";
import type { NativeCompositionProjection } from "../scenes/native-composition-contracts";
import type { LSMLDocument } from "../scenes/native-document";

// ---------------------------------------------------------------------------
// Lecture défensive
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Segments d'un pointeur JSON, `""` → `[]`. Non-chaîne → `[]`. */
function pointerSegments(pointer: unknown): string[] {
  if (typeof pointer !== "string" || pointer === "") return [];
  return pointer
    .split("/")
    .slice(1)
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
}

function escapeSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

/** Vrai si les segments `prefix` sont un préfixe (éventuellement égal) de `path`. */
function isPrefixOf(prefix: string[], path: string[]): boolean {
  return (
    prefix.length <= path.length &&
    prefix.every((segment, index) => segment === path[index])
  );
}

/** Valeur à un pointeur JSON dans une racine quelconque ; `undefined` si absent. */
function valueAtPointer(root: unknown, pointer: string): unknown {
  let current: unknown = root;
  for (const segment of pointerSegments(pointer)) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length)
        return undefined;
      current = current[index];
    } else if (isRecord(current)) {
      if (!Object.hasOwn(current, segment)) return undefined;
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

// ---------------------------------------------------------------------------
// Nœuds placés (marche de mise en page)
// ---------------------------------------------------------------------------

interface PlacedNode {
  rect: { x: number; y: number; width: number; height: number };
  kind: string;
  /** Pointeur JSON dans `document.layout` (`""` = racine). */
  layoutPointer: string;
  /** Pointeurs concrets dans `defaults` affichés par ce nœud. */
  boundPaths: string[];
  /** Aire de texte de ce sous-arbre (soi inclus si texte). */
  textArea: number;
}

type ScopeEnv = Map<string, { arrayPointer: string; index: number }>;
type Flow = { axis: "x" | "y"; gap: number };

function nodeKind(node: Record<string, unknown>): string {
  if (typeof node.kind === "string") return node.kind;
  if (typeof node.type === "string") return node.type;
  return "";
}

/**
 * Résout une référence de binding (`"__lit.titre"` ou `"{portée}.champ"`)
 * en pointeur JSON concret dans `defaults`. `null` si la portée est inconnue.
 */
function resolveBindPath(ref: string, env: ScopeEnv): string | null {
  const scoped = /^\{([^}]+)\}\.(.+)$/.exec(ref);
  if (scoped) {
    const binding = env.get(scoped[1]!);
    if (!binding) return null;
    const rest = scoped[2]!
      .split(".")
      .map((segment) => escapeSegment(segment))
      .join("/");
    return `${binding.arrayPointer}/${binding.index}/${rest}`;
  }
  return `/defaults/${escapeSegment(ref)}`;
}

/** Une dimension de taille : binding prioritaire, sinon littéral ; > 0 exigé. */
function boundSize(
  ref: string | null,
  literal: unknown,
  document: LSMLDocument,
  env: ScopeEnv,
): number | null {
  if (ref !== null) {
    const pointer = resolveBindPath(ref, env);
    if (pointer === null) return null;
    const value = finiteNumber(valueAtPointer(document, pointer));
    return value !== null && value > 0 ? value : null;
  }
  const value = finiteNumber(literal);
  return value !== null && value > 0 ? value : null;
}

/** Une coordonnée : binding prioritaire, sinon littéral, 0 par défaut. */
function boundCoordinate(
  ref: string | null,
  literal: unknown,
  document: LSMLDocument,
  env: ScopeEnv,
): number | null {
  if (ref !== null) {
    const pointer = resolveBindPath(ref, env);
    if (pointer === null) return null;
    return finiteNumber(valueAtPointer(document, pointer));
  }
  if (literal === undefined) return 0;
  return finiteNumber(literal);
}

function stringBind(
  record: Record<string, unknown> | null,
  property: string,
): string | null {
  const value = record?.[property];
  return typeof value === "string" ? value : null;
}

function nodeSize(
  node: Record<string, unknown>,
  document: LSMLDocument,
  env: ScopeEnv,
): { width: number; height: number } | null {
  const bind = isRecord(node.bind) ? node.bind : null;
  const universal = isRecord(node.bindUniversal) ? node.bindUniversal : null;
  const widthRef = stringBind(universal, "width") ?? stringBind(bind, "size.w");
  const heightRef =
    stringBind(universal, "height") ?? stringBind(bind, "size.h");
  const size = isRecord(node.size) ? node.size : null;
  const width = boundSize(widthRef, size?.w, document, env);
  const height = boundSize(heightRef, size?.h, document, env);
  return width === null || height === null ? null : { width, height };
}

function nodePosition(
  node: Record<string, unknown>,
  document: LSMLDocument,
  env: ScopeEnv,
): { x: number; y: number } | null {
  const bind = isRecord(node.bind) ? node.bind : null;
  const animate = isRecord(node.bindAnimate) ? node.bindAnimate : null;
  const translateRef = stringBind(animate, "transform.translate");
  if (translateRef !== null) {
    const pointer = resolveBindPath(translateRef, env);
    if (pointer === null) return null;
    const value = valueAtPointer(document, pointer);
    if (!Array.isArray(value)) return null;
    const x = finiteNumber(value[0]);
    const y = finiteNumber(value[1]);
    return x === null || y === null ? null : { x, y };
  }
  const position = isRecord(node.position) ? node.position : null;
  const x = boundCoordinate(
    stringBind(bind, "position.x"),
    position?.x,
    document,
    env,
  );
  const y = boundCoordinate(
    stringBind(bind, "position.y"),
    position?.y,
    document,
    env,
  );
  return x === null || y === null ? null : { x, y };
}

/** Pointeurs `defaults` affichés (valeur, image, géométrie) par ce nœud. */
function boundPaths(node: Record<string, unknown>, env: ScopeEnv): string[] {
  const paths: string[] = [];
  const bind = isRecord(node.bind) ? node.bind : null;
  const universal = isRecord(node.bindUniversal) ? node.bindUniversal : null;
  const animate = isRecord(node.bindAnimate) ? node.bindAnimate : null;
  for (const ref of [
    stringBind(bind, "value"),
    stringBind(bind, "src"),
    stringBind(bind, "position.x"),
    stringBind(bind, "position.y"),
    stringBind(bind, "size.w"),
    stringBind(bind, "size.h"),
    stringBind(universal, "width"),
    stringBind(universal, "height"),
    stringBind(animate, "transform.translate"),
  ]) {
    if (ref === null) continue;
    const pointer = resolveBindPath(ref, env);
    if (pointer !== null) paths.push(pointer);
  }
  return paths;
}

interface ResolvedRepeat {
  arrayPointer: string;
  scope: string;
  count: number;
  template: Record<string, unknown>;
}

function resolveRepeat(
  node: Record<string, unknown>,
  document: LSMLDocument,
  env: ScopeEnv,
): ResolvedRepeat | null {
  const bind = isRecord(node.bind) ? node.bind : null;
  const itemsRef = stringBind(bind, "items");
  const scope = typeof node.scope === "string" ? node.scope : null;
  if (itemsRef === null || scope === null) return null;
  const arrayPointer = resolveBindPath(itemsRef, env);
  if (arrayPointer === null) return null;
  const items = valueAtPointer(document, arrayPointer);
  if (!Array.isArray(items)) return null;
  const template = node.template;
  if (!isRecord(template)) return null;
  const limit = finiteNumber(node.limit);
  const count = Math.min(
    items.length,
    limit === null ? items.length : Math.max(0, Math.floor(limit)),
  );
  return { arrayPointer, scope, count, template };
}

/** Étendue d'un nœud sur un axe de `stack` (`null` = improuvable). */
function extentOnAxis(
  node: Record<string, unknown>,
  axis: "x" | "y",
  gap: number,
  document: LSMLDocument,
  env: ScopeEnv,
): number | null {
  if (nodeKind(node) === "repeat") {
    const repeat = resolveRepeat(node, document, env);
    if (repeat === null) return null;
    if (repeat.count === 0) return 0;
    const templateSize = nodeSize(repeat.template, document, env);
    if (templateSize === null) return null;
    const main = axis === "y" ? templateSize.height : templateSize.width;
    return repeat.count * main + (repeat.count - 1) * gap;
  }
  const size = nodeSize(node, document, env);
  if (size === null) return null;
  return axis === "y" ? size.height : size.width;
}

function walkFrameChildren(
  node: Record<string, unknown>,
  base: { x: number; y: number },
  layoutPointer: string,
  env: ScopeEnv,
  document: LSMLDocument,
  placed: PlacedNode[],
): number {
  const children = node.children;
  if (!Array.isArray(children)) return 0;
  let textArea = 0;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    // Enfants en position absolue : un enfant malformé ne bloque pas les autres.
    if (!isRecord(child)) continue;
    textArea += walkNode(
      child,
      base,
      `${layoutPointer}/children/${index}`,
      env,
      null,
      document,
      placed,
    );
  }
  return textArea;
}

function walkStackChildren(
  node: Record<string, unknown>,
  base: { x: number; y: number },
  layoutPointer: string,
  env: ScopeEnv,
  document: LSMLDocument,
  placed: PlacedNode[],
): number {
  const direction = node.direction;
  if (direction !== "vertical" && direction !== "horizontal") return 0;
  const gapRaw = node.gap;
  if (gapRaw !== undefined && finiteNumber(gapRaw) === null) return 0;
  const gap = Math.max(0, finiteNumber(gapRaw) ?? 0);
  const axis: "x" | "y" = direction === "vertical" ? "y" : "x";
  const children = node.children;
  if (!Array.isArray(children)) return 0;
  let cursor = 0;
  let textArea = 0;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!isRecord(child)) return textArea;
    if (index > 0) cursor += gap;
    const childOrigin =
      axis === "y"
        ? { x: base.x, y: base.y + cursor }
        : { x: base.x + cursor, y: base.y };
    textArea += walkNode(
      child,
      childOrigin,
      `${layoutPointer}/children/${index}`,
      env,
      { axis, gap },
      document,
      placed,
    );
    const extent = extentOnAxis(child, axis, gap, document, env);
    if (extent === null) return textArea;
    cursor += extent;
  }
  return textArea;
}

function walkRepeatInstances(
  node: Record<string, unknown>,
  base: { x: number; y: number },
  layoutPointer: string,
  env: ScopeEnv,
  flow: Flow | null,
  document: LSMLDocument,
  placed: PlacedNode[],
): number {
  if (flow === null) return 0;
  const repeat = resolveRepeat(node, document, env);
  if (repeat === null) return 0;
  const templateSize = nodeSize(repeat.template, document, env);
  if (templateSize === null) return 0;
  const main = flow.axis === "y" ? templateSize.height : templateSize.width;
  let textArea = 0;
  for (let index = 0; index < repeat.count; index++) {
    const instanceEnv = new Map(env);
    instanceEnv.set(repeat.scope, {
      arrayPointer: repeat.arrayPointer,
      index,
    });
    const origin =
      flow.axis === "y"
        ? { x: base.x, y: base.y + index * (main + flow.gap) }
        : { x: base.x + index * (main + flow.gap), y: base.y };
    textArea += walkNode(
      repeat.template,
      origin,
      `${layoutPointer}/template`,
      instanceEnv,
      null,
      document,
      placed,
    );
  }
  return textArea;
}

/**
 * Place un nœud et son sous-arbre. Retourne l'aire de texte du sous-arbre
 * (0 si rien n'est plaçable). Ne lève jamais.
 */
function walkNode(
  node: Record<string, unknown>,
  origin: { x: number; y: number },
  layoutPointer: string,
  env: ScopeEnv,
  flow: Flow | null,
  document: LSMLDocument,
  placed: PlacedNode[],
): number {
  const kind = nodeKind(node);
  const position = nodePosition(node, document, env);
  if (position === null) return 0;
  const base = { x: origin.x + position.x, y: origin.y + position.y };
  const size = nodeSize(node, document, env);
  const rect =
    size === null
      ? null
      : { x: base.x, y: base.y, width: size.width, height: size.height };
  const self: PlacedNode | null =
    rect === null
      ? null
      : {
          rect,
          kind,
          layoutPointer,
          boundPaths: boundPaths(node, env),
          textArea: 0,
        };
  if (self !== null) placed.push(self);
  let childrenTextArea = 0;
  if (kind === "stack") {
    childrenTextArea = walkStackChildren(
      node,
      base,
      layoutPointer,
      env,
      document,
      placed,
    );
  } else if (kind === "frame") {
    childrenTextArea = walkFrameChildren(
      node,
      base,
      layoutPointer,
      env,
      document,
      placed,
    );
  } else if (kind === "repeat") {
    childrenTextArea = walkRepeatInstances(
      node,
      base,
      layoutPointer,
      env,
      flow,
      document,
      placed,
    );
  }
  const ownTextArea =
    kind === "text" && rect !== null ? rect.width * rect.height : 0;
  const total = ownTextArea + childrenTextArea;
  if (self !== null) self.textArea = total;
  return total;
}

function collectPlaced(document: LSMLDocument): PlacedNode[] {
  const placed: PlacedNode[] = [];
  const layout = document.layout;
  if (isRecord(layout)) {
    walkNode(layout, { x: 0, y: 0 }, "", new Map(), null, document, placed);
  }
  return placed;
}

// ---------------------------------------------------------------------------
// Appariement opérations → nœuds placés
// ---------------------------------------------------------------------------

function affectedNodes(
  operation: Operation,
  placed: PlacedNode[],
): PlacedNode[] {
  if (operation.op === "test") return [];
  const segments = pointerSegments(operation.path);
  if (segments.length === 0) return [];
  const head = segments[0];
  if (head === "defaults") {
    if (segments.length === 1)
      return placed.filter((node) => node.boundPaths.length > 0);
    return placed.filter((node) =>
      node.boundPaths.some((bound) => {
        const boundSegments = pointerSegments(bound);
        return (
          isPrefixOf(boundSegments, segments) ||
          isPrefixOf(segments, boundSegments)
        );
      }),
    );
  }
  if (head === "layout") {
    const target = segments.slice(1);
    let bestLength = -1;
    for (const node of placed) {
      const nodeSegments = pointerSegments(node.layoutPointer);
      if (isPrefixOf(nodeSegments, target))
        bestLength = Math.max(bestLength, nodeSegments.length);
    }
    if (bestLength < 0) return [];
    return placed.filter((node) => {
      const nodeSegments = pointerSegments(node.layoutPointer);
      return (
        nodeSegments.length === bestLength && isPrefixOf(nodeSegments, target)
      );
    });
  }
  return [];
}

function toChangedRect(node: PlacedNode): ChangedRect {
  const area = node.rect.width * node.rect.height;
  const cls: SceneHintClass =
    node.kind === "text" || node.textArea > area / 2 ? "text" : "background";
  return {
    x: node.rect.x,
    y: node.rect.y,
    width: node.rect.width,
    height: node.rect.height,
    cls,
  };
}

/** Borne au viewport de la projection (si fournie) et déduplique. */
function dedupeAndClip(
  rects: ChangedRect[],
  projection: NativeCompositionProjection | null,
): ChangedRect[] {
  const viewport = projection?.viewport ?? null;
  if (viewport !== null) {
    const width = finiteNumber(viewport.width);
    const height = finiteNumber(viewport.height);
    if (width === null || height === null || width <= 0 || height <= 0)
      return [];
  }
  const clipped: ChangedRect[] = [];
  for (const rect of rects) {
    let { x, y, width, height } = rect;
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      continue;
    }
    if (viewport !== null) {
      const right = Math.min(viewport.width, x + width);
      const bottom = Math.min(viewport.height, y + height);
      x = Math.max(0, x);
      y = Math.max(0, y);
      width = right - x;
      height = bottom - y;
    }
    if (width <= 0 || height <= 0) continue;
    clipped.push({ x, y, width, height, cls: rect.cls });
  }
  // Plus grands d'abord : un rectangle contenu dans un plus grand de même
  // classe est abandonné (il ne porte aucune information de plus).
  clipped.sort((a, b) => b.width * b.height - a.width * a.height);
  const out: ChangedRect[] = [];
  for (const rect of clipped) {
    const duplicate = out.some(
      (kept) =>
        kept.x === rect.x &&
        kept.y === rect.y &&
        kept.width === rect.width &&
        kept.height === rect.height &&
        kept.cls === rect.cls,
    );
    if (duplicate) continue;
    const contained = out.some(
      (kept) =>
        kept.cls === rect.cls &&
        kept.x <= rect.x &&
        kept.y <= rect.y &&
        kept.x + kept.width >= rect.x + rect.width &&
        kept.y + kept.height >= rect.y + rect.height,
    );
    if (contained) continue;
    out.push(rect);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entrée publique
// ---------------------------------------------------------------------------

/**
 * Vrai si un rendu ouvre une nouvelle scène visible (coupe). Le Take réel
 * reste la seule source de vérité des coupes côté Pulsar : `cut` est
 * informatif seulement.
 */
export function isSceneCut(rendering: string): boolean {
  return rendering === "document" || rendering === "coordinated";
}

/**
 * Résout les rectangles changés d'un delta LSDP.
 *
 * @param operations Opérations JSON-patch du changement, déjà rebasées sur
 *   le sélecteur (chemins relatifs au document sélectionné).
 * @param projection Projection de composition courante (`null` sur les
 *   hôtes sans `nativeCompositionLSDP`) : sert uniquement à borner les
 *   rectangles à son viewport.
 * @param document Document LSML après le changement (`null` si la scène
 *   a été retirée — les `add`/`replace` ne résolvent alors rien).
 * @param previousDocument Document avant le changement : seuls les `remove`
 *   y sont résolus (le nœud n'existe plus dans `document`).
 *
 * Ne lève jamais ; retourne `[]` quand rien n'est prouvable.
 */
export function resolveChangedRects(
  operations: Operation[],
  projection: NativeCompositionProjection | null,
  document: LSMLDocument | null,
  previousDocument: LSMLDocument | null = null,
): ChangedRect[] {
  const placed = document === null ? [] : collectPlaced(document);
  const placedPrevious =
    previousDocument === null ? null : collectPlaced(previousDocument);
  const rects: ChangedRect[] = [];
  for (const operation of operations) {
    const nodes =
      operation.op === "remove" && placedPrevious !== null
        ? affectedNodes(operation, placedPrevious)
        : affectedNodes(operation, placed);
    for (const node of nodes) rects.push(toChangedRect(node));
  }
  return dedupeAndClip(rects, projection);
}
