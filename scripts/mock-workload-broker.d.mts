// Types for the adjacent `mock-workload-broker.mjs` (mock ZabGate
// workload broker, Bastion B4 local replay — test material only).
export const WORKLOAD_SAN: string;
export const WORKLOAD_SAN_WRONG: string;
export const WORKLOAD_LOCATOR_PREFIX: string;
export const GATE_DELEGATION_KID: string;
export const GATE_DELEGATION_TYP: string;

export function canvasEnvelopeBytes(locator: string): Buffer | undefined;

export interface WorkloadTestCerts {
  dir: string;
  ca: string;
  server: { cert: string; key: string };
  clients: {
    good: { cert: string; key: string };
    wrongSan: { cert: string; key: string };
    noEku: { cert: string; key: string };
  };
}

export function generateWorkloadTestCerts(dir: string): WorkloadTestCerts;

export function verifyEs256(jws: string, publicKey: string): Record<string, unknown>;

export interface MockBrokerCounters {
  mint: number;
  mintRejected: number;
  canvas: number;
  canvasRejected: number;
  reconcile: number;
  canvasGets: number;
  tlsClientErrors: number;
  spoofedHeadersIgnored: number;
}

export interface MockBrokerIdentity {
  cert: string;
  key: string;
}

export interface MockBroker {
  baseUrl: string;
  port: number;
  ca: string;
  identities: {
    good: MockBrokerIdentity;
    wrongSan: MockBrokerIdentity;
    noEku: MockBrokerIdentity;
  };
  serverCertSha256: string;
  gatePublicKeyPem: string;
  counters: MockBrokerCounters;
  observedIdentities: Array<{ san: string; sha256: string }>;
  delegations: Map<string, unknown>;
  stop(): Promise<void>;
}

export interface StartMockWorkloadBrokerOptions {
  port?: number;
  certsDir?: string;
  certs?: WorkloadTestCerts;
  expectedSan?: string;
  locatorPrefix?: string;
  delegationTtlSeconds?: number;
  canvasTrust?: Record<string, string | Uint8Array>;
  envelopeFor?: (locator: string) => Buffer | undefined;
  verifyScope?: {
    principal: string;
    ownerId: string;
    tenantId: string;
    streamId: string;
    action: string;
  };
  revokedSha256?: Set<string>;
}

export function startMockWorkloadBroker(
  options?: StartMockWorkloadBrokerOptions,
): Promise<MockBroker>;
