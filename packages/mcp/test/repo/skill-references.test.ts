import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { RESOURCES, readResource } from "../../src/resources.ts";
import { createServer } from "../../src/server.ts";
import { referenceDrift, referenceFileName, resourcesNamedBy } from "../../../../scripts/skill-references.ts";
import { ROOT } from "../support/harness.ts";

/**
 * Hosts that do not expose MCP resources (GitHub Copilot's default harness and cloud agent, ChatGPT) still load a skill's
 * own files. Each shipped skill therefore carries, in its references/ folder, every walletwall:// resource it names, as
 * the same bytes the server serves: one source, two ways in.
 */

const SKILLS_DIR = join(ROOT, "plugin", "skills");
const skills = readdirSync(SKILLS_DIR).sort();
const skillText = (skill: string): string => readFileSync(join(SKILLS_DIR, skill, "SKILL.md"), "utf8");
const referencesDir = (skill: string): string => join(SKILLS_DIR, skill, "references");

async function connect(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer().connect(b);
  const client = new Client({ name: "skill-references-test", version: "0" });
  await client.connect(a);
  return client;
}

interface Example {
  toolCall: { name: string; arguments: Record<string, unknown> };
  expected: {
    classification?: string;
    criteria?: { id: string; outcome: string; reason: string }[];
    assertions?: Record<string, { supportState: string; freshnessState: string; finalityState: string | null; authoritySatisfied: boolean; limitations: string[] }>;
    invariantViolationCount?: number;
  };
}

describe("skill references (schemas and examples for hosts without MCP resources)", () => {
  test("every shipped skill names at least one walletwall:// resource", () => {
    assert.deepEqual(skills, ["vault-readiness", "walletwall-authority", "walletwall-evidence", "walletwall-evidence-audit"]);
    for (const skill of skills) assert.ok(resourcesNamedBy(skillText(skill)).length > 0, skill);
  });

  test("every resource a skill names is in its references/ folder, byte for byte as the server serves it", () => {
    let files = 0;
    for (const skill of skills) {
      for (const uri of resourcesNamedBy(skillText(skill))) {
        const file = join(referencesDir(skill), referenceFileName(uri));
        assert.ok(existsSync(file), `${skill} lacks references/${referenceFileName(uri)} for ${uri}`);
        assert.ok(readFileSync(file).equals(Buffer.from(readResource(uri)?.read() ?? "", "utf8")), `${skill}: ${uri} differs from the served bytes`);
        files++;
      }
    }
    // vault-readiness 3, walletwall-authority 2, walletwall-evidence-audit 1, walletwall-evidence 8.
    assert.equal(files, 14);
  });

  test("a references/ folder holds exactly the resources its skill names, and the generator finds no drift", () => {
    for (const skill of skills) {
      const expected = resourcesNamedBy(skillText(skill)).map(referenceFileName).sort();
      assert.deepEqual(readdirSync(referencesDir(skill)).sort(), expected, skill);
    }
    assert.deepEqual(referenceDrift(ROOT), []);
  });

  test("each skill names every reference file it ships, so a host without resources can find them", () => {
    for (const skill of skills) {
      const text = skillText(skill);
      for (const file of readdirSync(referencesDir(skill))) assert.ok(text.includes(`references/${file}`), `${skill} never names references/${file}`);
    }
  });

  test("file names follow the resource URI, so the two ways in are easy to match", () => {
    assert.equal(referenceFileName("walletwall://schemas/claims"), "schemas-claims.json");
    assert.equal(referenceFileName("walletwall://schemas/evidence"), "schemas-evidence.json");
    assert.equal(referenceFileName("walletwall://spec/wwep"), "spec-wwep.md");
    assert.equal(referenceFileName("walletwall://examples/vault-readiness-established"), "examples-vault-readiness-established.json");
    assert.throws(() => referenceFileName("walletwall://no/such/resource"), /not a served resource/);
    assert.deepEqual(resourcesNamedBy("see walletwall://examples/ and `walletwall://schemas/claims`."), ["walletwall://schemas/claims"]);
  });
});

describe("host profiles", () => {
  test("a tools-only host reaches every documented example result from the skill files alone", async () => {
    const c = await connect();
    // Such a host never sends resources/*: any attempt fails this test.
    const request = c.request.bind(c);
    c.request = ((req: { method: string }, ...rest: unknown[]) => {
      assert.ok(!req.method.startsWith("resources/"), `a tools-only host sent ${req.method}`);
      return (request as (...args: unknown[]) => unknown)(req, ...rest);
    }) as typeof c.request;
    let checked = 0;
    for (const skill of skills) {
      for (const file of readdirSync(referencesDir(skill)).filter((f) => f.startsWith("examples-"))) {
        const example = JSON.parse(readFileSync(join(referencesDir(skill), file), "utf8")) as Example;
        const result = await c.callTool({ name: example.toolCall.name, arguments: example.toolCall.arguments });
        assert.notEqual(result.isError, true, `${skill}/${file}`);
        const got = result.structuredContent as {
          classification?: string;
          criteria?: { id: string; outcome: string; reason: string }[];
          assertions?: { assertionId: string; supportState: string; freshnessState: string; finalityState: string | null; authority: { satisfied: boolean } | null; limitations: string[] }[];
          invariantViolationCount?: number;
        };
        const want = example.expected;
        if (want.classification !== undefined) assert.equal(got.classification, want.classification, `${skill}/${file}`);
        if (want.criteria !== undefined) assert.deepEqual(got.criteria?.map(({ id, outcome, reason }) => ({ id, outcome, reason })), want.criteria, `${skill}/${file}`);
        if (want.invariantViolationCount !== undefined) assert.equal(got.invariantViolationCount, want.invariantViolationCount, `${skill}/${file}`);
        for (const [id, w] of Object.entries(want.assertions ?? {})) {
          const a = got.assertions?.find((x) => x.assertionId === id);
          assert.ok(a, `${skill}/${file}: ${id}`);
          assert.deepEqual(
            { supportState: a.supportState, freshnessState: a.freshnessState, finalityState: a.finalityState, authoritySatisfied: a.authority?.satisfied, limitations: a.limitations },
            w,
            `${skill}/${file}: ${id}`,
          );
        }
        checked++;
      }
    }
    assert.ok(checked >= 6, `${checked} example files checked`);
    await c.close();
  });

  test("a host that reads resources gets the same bytes as the files, and every resource is still served", async () => {
    const c = await connect();
    const { resources } = await c.listResources();
    assert.deepEqual(resources.map((r) => r.uri), RESOURCES.map((r) => r.uri));
    for (const skill of skills) {
      for (const file of readdirSync(referencesDir(skill))) {
        const uri = resourcesNamedBy(skillText(skill)).find((u) => referenceFileName(u) === file);
        assert.ok(uri, `${skill}/${file}`);
        const served = await c.readResource({ uri });
        assert.equal((served.contents[0] as { text: string }).text, readFileSync(join(referencesDir(skill), file), "utf8"), `${skill}/${file}`);
      }
    }
    await c.close();
  });
});
