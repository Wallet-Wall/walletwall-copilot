import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { RESOURCES, readResource } from "../packages/mcp/src/resources.ts";

/**
 * Skill references: each shipped skill carries, in its references/ folder, every walletwall:// resource its SKILL.md
 * names, as the exact bytes the server serves. Hosts that do not expose MCP resources still load a skill's own files.
 * The skill text decides which resources a skill gets, the server's resource table decides their bytes, and nothing
 * here is written by hand.
 */

const EXTENSIONS: Readonly<Record<string, string>> = {
  "application/json": ".json",
  "application/schema+json": ".json",
  "text/markdown": ".md",
};

/** The file name of a resource inside a references/ folder: its URI path with "/" as "-", plus the type's extension. */
export function referenceFileName(uri: string): string {
  const resource = RESOURCES.find((r) => r.uri === uri);
  const extension = resource === undefined ? undefined : EXTENSIONS[resource.mimeType];
  if (resource === undefined || extension === undefined) throw new Error(`${uri} is not a served resource with a known type`);
  return `${uri.slice("walletwall://".length).replaceAll("/", "-")}${extension}`;
}

/** The served resources a skill text names in full, without repeats, in order. A partial URI names nothing. */
export function resourcesNamedBy(text: string): string[] {
  const named = new Set(text.match(/walletwall:\/\/[a-z0-9/-]+/g) ?? []);
  return RESOURCES.map((r) => r.uri).filter((uri) => named.has(uri)).sort();
}

/** Every skill's expected reference files: skill directory name -> file name -> bytes. */
export function expectedReferences(root: string): Map<string, Map<string, Buffer>> {
  const skillsDir = join(root, "plugin", "skills");
  const out = new Map<string, Map<string, Buffer>>();
  for (const skill of readdirSync(skillsDir).sort()) {
    const text = readFileSync(join(skillsDir, skill, "SKILL.md"), "utf8");
    const files = new Map<string, Buffer>();
    for (const uri of resourcesNamedBy(text)) files.set(referenceFileName(uri), Buffer.from(readResource(uri)?.read() ?? "", "utf8"));
    out.set(skill, files);
  }
  return out;
}

/** Differences between the committed references and the expected ones, one line each; empty when they match. */
export function referenceDrift(root: string): string[] {
  const drift: string[] = [];
  for (const [skill, files] of expectedReferences(root)) {
    const dir = join(root, "plugin", "skills", skill, "references");
    const present = existsSync(dir) ? readdirSync(dir).sort() : [];
    for (const name of present) if (!files.has(name)) drift.push(`${skill}/references/${name}: not a resource this skill names`);
    for (const [name, bytes] of files) {
      if (!present.includes(name)) drift.push(`${skill}/references/${name}: missing`);
      else if (!readFileSync(join(dir, name)).equals(bytes)) drift.push(`${skill}/references/${name}: differs from the served resource`);
    }
  }
  return drift;
}
