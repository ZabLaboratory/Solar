export interface IncomingContext {
  metadata: { profile?: string; target?: string };
  signal: AbortSignal;
}
/** HELLO wire (D-15, correction 2026-12-10: `lsdp/2.0-tcp`) sent by the vendored client. */
export const WIRE: string;
/** Transitional HELLO names accepted inbound only (D15-WINDOW). */
export const WIRE_PREVIOUS: string;
export const WIRE_LEGACY: string;
export const WIRE_DRAFT2: string;
/** True when a server HELLO `wire` is accepted during the D15 window. */
export function acceptsHelloWire(wire: string): boolean;
export class BrowserLSDP {
  constructor(url: string, options?: {
    authToken?: string;
    onTransaction?: (value: unknown, context: IncomingContext) => Promise<unknown>;
    onIncomingFailed?: (context: IncomingContext, error: Error) => void;
    onClose?: (error: Error) => void;
  });
  readonly options: {
    onTransaction?: (value: unknown, context: IncomingContext) => Promise<unknown>;
    onIncomingFailed?: (context: IncomingContext, error: Error) => void;
    onClose?: (error: Error) => void;
  };
  /**
   * Wire name negotiated in the server HELLO (`WIRE`, or one of the
   * D15-WINDOW transitional names `WIRE_PREVIOUS` / `WIRE_LEGACY` /
   * `WIRE_DRAFT2`).
   * Optional: worker-based peers (`NativeWorkerClient`) speak the same
   * protocol but do not expose the negotiated name.
   */
  wire?: string;
  readonly ready: Promise<void>;
  transaction(value: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
  close(): void;
}
