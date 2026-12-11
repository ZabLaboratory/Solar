# Solar — Documentation index

> **Last verified 2026-12-08.** `@zablab/solar` v3.0.1. Status: **active,
> qualified locally, not yet integrated into Prism.** Local qualification
> verdict (5 October 2026): `PASS_LOCAL_READY_FOR_PRISM_INTEGRATION` —
> ready for Prism integration, not a production claim.
> Solar is the host-side LSDP client; Retina — the PC/desktop carrier of
> Vision, the umbrella name for LSML rendering (decision 2026-12-11) — is
> the only renderer on this path: one render path, not two engines. Iris
> is Vision's Android mobile carrier (in `lumencast-vision`, also the base
> for building other apps); it is outside the Solar path. Existing
> technical identifiers (`public/vision/`, `presentation=vision`, file and
> contract names) are unchanged until renamed in code.

Start here: [README](../README.md) (status, what Solar is / is not,
ecosystem placement), then this index.

```mermaid
flowchart LR
  Canvas[ZabCanvas: source + assets + Blue manifest] --> Solar[Solar: LSDP client, pinned acquisition]
  Orion[Orion: executes Blue, publishes LSML] --> LSDP[native LSDP server]
  LSDP --> Solar
  Solar --> Retina[Retina (Vision PC): LSML/LSMLZ admission, retained GPU render]
  Retina --> Front[complete front canvas: CEF / Prism / Pulsar]
```

## Architecture

| Document | What it is |
|---|---|
| [architecture/overview.md](architecture/overview.md) | Architecture, entry boundaries, responsibilities, code ownership, validation |
| [development/architecture.md](development/architecture.md) | Responsibilities and extension boundaries (detailed) |
| [development/code-map.md](development/code-map.md) | Generated code index — do not edit derived rows (`npm run code:map`) |
| [development/native-lsdp.md](development/native-lsdp.md) | Native LSDP in Solar |
| [development/render-cadence.md](development/render-cadence.md) | Native mutation render cadence |
| [development/source-cache.md](development/source-cache.md) | Immutable source cache |
| [development/motion-system.md](development/motion-system.md) | Motion system |
| [development/scene-feature-map.md](development/scene-feature-map.md) | Scene feature map |
| [development/sound-system.md](development/sound-system.md) | Sound system |
| [development/file-size-policy.md](development/file-size-policy.md) | File-size policy |
| [development/maturity.md](development/maturity.md) | Local maturity and evidence (qualification numbers) |

## Decisions (ADR)

| Document | What it is |
|---|---|
| [adr/001-dual-build-host-bundle.md](adr/001-dual-build-host-bundle.md) | **Historical** — dual build (library + host bundle), 2026-06-08. Describes a prior implementation, not the current runtime. |
| [adr/ADR-002-solar-vision-single-render-path.md](adr/ADR-002-solar-vision-single-render-path.md) | **Current** — one render path: Solar hosts, Retina (Vision PC carrier) renders |
| [adr/ADR-003-lsdp-tcp-only.md](adr/ADR-003-lsdp-tcp-only.md) | **Current, unresolved divergence** — Solar speaks LSDP-TCP/2.0-draft2, not LSDP/1 |

## Contracts

| Document | What it is |
|---|---|
| [contracts/lsdp-native-contract.md](contracts/lsdp-native-contract.md) | LSDP-native contract as used by Solar |
| [contracts/solar-vision-host-contract-v1.md](contracts/solar-vision-host-contract-v1.md) | Solar ↔ Retina (Vision PC carrier) host contract v1 (file name unchanged) |

## Runbooks

| Document | What it is |
|---|---|
| [runbooks/qualification.md](runbooks/qualification.md) | Qualify Solar, Orion and CEF (candidate procedure) |
| [runbooks/prism-integration.md](runbooks/prism-integration.md) | Prism integration plan — integration remains to be done |
| [runbooks/incident-render.md](runbooks/incident-render.md) | Render incident (local qualification / Prism integration scope) |
| [runbooks/release-deploy.md](runbooks/release-deploy.md) | Release and deployment contract |

## Security and proposals

| Document | What it is |
|---|---|
| [security.md](security.md) | Security posture of Solar (no secrets, fail-closed admission, pinned assets) |
| [proposals/solar-vision-security.md](proposals/solar-vision-security.md) | **Proposal, not a decision** — ZabRender-based security model, render proof, Pulsar parity, Prism plan |
| [work-items.md](work-items.md) | Work items towards 20/20 (P0 / P1 / P2) |

## Evidence

`evidence/` holds dated local qualification evidence (feature modules,
roster images, editable cache, audits). Evidence describes its own
candidate, not the current runtime. The qualification numbers cited in
the README and in [development/maturity.md](development/maturity.md)
come from the 5 October 2026 campaign.

## What lives elsewhere

- Vision (LSML rendering umbrella — Retina PC/desktop carrier, Iris Android mobile carrier): [Lumencast/lumencast-vision](https://github.com/Lumencast/lumencast-vision) — its own [`docs/`](https://github.com/Lumencast/lumencast-vision/tree/main/docs).
- LSDP/1 and LSML specifications: [Lumencast/lumencast-protocol](https://github.com/Lumencast/lumencast-protocol).
- Native LSDP server: [Lumencast/lumencast-lsdp-native](https://github.com/Lumencast/lumencast-lsdp-native).
- Blue execution: [ZabLaboratory/Orion](https://github.com/ZabLaboratory/Orion).
- Scene authoring: [ZabLaboratory/ZabCanvas](https://github.com/ZabLaboratory/ZabCanvas).
- Integration target: [ZabLaboratory/Prism](https://github.com/ZabLaboratory/Prism).
