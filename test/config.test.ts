import { describe, expect, it } from "vitest";
import { buildRuntimeConfig, normalizeHubAddress } from "../src/config.js";

describe("config", () => {
  it("exposes both networks with mainnet default", () => {
    const config = buildRuntimeConfig({}, {});
    expect(config.defaultNetwork).toBe("mainnet");
    expect(config.networks.mainnet.hubAddress).toBe("https://obyte.org/api");
    expect(config.networks.mainnet.tokenRegistryAddress).toBe("O6H6ZIFI57X3PLTYHOCVYPP5A553CYFQ");
    expect(config.networks.testnet.hubAddress).toBe("https://testnet.obyte.org/api");
    expect(config.networks.testnet.tokenRegistryAddress).toBeUndefined();
  });

  it("keeps both networks available when default is testnet", () => {
    const config = buildRuntimeConfig({}, { network: "testnet" });
    expect(config.defaultNetwork).toBe("testnet");
    expect(config.networks.testnet.hubAddress).toBe("https://testnet.obyte.org/api");
    // mainnet stays reachable with its built-in defaults
    expect(config.networks.mainnet.hubAddress).toBe("https://obyte.org/api");
    expect(config.networks.mainnet.tokenRegistryAddress).toBe("O6H6ZIFI57X3PLTYHOCVYPP5A553CYFQ");
  });

  it("gives env precedence over cli for the default network", () => {
    const config = buildRuntimeConfig(
      { OBYTE_NETWORK: "testnet", OBYTE_HUB_ADDRESS: "https://env.example/api" },
      { network: "mainnet", hubAddress: "https://cli.example/api" }
    );
    expect(config.defaultNetwork).toBe("testnet");
    expect(config.defaultNetworkSource).toBe("env");
    // plain hub override applies to the default network (testnet here)
    expect(config.networks.testnet.hubAddress).toBe("https://env.example/api");
    expect(config.networks.testnet.hubSource).toBe("env");
  });

  it("applies plain overrides only to the default network", () => {
    const config = buildRuntimeConfig({}, { network: "testnet", tokenRegistryAddress: "TESTREG123" });
    expect(config.networks.testnet.tokenRegistryAddress).toBe("TESTREG123");
    // mainnet is unaffected and keeps its default registry
    expect(config.networks.mainnet.tokenRegistryAddress).toBe("O6H6ZIFI57X3PLTYHOCVYPP5A553CYFQ");
  });

  it("supports per-network overrides regardless of default", () => {
    const config = buildRuntimeConfig(
      { OBYTE_TESTNET_TOKEN_REGISTRY_ADDRESS: "TNREG", OBYTE_MAINNET_HUB_ADDRESS: "https://mhub.example/api" },
      {}
    );
    expect(config.networks.testnet.tokenRegistryAddress).toBe("TNREG");
    expect(config.networks.testnet.tokenRegistrySource).toBe("env");
    expect(config.networks.mainnet.hubAddress).toBe("https://mhub.example/api");
    expect(config.networks.mainnet.hubSource).toBe("env");
  });

  it("allows https and localhost http hubs", () => {
    expect(normalizeHubAddress("https://example.org/api/")).toBe("https://example.org/api");
    expect(normalizeHubAddress("http://localhost:6611/api/")).toBe("http://localhost:6611/api");
    expect(normalizeHubAddress("http://127.0.0.1:6611/api")).toBe("http://127.0.0.1:6611/api");
  });

  it("rejects unsafe hub URLs", () => {
    expect(() => normalizeHubAddress("http://example.org/api")).toThrow(/https/);
    expect(() => normalizeHubAddress("ftp://example.org/api")).toThrow(/https/);
    expect(() => normalizeHubAddress("https://user:pass@example.org/api")).toThrow(/credentials/);
  });

  it("reports where each limit came from, with env taking precedence over cli", () => {
    const defaults = buildRuntimeConfig({}, {});
    expect(defaults).toMatchObject({ timeoutMs: 20_000, maxConcurrency: 4, maxOutputBytes: 262_144 });
    expect(defaults.limitsSource).toEqual({ timeoutMs: "default", maxConcurrency: "default", maxOutputBytes: "default" });

    const mixed = buildRuntimeConfig(
      { OBYTE_REQUEST_TIMEOUT_MS: "5000", OBYTE_MAX_CONCURRENCY: "" },
      { timeoutMs: 9000, maxConcurrency: 2 }
    );
    expect(mixed).toMatchObject({ timeoutMs: 5000, maxConcurrency: 2, maxOutputBytes: 262_144 });
    expect(mixed.limitsSource).toEqual({ timeoutMs: "env", maxConcurrency: "cli", maxOutputBytes: "default" });
  });

  it("rejects out-of-range and non-integer limits naming the env variable", () => {
    expect(() => buildRuntimeConfig({ OBYTE_REQUEST_TIMEOUT_MS: "999" }, {})).toThrow("OBYTE_REQUEST_TIMEOUT_MS must be an integer from 1000 to 120000");
    expect(() => buildRuntimeConfig({}, { maxConcurrency: 11 })).toThrow("OBYTE_MAX_CONCURRENCY must be an integer from 1 to 10");
    expect(() => buildRuntimeConfig({ OBYTE_MAX_OUTPUT_BYTES: "abc" }, {})).toThrow("OBYTE_MAX_OUTPUT_BYTES must be an integer from 16384 to 1048576");
    expect(() => buildRuntimeConfig({}, { maxOutputBytes: 1_048_577 })).toThrow(/OBYTE_MAX_OUTPUT_BYTES/);
  });

  it("produces the full default config shape", () => {
    expect(buildRuntimeConfig({}, {})).toEqual({
      defaultNetwork: "mainnet",
      defaultNetworkSource: "default",
      networks: {
        mainnet: {
          network: "mainnet",
          hubAddress: "https://obyte.org/api",
          tokenRegistryAddress: "O6H6ZIFI57X3PLTYHOCVYPP5A553CYFQ",
          hubSource: "default",
          tokenRegistrySource: "default"
        },
        testnet: {
          network: "testnet",
          hubAddress: "https://testnet.obyte.org/api",
          tokenRegistryAddress: undefined,
          hubSource: "default",
          tokenRegistrySource: "unset"
        }
      },
      timeoutMs: 20_000,
      maxConcurrency: 4,
      maxOutputBytes: 262_144,
      limitsSource: { timeoutMs: "default", maxConcurrency: "default", maxOutputBytes: "default" }
    });
  });

  it("orders per-network env, per-network cli, generic env, generic cli", () => {
    const all = buildRuntimeConfig(
      { OBYTE_MAINNET_HUB_ADDRESS: "https://env-net.example", OBYTE_HUB_ADDRESS: "https://env-generic.example" },
      { mainnetHubAddress: "https://cli-net.example", hubAddress: "https://cli-generic.example" }
    );
    expect(all.networks.mainnet).toMatchObject({ hubAddress: "https://env-net.example", hubSource: "env" });

    const noNetEnv = buildRuntimeConfig(
      { OBYTE_HUB_ADDRESS: "https://env-generic.example" },
      { mainnetHubAddress: "https://cli-net.example", hubAddress: "https://cli-generic.example" }
    );
    expect(noNetEnv.networks.mainnet).toMatchObject({ hubAddress: "https://cli-net.example", hubSource: "cli" });

    const generic = buildRuntimeConfig({ OBYTE_TOKEN_REGISTRY_ADDRESS: " ENVREG " }, { tokenRegistryAddress: "CLIREG" });
    expect(generic.networks.mainnet).toMatchObject({ tokenRegistryAddress: "ENVREG", tokenRegistrySource: "env" });
    expect(generic.networks.testnet).toMatchObject({ tokenRegistryAddress: undefined, tokenRegistrySource: "unset" });

    expect(() => buildRuntimeConfig({ OBYTE_NETWORK: "devnet" }, {})).toThrow('OBYTE_NETWORK must be "mainnet" or "testnet"');
    expect(buildRuntimeConfig({ OBYTE_NETWORK: "" }, { network: "testnet" }).defaultNetworkSource).toBe("cli");
  });
});
