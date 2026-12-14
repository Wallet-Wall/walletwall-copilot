# WalletWall MCPB and MCP Registry metadata

The WalletWall MCP server is also packaged as an MCPB (MCP Bundle) so the official MCP Registry can list it. The package changes no runtime behavior: it contains the same single-file server that ships inside the plugin, started the same way (`node`, stdio, no arguments, no environment).

| Item | Value |
| --- | --- |
| Package | `walletwall.mcpb`, a deterministic stored ZIP built by `scripts/pack-mcpb.ts` |
| WalletWall integrity fingerprint | `security/mcpb.sha512` (checked by `npm run verify:mcpb` and CI on Linux and Windows) |
| MCP Registry compatibility digest | `security/mcpb.sha256`, retained only for the Registry `fileSha256` field |
| Manifest | `mcpb/manifest.json` (MCPB manifest 0.3) |
| Registry metadata | `server.json` (schema 2025-12-11), name `io.github.Wallet-Wall/walletwall` |
| Transport | stdio only; no remote URL, no environment variable, no credential |

## Contents

Exactly four files, nothing else:

```text
manifest.json
server/walletwall-mcp.mjs        byte-identical to plugin/server/walletwall-mcp.mjs
LICENSE
THIRD_PARTY_NOTICES.md           the plugin notices without the canvas font section
```

No canvas, skill, evals, documents, `.git`, `node_modules` or development files.

## Reproduce

```text
npm run verify:mcpb                                       # verifies both digests and cross-checks Git objects at HEAD
node scripts/pack-mcpb.ts --out walletwall.mcpb --ref <commit>
```

Entries are stored (not compressed), sorted by path, with a fixed timestamp and mode, so the bytes do not depend on the machine, operating system, zlib version or checkout settings. Both recorded digests are computed from those exact same deterministic bytes. WalletWall treats SHA-512 as its current integrity fingerprint; `server.json` carries the SHA-256 value as `fileSha256` because that field is defined by the external Registry schema. Repository tests fail if either value drifts or if `server.json` disagrees with the compatibility digest.

## Registry listing

The official MCP Registry lists two published versions:

- `0.2.0`, published on 2026-10-24 (UTC) from the `v0.2.0` tag with `mcp-publisher publish server.json`. It was authenticated for the `Wallet-Wall` organization namespace with a fine-grained token that had organization Members read-only access; the token was not stored.
- `0.2.1`, published on 2026-10-26 from the `v0.2.1` tag.

Query: `https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.Wallet-Wall/walletwall`. Both listed asset URLs use the repository's former name, which GitHub redirects.

Each published asset rebuilds byte for byte from its tag with `node scripts/pack-mcpb.ts --out <file> --ref <tag>`. On 2026-12-14 both rebuilds matched the `fileSha256` the registry lists. The registry did not validate `fileSha256`; MCP clients do.

## Package version in the development tree

The MCPB contains the server bundle, so a bundle change changes the package bytes and both recorded digests. Until the next package version is published, the tree carries it in `mcpb/manifest.json` and `server.json`, and every change made before then belongs to that version.

The next version is `0.2.2`. `0.2.1` was the claim-contract and example resources and structured shape diagnostics, and its published asset must never be replaced. Since `0.2.1`, `0.2.2` adds:

- the evaluator's fail-closed corrections for identity and temporal inconsistencies, reused record ids, record order, supersession and retirement (#33 to #37), and the local adapter's hardening (#32);
- a suggested readiness assertion that no longer forwards caller-supplied subject text, and the data-not-instruction sentence in the server instructions;
- engine-owned output contracts (an `outputSchema` on every tool) and the MCP resource-not-found error for an unknown resource (#60);
- the rule never to attribute a wallet address to a person, in the server instructions and in every tool description (#62);
- manifest links that use the repository's current name.

Version `0.2.2` is not published. `server.json` names the asset its release will carry, `https://github.com/Wallet-Wall/walletwall-copilot/releases/download/v0.2.2/walletwall.mcpb`. That link returns 404 until the `v0.2.2` release is published, and until then the registry lists `0.2.1` as its latest version.

Publishing is a release step, described in `docs/RELEASE_V0.3.5.md`:

1. Build the asset from the tagged commit with `pack-mcpb.ts --out <file> --ref <tag>`. This checks the bytes against `security/mcpb.sha512` and `security/mcpb.sha256` recorded at that commit.
2. Attach the asset to the `v0.2.2` GitHub Release.
3. Re-run `mcp-publisher publish server.json`.

## Install, upgrade and uninstall in Claude Desktop

- **Install:** download `walletwall.mcpb` from a published GitHub Release and open it with Claude Desktop, then review and install it. It needs no configuration and no credential. The manifest requires Node.js 22.18 or newer (`compatibility.runtimes.node`).
- **Upgrade:** open the newer `walletwall.mcpb`. It keeps the name `walletwall` and has a higher version, and no settings need to carry over.
- **Uninstall:** remove the extension in Claude Desktop's extension settings. The server writes no files and keeps no state.

No test here drives the Claude Desktop interface itself. What the repository checks, and what was last checked by hand, is in `docs/RELEASE_V0.3.5.md`.

## What this is not

Publishing server metadata to a registry is discovery, not endorsement or certification. The registry hosts metadata only; the artifact is the GitHub Release asset named in `server.json`. The MCPB is not signed.
