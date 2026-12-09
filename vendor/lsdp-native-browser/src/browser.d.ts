export interface IncomingContext {
  metadata: { profile?: string; target?: string };
  signal: AbortSignal;
}
/** Frozen HELLO wire (D-15, `lsdp.v2`) sent by the vendored client. */
export const WIRE: string;
/** Transitional HELLO names accepted inbound only (D15-WINDOW). */
export const WIRE_SECTION3: string;
export const WIRE_LEGACY: string;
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
   * D15-WINDOW transitional names `WIRE_SECTION3` / `WIRE_LEGACY`).
   * Optional: worker-based peers (`NativeWorkerClient`) speak the same
   * protocol but do not expose the negotiated name.
   */
  wire?: string;
  readonly ready: Promise<void>;
  transaction(value: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
  close(): void;
}
