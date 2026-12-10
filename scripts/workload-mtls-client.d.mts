// Types for the adjacent `workload-mtls-client.mjs` (minimal mTLS
// workload client, Bastion B4 local replay).
export function certificateSha256(certPem: string): string;

export interface WorkloadIdentity {
  cert: string;
  key: string;
  ca: string;
}

export interface WorkloadResponse {
  status: number | undefined;
  headers: Record<string, string | string[] | undefined>;
  bytes: Buffer;
  json?: unknown;
}

export function workloadRequest(
  baseUrl: string,
  options: {
    identity?: WorkloadIdentity;
    method?: string;
    path: string;
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
  },
): Promise<WorkloadResponse>;

export function plaintextProbe(
  baseUrl: string,
  options?: { path?: string; timeoutMs?: number },
): Promise<{ reachable: boolean; status?: number; bytes?: Buffer; error?: string }>;
