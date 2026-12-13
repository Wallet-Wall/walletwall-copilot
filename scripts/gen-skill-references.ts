import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expectedReferences, referenceDrift } from "./skill-references.ts";

/**
 * Writes each skill's references/ folder from the server's resources (see scripts/skill-references.ts), or with --check
 * reports any drift and exits 1. It never deletes: a file a skill no longer names is reported for removal by hand.
 */
const root = fileURLToPath(new URL("..", import.meta.url));

if (process.argv.includes("--check")) {
  const drift = referenceDrift(root);
  if (drift.length > 0) {
    for (const line of drift) console.error(line);
    console.error("Skill references differ from the served resources. Run: npm run gen:skill-references");
    process.exit(1);
  }
  console.log("skill references verified");
} else {
  const stray: string[] = [];
  let count = 0;
  for (const [skill, files] of expectedReferences(root)) {
    const dir = join(root, "plugin", "skills", skill, "references");
    if (existsSync(dir)) for (const name of readdirSync(dir)) if (!files.has(name)) stray.push(`plugin/skills/${skill}/references/${name}`);
    if (files.size === 0) continue;
    mkdirSync(dir, { recursive: true });
    for (const [name, bytes] of files) {
      writeFileSync(join(dir, name), bytes);
      count++;
    }
  }
  console.log(`wrote ${count} skill reference files`);
  if (stray.length > 0) {
    for (const path of stray) console.error(`${path}: not a resource its skill names; remove it by hand`);
    process.exit(1);
  }
}
