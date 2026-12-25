import { describe, expect, it } from "vitest";
import { z } from "zod/v4";
import { buildRuntimeConfig } from "../src/config.js";
import { registerPrompts, registerResources } from "./helpers/harness.js";

/** Characterisation of the prompt and resource contract clients can observe. */

const SAMPLE_ARGS: Record<string, Record<string, string>> = {
  analyze_obyte_address: { address: "ADDR" },
  inspect_obyte_unit: { unit: "UNIT" },
  debug_aa_response: { trigger_unit: "TRIGGER" },
  resolve_obyte_asset: { value: "OUSD" },
  plan_aa_dry_run: { address: "AAADDR" },
  summarize_portfolio: { addresses: "A, B" }
};

describe("prompt contract", () => {
  it("registers the same prompts with the same metadata, arguments and text", () => {
    const described = registerPrompts().map((prompt) => ({
      name: prompt.name,
      title: prompt.meta.title,
      description: prompt.meta.description,
      argsSchema: z.toJSONSchema(prompt.meta.argsSchema, { io: "input" }),
      withoutNetwork: prompt.render(SAMPLE_ARGS[prompt.name]),
      withNetwork: prompt.render({ ...SAMPLE_ARGS[prompt.name], network: "testnet" })
    }));
    expect(described).toMatchSnapshot();
  });

  it("rejects unknown prompt arguments and networks", () => {
    for (const prompt of registerPrompts()) {
      const args = SAMPLE_ARGS[prompt.name];
      expect(prompt.meta.argsSchema.safeParse(args).success, prompt.name).toBe(true);
      expect(prompt.meta.argsSchema.safeParse({ ...args, network: "othernet" }).success, prompt.name).toBe(false);
      expect(prompt.meta.argsSchema.safeParse({ ...args, extra: "x" }).success, prompt.name).toBe(false);
    }
  });
});

describe("resource contract", () => {
  it("registers the same resources with the same metadata and contents", async () => {
    const config = buildRuntimeConfig({}, {});
    const described = [];
    for (const resource of registerResources(config)) {
      described.push({
        name: resource.name,
        uri: resource.uri,
        meta: resource.meta,
        contents: await resource.read(new URL(resource.uri))
      });
    }
    expect(described).toMatchSnapshot();
  });

  it("renders the effective config in obyte://config/current", async () => {
    const config = buildRuntimeConfig({ OBYTE_TESTNET_HUB_ADDRESS: "https://t.example/api" }, { network: "testnet" });
    const resource = registerResources(config).find((candidate) => candidate.uri === "obyte://config/current")!;
    const result = (await resource.read(new URL(resource.uri))) as { contents: Array<{ text: string }> };
    const json = result.contents[0]!.text.split("```json\n")[1]!.split("\n```")[0]!;
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(config)));
  });
});
