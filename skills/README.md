# Skills

Source of truth for Copilot skills lives **inside the plugin**, because Agent Plugins 1.0 discovers skills only from `skills/` at the plugin root:

- `plugin/skills/walletwall-evidence/SKILL.md`

This directory is intentionally not a second copy. Add further skills under `plugin/skills/<name>/` (name = directory, lowercase, hyphenated) and extend `packages/mcp/test/sandbox/plugin.test.ts` if they need new checks.

A skill's `references/` folder is generated, never edited: it holds every `walletwall://` resource the skill's `SKILL.md` names, as the bytes the server serves, for hosts that do not expose MCP resources. After changing which resources a skill names, run `npm run gen:skill-references` and name the new files in the skill text; `packages/mcp/test/repo/skill-references.test.ts` refuses drift.

Skill rules: never claim truth or guarantee; always surface limitations and conflicts; never turn missing into zero/false; never convert quantity to USD without price evidence; use `VAULT_TECHNICAL_READINESS` wording; never ask for keys; never give investment advice or identify people.
