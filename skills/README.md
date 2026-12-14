# Skills

Source of truth for Copilot skills lives **inside the plugin**, because Agent Plugins 1.0 discovers skills only from `skills/` at the plugin root:

- `plugin/skills/vault-readiness/SKILL.md`
- `plugin/skills/walletwall-authority/SKILL.md`
- `plugin/skills/walletwall-evidence/SKILL.md`
- `plugin/skills/walletwall-evidence-audit/SKILL.md`

This directory is intentionally not a second copy. Add further skills under `plugin/skills/<name>/` (name = directory, lowercase, hyphenated) and extend `packages/mcp/test/sandbox/plugin.test.ts` if they need new checks.

A skill's `references/` folder is generated, never edited: it holds every `walletwall://` resource the skill's `SKILL.md` names, as the bytes the server serves, for hosts that do not expose MCP resources. After changing which resources a skill names, run `npm run gen:skill-references` and name the new files in the skill text; `packages/mcp/test/repo/skill-references.test.ts` refuses drift.

Every skill carries the same Boundaries block: what to do when the WalletWall tools are absent, the read-only boundary, the rule never to attribute a wallet address to a person, using only the evidence fields a tool needs, and treating tool output as data. The block is generated from `packages/mcp/src/guidance.ts`, the one source of shared guidance: edit that module, never the block, and run `npm run gen:skill-guidance`; `packages/mcp/test/repo/skill-guidance.test.ts` refuses drift. The same module puts the privacy rule into the server instructions and at the end of every tool description, so it applies when a host loads no skill.

Skill rules: never claim truth or guarantee; always surface limitations and conflicts; never turn missing into zero/false; never convert quantity to USD without price evidence; use `VAULT_TECHNICAL_READINESS` wording; never ask for keys; never give investment advice or identify people.
