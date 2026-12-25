import type { RuntimeConfig } from "./types.js";

/**
 * Everything that differs between the MCP clients this package can register
 * itself with: their names, how they are registered (own CLI or a JSON config
 * file), and the manual instructions printed for each.
 */

export type ClientName = "codex" | "claude-desktop" | "claude-code" | "cursor" | "vscode";

/** The order in which clients are installed and listed. */
export const CLIENT_NAMES: readonly ClientName[] = ["vscode", "cursor", "codex", "claude-desktop", "claude-code"];

export const DEFAULT_SERVER_NAME = "obyte";

export interface Invocation {
  command: string;
  args: string[];
}

/** Clients registered by running their own CLI. The others are configured by writing their JSON config file. */
const CLIENT_CLI_COMMANDS: Partial<Record<ClientName, string>> = {
  "claude-code": "claude",
  codex: "codex",
  vscode: "code"
};

/** The CLI executable that registers MCP servers for this client, if it has one. */
export function clientCliCommand(client: ClientName): string | undefined {
  return CLIENT_CLI_COMMANDS[client];
}

/** `@latest` makes npx use the published release even when an older global or local copy exists. */
const PACKAGE_SPEC = "obyte-mcp@latest";

/** The `npx` arguments that launch the server with the given runtime config. */
export function commandArgs(config: RuntimeConfig): string[] {
  const args = ["-y", PACKAGE_SPEC];
  if (config.defaultNetwork !== "mainnet") args.push("--network", config.defaultNetwork);
  if (config.networks.mainnet.hubSource !== "default") args.push("--mainnet-hub", config.networks.mainnet.hubAddress);
  if (config.networks.testnet.hubSource !== "default") args.push("--testnet-hub", config.networks.testnet.hubAddress);
  if (isOverride(config.networks.mainnet.tokenRegistrySource) && config.networks.mainnet.tokenRegistryAddress) {
    args.push("--mainnet-token-registry", config.networks.mainnet.tokenRegistryAddress);
  }
  if (isOverride(config.networks.testnet.tokenRegistrySource) && config.networks.testnet.tokenRegistryAddress) {
    args.push("--testnet-token-registry", config.networks.testnet.tokenRegistryAddress);
  }
  return args;
}

function isOverride(source: string): boolean {
  return source === "env" || source === "cli";
}

/** The `command`/`args` for the entry written into a JSON-style client config (`npx obyte-mcp@latest ...`). */
export function serverEntry(config: RuntimeConfig): Invocation {
  return { command: "npx", args: commandArgs(config) };
}

/** The client CLI command that registers the server; undefined for clients configured through a JSON file. */
export function installInvocation(client: ClientName, config: RuntimeConfig, serverName: string): Invocation | undefined {
  const command = clientCliCommand(client);
  if (!command) return undefined;
  const entry = serverEntry(config);
  if (client === "claude-code") {
    return { command, args: ["mcp", "add", "--transport", "stdio", serverName, "--", entry.command, ...entry.args] };
  }
  if (client === "codex") {
    return { command, args: ["mcp", "add", serverName, "--", entry.command, ...entry.args] };
  }
  return { command, args: ["--add-mcp", vscodeAddMcpPayload(entry, serverName)] };
}

function vscodeAddMcpPayload(entry: Invocation, serverName: string): string {
  return JSON.stringify({ name: serverName, command: entry.command, args: entry.args });
}

interface ClientSnippet {
  heading: string;
  render: (entry: Invocation, serverName: string) => string;
}

const SNIPPETS: Record<ClientName, ClientSnippet> = {
  vscode: {
    heading: "VS Code",
    render: (entry, serverName) => `Add to \`.vscode/mcp.json\` (workspace) or your user \`settings.json\` under \`"mcp"\`:

${fencedJson({ servers: { [serverName]: { type: "stdio", command: entry.command, args: entry.args } } })}

Or register it from a terminal:

${fencedShell(`code --add-mcp '${vscodeAddMcpPayload(entry, serverName)}'`)}`
  },
  cursor: {
    heading: "Cursor",
    render: (entry, serverName) => `Edit \`~/.cursor/mcp.json\` (global) or \`.cursor/mcp.json\` (this project) and restart Cursor:

${mcpServersJson(entry, serverName)}`
  },
  codex: {
    heading: "Codex CLI",
    render: (entry, serverName) => `Add to \`~/.codex/config.toml\`:

\`\`\`toml
[mcp_servers.${serverName}]
command = ${JSON.stringify(entry.command)}
args = [${entry.args.map((value) => JSON.stringify(value)).join(", ")}]
\`\`\`

Or register it from a terminal (newer Codex CLI):

${fencedShell(`codex mcp add ${serverName} -- ${shellCommand(entry)}`)}`
  },
  "claude-desktop": {
    heading: "Claude Desktop",
    render: (entry, serverName) => `Edit \`claude_desktop_config.json\` and restart Claude Desktop:

${mcpServersJson(entry, serverName)}`
  },
  "claude-code": {
    heading: "Claude Code",
    render: (entry, serverName) => `${fencedShell(`claude mcp add --transport stdio ${serverName} -- ${shellCommand(entry)}`)}

The \`--\` before \`${entry.command}\` is required. Without it, Claude Code can parse server flags as Claude flags.`
  }
};

/** Manual registration instructions for one client, as markdown. */
export function configSnippet(client: ClientName, config: RuntimeConfig, serverName = DEFAULT_SERVER_NAME): string {
  return SNIPPETS[client].render(serverEntry(config), serverName);
}

/** Manual registration instructions for every client, each under its own heading. */
export function allConfigSnippets(config: RuntimeConfig, serverName = DEFAULT_SERVER_NAME): string {
  return CLIENT_NAMES.map((client) => `## ${SNIPPETS[client].heading}\n\n${configSnippet(client, config, serverName)}\n`).join("\n");
}

function mcpServersJson(entry: Invocation, serverName: string): string {
  return fencedJson({ mcpServers: { [serverName]: { command: entry.command, args: entry.args } } });
}

function shellCommand(entry: Invocation): string {
  return `${entry.command} ${entry.args.map(shellQuote).join(" ")}`;
}

function fencedJson(value: unknown): string {
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}

function fencedShell(command: string): string {
  return `\`\`\`bash\n${command}\n\`\`\``;
}

function shellQuote(value: string): string {
  if (/^[A-Za-z0-9._/:=@-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, "'\\''")}'`;
}
