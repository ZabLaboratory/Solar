// SEC-P0-9 / S2 — deployment gate runner.
//
// Runs the allowedHosts deployment test (tests/unit/deployment-allowed-hosts.test.ts)
// and fails the deploy if it fails. The test itself attempts one origin
// outside the closed list (config/allowed-origins.json) and requires a
// logged refusal for every attempt, with zero fetch calls for off-list
// origins. Usage: `node scripts/check-deployment-allowed-hosts.mjs`
import { spawnSync } from "node:child_process";

console.log("=== DEPLOY GATE: allowedHosts (SEC-P0-9 / S2) ===");
const result = spawnSync(
  "npx",
  ["vitest", "run", "tests/unit/deployment-allowed-hosts.test.ts"],
  { stdio: "inherit", shell: process.platform === "win32" },
);
if (result.error) {
  console.error(`::error::deployment gate could not run: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(
    "::error::deployment gate FAILED — an off-list origin was not refused, a refusal was not logged, or the closed list drifted. Deploy blocked.",
  );
  process.exit(result.status ?? 1);
}
console.log("=== DEPLOY GATE: allowedHosts OK ===");
