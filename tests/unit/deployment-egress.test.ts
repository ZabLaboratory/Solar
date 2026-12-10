// SEC-P0-10 / B2 — egress deny-all deployment gate test.
//
// Mirrors scripts/check-deployment-egress.mjs. Run at deploy time via that
// script; `npx vitest run tests/unit/deployment-egress.test.ts` also works.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "node_modules") listSourceFiles(path, out);
    } else if (/\.(ts|mts|js|mjs)$/.test(entry)) out.push(path);
  }
  return out;
}

describe("deployment egress deny-all (B2)", () => {
  it("closed list is the versioned deny-by-default list, Vision fetch:none", () => {
    const allowed = JSON.parse(readFileSync(join(ROOT, "config/allowed-origins.json"), "utf8"));
    expect(allowed.version).toBe(1);
    expect(allowed.deny?.default).toBe("refuse");
    expect(allowed.vision?.fetch).toBe("none");
  });

  it("no hard-coded external origin in src/ outside the closed list", () => {
    const known = new Set(["zabgate.cyell.dev", "ddragon.leagueoflegends.com"]);
    const found = new Set<string>();
    for (const file of listSourceFiles(join(ROOT, "src"))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/https?:\/\/([A-Za-z0-9._-]+)/g)) {
        const host = match[1]!.toLowerCase();
        if (host === "localhost" || host.endsWith(".localhost")) continue;
        if (host === "127.0.0.1" || host === "::1" || host === "[::1]") continue;
        found.add(host);
      }
    }
    const unknown = [...found].filter((host) => !known.has(host));
    expect(unknown).toEqual([]);
  });

  it.runIf(process.platform === "linux")("isolated probe: zero TCP connects succeed under unshare -n", () => {
    const script = [process.execPath, join(ROOT, "scripts/check-deployment-egress.mjs"), "--isolated"];
    const uid = process.getuid!(), gid = process.getgid!();
    // A hosted runner grants sudo for namespace setup. Run the actual probe
    // inside that namespace with the original user and group.
    const hosted = process.env.GITHUB_ACTIONS === "true" && uid !== 0;
    const command = hosted ? "sudo" : "unshare";
    const args = hosted
      ? ["-n", "unshare", "-n", "--", "setpriv", "--reuid", String(uid), "--regid", String(gid), "--clear-groups", ...script]
      : ["-n", ...script];
    const probe = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 30000,
    });
    expect(probe.status).toBe(0);
    expect(probe.stdout).toContain("0 connects succeeded");
  });
});
