import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/cliArgs.js";
import { CLIENT_NAMES } from "../src/configSnippets.js";

describe("cli args", () => {
  it("defaults to starting the server", () => {
    const parsed = parseCliArgs([]);
    expect(parsed.command).toBe("server");
    expect(parsed.options).toEqual({});
  });

  it("parses install flags", () => {
    const parsed = parseCliArgs(["install", "--client", "cursor", "--name", "obyte-testnet", "--network", "testnet", "--dry-run"]);
    expect(parsed.command).toBe("install");
    expect(parsed.install).toEqual({ dryRun: true, client: "cursor", serverName: "obyte-testnet" });
    expect(parsed.options.network).toBe("testnet");
  });

  it("accepts every supported client", () => {
    for (const client of CLIENT_NAMES) {
      expect(parseCliArgs(["install", "--client", client]).install.client).toBe(client);
      expect(parseCliArgs(["setup", "--client", client]).setup.client).toBe(client);
    }
  });

  it("lists the supported clients when one is unknown", () => {
    expect(() => parseCliArgs(["install", "--client", "notepad"])).toThrow(/--client must be one of .*cursor/);
  });

  it("rejects unknown arguments and missing values", () => {
    expect(() => parseCliArgs(["--nope"])).toThrow(/Unknown argument/);
    expect(() => parseCliArgs(["--network"])).toThrow(/--network requires a value/);
    expect(() => parseCliArgs(["--hub", "--network"])).toThrow(/--hub requires a value/);
  });

  it("parses bounded numeric options", () => {
    const parsed = parseCliArgs(["--timeout-ms", "5000", "--max-concurrency", "2", "--max-output-bytes", "32768"]);
    expect(parsed.options).toMatchObject({ timeoutMs: 5000, maxConcurrency: 2, maxOutputBytes: 32768 });
    expect(() => parseCliArgs(["--timeout-ms", "abc"])).toThrow(/requires an integer/);
  });

  it("maps every value flag to its option", () => {
    const parsed = parseCliArgs([
      "--network", "testnet",
      "--hub", "https://h.example/api",
      "--token-registry", "REG",
      "--mainnet-hub", "https://m.example/api",
      "--testnet-hub", "https://t.example/api",
      "--mainnet-token-registry", "MREG",
      "--testnet-token-registry", "TREG",
      "--timeout-ms", "5000",
      "--max-concurrency", "2",
      "--max-output-bytes", "32768"
    ]);
    expect(parsed).toEqual({
      command: "server",
      options: {
        network: "testnet",
        hubAddress: "https://h.example/api",
        tokenRegistryAddress: "REG",
        mainnetHubAddress: "https://m.example/api",
        testnetHubAddress: "https://t.example/api",
        mainnetTokenRegistryAddress: "MREG",
        testnetTokenRegistryAddress: "TREG",
        timeoutMs: 5000,
        maxConcurrency: 2,
        maxOutputBytes: 32768
      },
      setup: { printOnly: false },
      install: { dryRun: false },
      doctor: { json: false }
    });
  });

  it("recognises commands and their aliases only in first position", () => {
    expect(parseCliArgs(["setup"]).command).toBe("setup");
    expect(parseCliArgs(["install"]).command).toBe("install");
    expect(parseCliArgs(["doctor"]).command).toBe("doctor");
    for (const alias of ["--help", "-h", "help"]) expect(parseCliArgs([alias]).command).toBe("help");
    for (const alias of ["--version", "-v", "version"]) expect(parseCliArgs([alias]).command).toBe("version");
    expect(() => parseCliArgs(["--network", "testnet", "setup"])).toThrow(/Unknown argument: setup/);
    expect(() => parseCliArgs(["doctor", "--help"])).toThrow(/Unknown argument: --help/);
  });

  it("parses boolean flags for any command", () => {
    const parsed = parseCliArgs(["doctor", "--json", "--print-only", "--dry-run"]);
    expect(parsed.doctor).toEqual({ json: true });
    expect(parsed.setup).toEqual({ printOnly: true });
    expect(parsed.install).toEqual({ dryRun: true });
  });

  it("applies --client to both setup and install and lets the last value win", () => {
    const parsed = parseCliArgs(["setup", "--client", "cursor", "--client", "codex", "--hub", "a", "--hub", "b"]);
    expect(parsed.setup.client).toBe("codex");
    expect(parsed.install.client).toBe("codex");
    expect(parsed.options.hubAddress).toBe("b");
  });

  it("reports precise errors for bad values", () => {
    expect(() => parseCliArgs(["--network", "foo"])).toThrow('--network must be "mainnet" or "testnet"');
    expect(() => parseCliArgs(["--network", "--hub"])).toThrow('--network must be "mainnet" or "testnet"');
    expect(() => parseCliArgs(["--network", ""])).toThrow("--network requires a value");
    expect(() => parseCliArgs(["--timeout-ms"])).toThrow("--timeout-ms requires a value");
    expect(() => parseCliArgs(["--max-concurrency", "1.5"])).toThrow("--max-concurrency requires an integer");
    expect(() => parseCliArgs(["--max-output-bytes", "--json"])).toThrow("--max-output-bytes requires a value");
    expect(() => parseCliArgs(["--name"])).toThrow("--name requires a value");
    expect(() => parseCliArgs(["--client"])).toThrow("--client requires a value");
    for (const flag of ["--hub", "--token-registry", "--mainnet-hub", "--testnet-hub", "--mainnet-token-registry", "--testnet-token-registry"]) {
      expect(() => parseCliArgs([flag]), flag).toThrow(`${flag} requires a value`);
      expect(() => parseCliArgs([flag, ""]), flag).toThrow(`${flag} requires a value`);
    }
    try {
      parseCliArgs(["--bogus"]);
      throw new Error("expected parseCliArgs to throw");
    } catch (error: any) {
      expect(error.code).toBe("CONFIG_ERROR");
    }
  });

  it("skips empty arguments and does not range-check numbers", () => {
    expect(parseCliArgs(["", "--json", ""]).doctor.json).toBe(true);
    expect(parseCliArgs(["--timeout-ms", "-5"]).options.timeoutMs).toBe(-5);
    expect(parseCliArgs(["--timeout-ms", "1e3"]).options.timeoutMs).toBe(1000);
  });
});
