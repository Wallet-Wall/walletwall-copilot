import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BOUNDARIES_END, BOUNDARIES_START, boundariesBlock } from "../packages/mcp/src/guidance.ts";

/**
 * Writes the shared Boundaries block (packages/mcp/src/guidance.ts) into every plugin/skills/<name>/SKILL.md between
 * its markers, or with --check reports each skill whose block is missing, repeated or different and exits 1. It never
 * adds the markers: where the block sits in a skill is an editorial choice made in that skill.
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const skillsDir = join(root, "plugin", "skills");
const check = process.argv.includes("--check");
const block = boundariesBlock("local");
const problems: string[] = [];
let written = 0;

for (const skill of readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
  const path = join(skillsDir, skill, "SKILL.md");
  const text = readFileSync(path, "utf8");
  const start = text.indexOf(BOUNDARIES_START);
  const end = text.indexOf(BOUNDARIES_END);
  if (start < 0 || end < start || text.includes(BOUNDARIES_START, start + 1) || text.includes(BOUNDARIES_END, end + 1)) {
    problems.push(`plugin/skills/${skill}/SKILL.md: needs exactly one Boundaries block between its two markers`);
    continue;
  }
  const next = text.slice(0, start) + block + text.slice(end + BOUNDARIES_END.length);
  if (next === text) continue;
  if (check) problems.push(`plugin/skills/${skill}/SKILL.md: the Boundaries block differs from packages/mcp/src/guidance.ts`);
  else {
    writeFileSync(path, next);
    written++;
  }
}

if (problems.length > 0) {
  for (const line of problems) console.error(line);
  if (check) console.error("Skill guidance differs from packages/mcp/src/guidance.ts. Run: npm run gen:skill-guidance");
  process.exit(1);
}
console.log(check ? "skill guidance verified" : `wrote the Boundaries block into ${written} skill(s)`);
