// Solar — émetteur de hints de scène pour Pulsar (`pulsar:SetSceneHints`).
//
// Pulsar objectif 2, chantier 3/6 (phase 3, 2026-12-09). Variante émetteur
// Solar : Solar applique les mutations LSDP et connaît les bbox des nœuds
// touchés, il émet les hints. Aucun LSDP / LSML / Blue n'entre dans Pulsar :
// seuls des rectangles + une classe + une priorité en sortent (contrat
// recherche §3.2, `docs/encoder-bench/phase2/PHASE2-ROI-DESIGN-2026-12-09.md`
// côté Pulsar). Ce module ne dépend d'aucun module Solar : il prend des
// rectangles déjà classés en entrée, construit la charge vendor et la
// transporte en obs-websocket v5. Le câblage dans `NativeLsdpRuntime` est
// documenté dans `SOLAR-EMITTER-INTERFACE.md` (branche Pulsar, même dossier
// phase3/roi-solar) — il n'est pas appliqué ici.
//
// Règles (fail-open, jamais de throw hors constructeur) :
//   - max 16 régions (fond plein cadre + 15 changées max, plus grandes
//     d'abord) ; |priorité| ≤ 0,3 ; côtés ≥ 16 px (plancher libobs
//     `add_roi` — un rect plus petit est abandonné, jamais émis, sinon
//     Pulsar rejetterait le hint entier) ; `frame_id` monotone (la
//     séquence LSDP, voir l'interface) ; TTL Pulsar 500 ms → ré-émission
//     (heartbeat, même `frame_id`) tant que le hint est vivant.
//   - hint absent / malformé / périmé → Pulsar ignore, l'encodeur est
//     strictement inchangé. Une erreur transport ne remonte jamais dans
//     le runtime : elle passe par `onError` uniquement.
//   - `complexity` est une ESTIMATION (aire changée / aire viewport,
//     [0,1]), pas une mesure pixels.
//
// Le module n'utilise que de la syntaxe TypeScript effaçable (pas d'enum,
// pas de propriétés de paramètre) : il se charge tel quel sous Node ≥ 22
// (type stripping) et se transpile sans transformateur.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SceneHintClass = "text" | "background" | "";

/** Un rectangle de scène, déjà résolu en pixels viewport (coordonnées
 *  globales de scène, origine en haut à gauche). */
export interface ChangedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Classe informative seulement ; "" = inconnue. La priorité porte
   *  l'effet, pas la classe. */
  cls?: SceneHintClass;
  /** Priorité libobs : > 0 = meilleure qualité. Défaut +0,1 (texte).
   *  Hors [-0,3 ; 0,3] → clamp ; NaN → rect abandonné. */
  priority?: number;
}

export interface SceneHintRegion {
  top: number;
  bottom: number;
  left: number;
  right: number;
  class: SceneHintClass;
  priority: number;
}

export interface SceneHint {
  frame_id: number;
  regions: SceneHintRegion[];
  cut: boolean;
  complexity: number;
}

export interface BuildSceneHintInput {
  /** Id monotone : la séquence LSDP du changement accepté (voir
   *  `SOLAR-EMITTER-INTERFACE.md`). Entier sûr ≥ 0, sinon hint refusé. */
  frameId: number;
  viewport: { width: number; height: number };
  /** Rects des nœuds touchés par le changement, en pixels viewport. */
  changed: ChangedRect[];
  /** Vrai si le changement ouvre une nouvelle scène (nouveau scene_id /
   *  scene_version) — informatif côté Pulsar, le Take réel reste la
   *  seule source de vérité des coupes. */
  cut: boolean;
  /** Inclure la région fond plein cadre (priorité −0,1). Défaut true :
   *  c'est la carte combinée mesurée (texte +0,1 / fond −0,1). */
  includeBackground?: boolean;
}

export const SCENE_HINTS_MAX_REGIONS = 16;
export const SCENE_HINTS_MAX_PRIORITY = 0.3;
export const SCENE_HINTS_MIN_SIDE_PX = 16;
/** Battement de ré-émission : < TTL Pulsar (500 ms), avec marge. */
export const SCENE_HINTS_HEARTBEAT_MS = 250;

// ---------------------------------------------------------------------------
// Construction pure du hint (testable sans réseau)
// ---------------------------------------------------------------------------

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clampPriority(priority: number): number {
  if (priority > SCENE_HINTS_MAX_PRIORITY) return SCENE_HINTS_MAX_PRIORITY;
  if (priority < -SCENE_HINTS_MAX_PRIORITY) return -SCENE_HINTS_MAX_PRIORITY;
  return priority;
}

/**
 * Construit la charge `pulsar:SetSceneHints` depuis un changement Solar.
 * Retourne `null` si rien d'émissible (viewport ou frameId invalide).
 * Ne lève jamais : toute entrée invalide donne `null` ou un rect abandonné.
 */
export function buildSceneHint(input: BuildSceneHintInput): SceneHint | null {
  const { frameId, viewport, changed, cut } = input;
  if (!Number.isSafeInteger(frameId) || frameId < 0) return null;
  if (
    !isFiniteNumber(viewport.width) ||
    !isFiniteNumber(viewport.height) ||
    viewport.width < SCENE_HINTS_MIN_SIDE_PX ||
    viewport.height < SCENE_HINTS_MIN_SIDE_PX
  ) {
    return null;
  }
  const width = Math.floor(viewport.width);
  const height = Math.floor(viewport.height);

  const regions: SceneHintRegion[] = [];
  let changedArea = 0;
  for (const rect of changed) {
    if (
      !isFiniteNumber(rect.x) ||
      !isFiniteNumber(rect.y) ||
      !isFiniteNumber(rect.width) ||
      !isFiniteNumber(rect.height)
    ) {
      continue;
    }
    // Clamp au viewport, puis abandon si < 16 px de côté (sinon Pulsar
    // rejette le hint entier — fail-open côté émetteur).
    const left = Math.max(0, Math.floor(rect.x));
    const top = Math.max(0, Math.floor(rect.y));
    const right = Math.min(width, Math.ceil(rect.x + rect.width));
    const bottom = Math.min(height, Math.ceil(rect.y + rect.height));
    if (right - left < SCENE_HINTS_MIN_SIDE_PX) continue;
    if (bottom - top < SCENE_HINTS_MIN_SIDE_PX) continue;
    const priority = rect.priority === undefined ? 0.1 : rect.priority;
    if (!isFiniteNumber(priority)) continue;
    changedArea += (right - left) * (bottom - top);
    regions.push({
      top,
      bottom,
      left,
      right,
      class: rect.cls ?? "",
      priority: clampPriority(priority),
    });
  }

  // Plus grandes d'abord : le fond (plein cadre) s'applique en premier,
  // le texte ensuite — en cas de chevauchement la dernière ROI ajoutée
  // gagne dans la carte QP x264, donc le texte recouvre le fond.
  regions.sort(
    (a, b) =>
      (b.bottom - b.top) * (b.right - b.left) -
      (a.bottom - a.top) * (a.right - a.left),
  );
  const maxChanged = SCENE_HINTS_MAX_REGIONS - 1;
  const kept = regions.slice(0, maxChanged);
  if (input.includeBackground !== false) {
    kept.unshift({
      top: 0,
      bottom: height,
      left: 0,
      right: width,
      class: "background",
      priority: -0.1,
    });
  }
  if (kept.length === 0) return null;

  const viewportArea = width * height;
  const complexity = Math.min(1, Math.max(0, changedArea / viewportArea));
  return { frame_id: frameId, regions: kept, cut: Boolean(cut), complexity };
}

// ---------------------------------------------------------------------------
// Transport obs-websocket v5 (minimal, injectable pour les tests)
// ---------------------------------------------------------------------------

/** Transport WebSocket minimal. L'implémentation par défaut utilise le
 *  `WebSocket` global (CEF / navigateur) ; en Node, fournir `ws` ou un
 *  transport de test. */
export interface SceneHintsTransport {
  connect(url: string): void;
  send(text: string): void;
  close(): void;
  onOpen: (() => void) | null;
  onMessage: ((text: string) => void) | null;
  onError: ((error: unknown) => void) | null;
  onClose: (() => void) | null;
}

export class BrowserWebSocketTransport implements SceneHintsTransport {
  private socket: WebSocket | null = null;
  onOpen: (() => void) | null = null;
  onMessage: ((text: string) => void) | null = null;
  onError: ((error: unknown) => void) | null = null;
  onClose: (() => void) | null = null;

  connect(url: string): void {
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.addEventListener("open", () => this.onOpen?.());
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.onMessage?.(event.data);
    });
    socket.addEventListener("error", (event) => this.onError?.(event));
    socket.addEventListener("close", () => this.onClose?.());
  }

  send(text: string): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(text);
    }
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }
}

/** SHA-256 → base64. Défaut : WebCrypto (`crypto.subtle`, CEF / Node 22+).
 *  Injecter une autre implémentation pour les tests ou les hôtes sans
 *  WebCrypto (l'auth devient alors impossible : l'émetteur se désactive,
 *  il n'émet jamais sans auth quand Pulsar l'exige). */
export type Sha256Base64 = (value: string) => Promise<string>;

export async function webCryptoSha256Base64(value: string): Promise<string> {
  const cryptoObject = globalThis.crypto;
  if (!cryptoObject?.subtle) {
    throw new Error("SCENE_HINTS_NO_WEBCRYPTO");
  }
  const digest = await cryptoObject.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  const bytes = new Uint8Array(digest);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// Émetteur
// ---------------------------------------------------------------------------

export interface SceneHintsEmitterOptions {
  /** URL obs-websocket de Pulsar, ex. `ws://127.0.0.1:4455`. */
  url: string;
  /** Mot de passe obs-websocket (auth v5 challenge/réponse). Vide =
   *  pas d'auth (Pulsar sans mot de passe seulement). */
  password?: string;
  heartbeatMs?: number;
  transport?: SceneHintsTransport;
  hasher?: Sha256Base64;
  /** Erreurs runtime (connexion, auth, envoi) : rapportées ici, jamais
   *  levées dans le runtime Solar. */
  onError?: (error: unknown) => void;
}

type EmitterState = "idle" | "connecting" | "identifying" | "ready" | "closed";

/**
 * Émetteur `pulsar:SetSceneHints` côté Solar. Cycle de vie :
 * `start()` → `emitChange(...)` à chaque changement LSDP accepté →
 * heartbeat 250 ms tant qu'un hint est vivant → `stop()`.
 * Toute erreur est absorbée (fail-open) et rapportée via `onError`.
 */
export class SceneHintsEmitter {
  private readonly url: string;
  private readonly password: string;
  private readonly heartbeatMs: number;
  private readonly transport: SceneHintsTransport;
  private readonly hasher: Sha256Base64;
  private readonly onError: (error: unknown) => void;
  private state: EmitterState = "idle";
  private requestId = 0;
  private currentHint: SceneHint | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private identifyPending = false;
  /**
   * Dernier `frame_id` effectif émis. La séquence LSDP est monotone dans
   * une session, mais elle peut repartir de zéro après une reconnexion /
   * resync Solar — Pulsar, lui, garde son dernier accepté et rejetterait
   * alors chaque hint comme régressé. L'émetteur garantit donc la
   * monotonie côté émetteur : `max(séquence, dernier + 1)`. Le `frame_id`
   * reste un compteur opaque pour Pulsar (il n'exige que la monotonie
   * et la fraîcheur TTL), la séquence exacte n'a pas besoin d'être
   * préservée.
   */
  private lastFrameId = -1;

  constructor(options: SceneHintsEmitterOptions) {
    if (!options.url) throw new Error("SCENE_HINTS_URL_REQUIRED");
    this.url = options.url;
    this.password = options.password ?? "";
    this.heartbeatMs = options.heartbeatMs ?? SCENE_HINTS_HEARTBEAT_MS;
    if (this.heartbeatMs <= 0) throw new Error("SCENE_HINTS_HEARTBEAT_INVALID");
    this.transport = options.transport ?? new BrowserWebSocketTransport();
    this.hasher = options.hasher ?? webCryptoSha256Base64;
    this.onError = options.onError ?? (() => {});
  }

  get connected(): boolean {
    return this.state === "ready";
  }

  start(): void {
    if (this.state !== "idle") return;
    this.state = "connecting";
    this.transport.onOpen = () => {
      if (this.state === "connecting") this.state = "identifying";
    };
    this.transport.onMessage = (text) => {
      void this.handleMessage(text).catch((error) => this.report(error));
    };
    this.transport.onError = (error) => this.report(error);
    this.transport.onClose = () => {
      if (this.state !== "closed") this.state = "idle";
      this.stopHeartbeat();
    };
    try {
      this.transport.connect(this.url);
    } catch (error) {
      this.state = "idle";
      this.report(error);
    }
  }

  stop(): void {
    this.state = "closed";
    this.stopHeartbeat();
    this.currentHint = null;
    try {
      this.transport.close();
    } catch (error) {
      this.report(error);
    }
  }

  /**
   * Appelé à chaque changement LSDP accepté (chemin scalaire rapide ET
   * chemin complet — voir `SOLAR-EMITTER-INTERFACE.md`). Construit le
   * hint et l'envoie immédiatement ; le heartbeat reprend ensuite la
   * même charge (même `frame_id`) jusqu'au prochain changement.
   * Ne lève jamais.
   */
  emitChange(input: BuildSceneHintInput): void {
    if (this.state === "closed") return;
    // Un frameId invalide ne doit pas être « réparé » par la monotonie
    // (max(-3, 0) = 0 émettrait un hint fond seul) : rien n'est émis.
    // Correction phase 5 : le test fail-open de la phase 3 l'exigeait
    // déjà, mais `emitChange` ne le respectait pas.
    if (!Number.isSafeInteger(input.frameId) || input.frameId < 0) return;
    // Monotonie garantie côté émetteur (resync LSDP, voir `lastFrameId`).
    const effectiveFrameId = Math.max(input.frameId, this.lastFrameId + 1);
    let hint: SceneHint | null = null;
    try {
      hint = buildSceneHint({ ...input, frameId: effectiveFrameId });
    } catch (error) {
      this.report(error);
      return;
    }
    if (!hint) return;
    this.lastFrameId = effectiveFrameId;
    this.currentHint = hint;
    this.sendCurrentHint();
    this.startHeartbeat();
  }

  /** Pour les tests : renvoie la charge en attente de ré-émission. */
  currentHintForTest(): SceneHint | null {
    return this.currentHint;
  }

  private startHeartbeat(): void {
    if (this.heartbeat !== null) return;
    this.heartbeat = setInterval(() => {
      this.sendCurrentHint();
    }, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  private sendCurrentHint(): void {
    if (this.state !== "ready" || !this.currentHint) return;
    this.requestId += 1;
    const message = JSON.stringify({
      op: 9,
      d: {
        requestType: "SetSceneHints",
        requestId: `solar-scene-hints-${this.requestId}`,
        vendorName: "pulsar",
        requestData: this.currentHint,
      },
    });
    try {
      this.transport.send(message);
    } catch (error) {
      this.report(error);
    }
  }

  private async handleMessage(text: string): Promise<void> {
    let message: {
      op?: number;
      d?: {
        authentication?: { challenge: string; salt: string };
        requestStatus?: { result: boolean; code?: number; comment?: string };
      };
    };
    try {
      message = JSON.parse(text) as typeof message;
    } catch {
      return;
    }
    if (message.op === 0) {
      // Hello — auth v5 si Pulsar l'exige.
      const auth = message.d?.authentication;
      if (auth && (this.password || auth.challenge)) {
        await this.identify(auth.challenge, auth.salt);
      } else {
        await this.identify();
      }
      return;
    }
    if (message.op === 2) {
      this.state = "ready";
      this.sendCurrentHint();
      return;
    }
    if (message.op === 10) {
      // CallVendorRequestResponse : un refus Pulsar est informatif
      // (hint rejeté → encodeur inchangé), pas une erreur fatale.
      const status = message.d?.requestStatus;
      if (status && status.result === false) {
        this.report(
          new Error(
            `SCENE_HINTS_REJECTED code=${status.code ?? "?"} comment=${status.comment ?? ""}`,
          ),
        );
      }
    }
  }

  private async identify(challenge?: string, salt?: string): Promise<void> {
    if (this.identifyPending) return;
    this.identifyPending = true;
    try {
      let authentication: string | undefined;
      if (challenge !== undefined && salt !== undefined) {
        if (!this.password) {
          throw new Error("SCENE_HINTS_AUTH_REQUIRED_NO_PASSWORD");
        }
        const inner = await this.hasher(this.password + salt);
        authentication = await this.hasher(inner + challenge);
      }
      this.transport.send(
        JSON.stringify({
          op: 1,
          d: {
            rpcVersion: 1,
            ...(authentication !== undefined ? { authentication } : {}),
          },
        }),
      );
    } finally {
      this.identifyPending = false;
    }
  }

  private report(error: unknown): void {
    try {
      this.onError(error);
    } catch {
      // Le rapport d'erreur ne doit jamais faire tomber le runtime.
    }
  }
}
