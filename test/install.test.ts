import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInstall } from "../src/install.js";
import { runSetup } from "../src/setup.js";

/**
 * Characterisation of `obyte-mcp install` / `setup --print-only`.
 *
 * Every test runs against a throwaway HOME and an empty PATH, and only the
 * JSON-file path (Cursor) is ever applied for real: client CLIs are exercised
 * in dry-run mode only, so no real MCP client config can be touched.
 */

// os.homedir() ignores HOME on Windows; never risk writing to a real profile there.
const describeSandboxed = process.platform === "win32" ? describe.skip : describe;

let home: string;
let output: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "obyte-mcp-install-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("PATH", join(home, "empty-bin"));
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("OBYTE_")) vi.stubEnv(name, undefined as unknown as string);
  }
  if (homedir() !== home) throw new Error("HOME sandbox is not in effect; refusing to run install tests");
  output = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: any) => {
    output += String(chunk);
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  rmSync(home, { recursive: true, force: true });
});

function printed(): string {
  return output.replaceAll(home, "<HOME>");
}

const cursorConfig = () => join(home, ".cursor", "mcp.json");

describeSandboxed("install", () => {
  it("prints the CLI command for CLI-registered clients in dry-run mode", async () => {
    for (const client of ["claude-code", "codex", "vscode"] as const) {
      await runInstall({ network: "testnet", testnetHubAddress: "https://t.example/api" }, { dryRun: true, client, serverName: "my obyte" });
    }
    expect(printed()).toMatchSnapshot();
    expect(process.exitCode).toBeUndefined();
  });

  it("describes the JSON edit for Cursor in dry-run mode without touching disk", async () => {
    await runInstall({}, { dryRun: true, client: "cursor" });
    expect(printed()).toMatchSnapshot();
    expect(existsSync(join(home, ".cursor"))).toBe(false);
  });

  it("targets the Claude Desktop config file in dry-run mode", async () => {
    await runInstall({}, { dryRun: true, client: "claude-desktop" });
    expect(output).toContain("## claude-desktop\nConfig file: ");
    expect(output).toContain(`${join("Claude", "claude_desktop_config.json")}\n`);
    expect(output).toContain('Would add server "obyte":\n  {"command":"npx","args":["-y","obyte-mcp@latest"]}\n');
    expect(output).toContain("dry  claude-desktop: would edit ");
  });

  it("skips undetected clients and prints manual snippets when nothing is installed", async () => {
    await runInstall({}, { dryRun: false });
    expect(printed()).toMatchSnapshot();
    expect(process.exitCode).toBeUndefined();
  });

  it("only acts on detected clients when no client is targeted", async () => {
    mkdirSync(join(home, ".cursor"));
    await runInstall({}, { dryRun: true });
    expect(printed()).toMatchSnapshot();
  });

  it("prints manual steps when the Cursor config directory does not exist", async () => {
    await runInstall({}, { dryRun: false, client: "cursor" });
    expect(printed()).toMatchSnapshot();
    expect(existsSync(join(home, ".cursor"))).toBe(false);
  });

  it("creates the Cursor config when the directory exists", async () => {
    mkdirSync(join(home, ".cursor"));
    await runInstall({ network: "testnet" }, { dryRun: false, client: "cursor" });
    expect(readFileSync(cursorConfig(), "utf8")).toBe(
      `${JSON.stringify({ mcpServers: { obyte: { command: "npx", args: ["-y", "obyte-mcp@latest", "--network", "testnet"] } } }, null, 2)}\n`
    );
    expect(existsSync(`${cursorConfig()}.bak`)).toBe(false);
    expect(printed()).toMatchSnapshot();
  });

  it("merges into an existing Cursor config, keeps other keys and backs the file up", async () => {
    mkdirSync(join(home, ".cursor"));
    const original = JSON.stringify({ theme: "dark", mcpServers: { other: { command: "x" }, obyte: { command: "old" } } });
    writeFileSync(cursorConfig(), original);

    await runInstall({}, { dryRun: false, client: "cursor" });

    expect(readFileSync(`${cursorConfig()}.bak`, "utf8")).toBe(original);
    expect(JSON.parse(readFileSync(cursorConfig(), "utf8"))).toEqual({
      theme: "dark",
      mcpServers: { other: { command: "x" }, obyte: { command: "npx", args: ["-y", "obyte-mcp@latest"] } }
    });
    expect(printed()).toMatchSnapshot();
  });

  it("registers under a custom server name next to existing servers", async () => {
    mkdirSync(join(home, ".cursor"));
    writeFileSync(cursorConfig(), "");
    await runInstall({}, { dryRun: false, client: "cursor", serverName: "obyte-testnet" });
    expect(JSON.parse(readFileSync(cursorConfig(), "utf8"))).toEqual({
      mcpServers: { "obyte-testnet": { command: "npx", args: ["-y", "obyte-mcp@latest"] } }
    });
    expect(output).toContain('Added server "obyte-testnet". Restart cursor to load it.');
  });

  it.each([
    ["invalid JSON", "{ not json", "existing config is not valid JSON"],
    ["a JSON array", "[1, 2]", "existing config is not a JSON object"]
  ])("leaves a config holding %s untouched and fails", async (_label, contents, reason) => {
    mkdirSync(join(home, ".cursor"));
    writeFileSync(cursorConfig(), contents);

    await runInstall({}, { dryRun: false, client: "cursor" });

    expect(readFileSync(cursorConfig(), "utf8")).toBe(contents);
    expect(existsSync(`${cursorConfig()}.bak`)).toBe(false);
    expect(output).toContain(`${reason}: ${cursorConfig()}. Left the file untouched. Add this manually:`);
    expect(output).toContain(`fail cursor: ${reason}: ${cursorConfig()}`);
    expect(process.exitCode).toBe(1);
  });

  it("rejects an invalid runtime config before doing anything", async () => {
    await expect(runInstall({ hubAddress: "http://insecure.example" }, { dryRun: true, client: "cursor" })).rejects.toThrow(/https/);
    expect(output).toBe("");
  });
});

describeSandboxed("setup --print-only", () => {
  it("prints the header and every client snippet", async () => {
    await runSetup({}, { printOnly: true });
    expect(printed()).toMatchSnapshot();
  });

  it("prints one client's snippet with the resolved overrides", async () => {
    await runSetup({ network: "testnet", hubAddress: "https://x.example/api/", tokenRegistryAddress: "REG" }, { printOnly: true, client: "codex" });
    expect(printed()).toMatchSnapshot();
  });
});
