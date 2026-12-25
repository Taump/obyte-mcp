import { parseNetwork } from "./config.js";
import { CLIENT_NAMES, type ClientName } from "./configSnippets.js";
import { ObyteMcpError } from "./errors.js";
import type { CliOptions } from "./types.js";

export type CommandName = "server" | "setup" | "install" | "doctor" | "help" | "version";

export interface ParsedCli {
  command: CommandName;
  options: CliOptions;
  setup: {
    printOnly: boolean;
    client?: ClientName;
  };
  install: {
    dryRun: boolean;
    client?: ClientName;
    serverName?: string;
  };
  doctor: {
    json: boolean;
  };
}

/** The first argument selects the command; anything else starts the server. */
const COMMANDS = new Map<string, CommandName>([
  ["setup", "setup"],
  ["install", "install"],
  ["doctor", "doctor"],
  ["--help", "help"],
  ["-h", "help"],
  ["help", "help"],
  ["--version", "version"],
  ["-v", "version"],
  ["version", "version"]
]);

type StringOption =
  | "hubAddress"
  | "tokenRegistryAddress"
  | "mainnetHubAddress"
  | "testnetHubAddress"
  | "mainnetTokenRegistryAddress"
  | "testnetTokenRegistryAddress";

/** Flags whose value is stored as-is in the runtime options. */
const STRING_OPTIONS = new Map<string, StringOption>([
  ["--hub", "hubAddress"],
  ["--token-registry", "tokenRegistryAddress"],
  ["--mainnet-hub", "mainnetHubAddress"],
  ["--testnet-hub", "testnetHubAddress"],
  ["--mainnet-token-registry", "mainnetTokenRegistryAddress"],
  ["--testnet-token-registry", "testnetTokenRegistryAddress"]
]);

/** Flags whose value must be an integer; ranges are checked later by buildRuntimeConfig. */
const INTEGER_OPTIONS = new Map<string, "timeoutMs" | "maxConcurrency" | "maxOutputBytes">([
  ["--timeout-ms", "timeoutMs"],
  ["--max-concurrency", "maxConcurrency"],
  ["--max-output-bytes", "maxOutputBytes"]
]);

export function parseCliArgs(argv: string[]): ParsedCli {
  const parsed: ParsedCli = {
    command: "server",
    options: {},
    setup: { printOnly: false },
    install: { dryRun: false },
    doctor: { json: false }
  };

  const args = [...argv];
  const command = args[0] === undefined ? undefined : COMMANDS.get(args[0]);
  if (command) {
    parsed.command = command;
    args.shift();
  }

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg) continue;

    if (arg === "--print-only") {
      parsed.setup.printOnly = true;
      continue;
    }
    if (arg === "--dry-run") {
      parsed.install.dryRun = true;
      continue;
    }
    if (arg === "--json") {
      parsed.doctor.json = true;
      continue;
    }

    // Every remaining flag consumes the next argument as its value.
    const next = args[index + 1];
    const stringOption = STRING_OPTIONS.get(arg);
    const integerOption = INTEGER_OPTIONS.get(arg);
    if (arg === "--network") {
      // Validated as a network name first, so a following flag reads as a bad network rather than a missing value.
      const network = parseNetwork(next, arg);
      if (network === undefined) throw new ObyteMcpError("CONFIG_ERROR", `${arg} requires a value`);
      parsed.options.network = network;
    } else if (stringOption) {
      parsed.options[stringOption] = requireString(next, arg);
    } else if (integerOption) {
      parsed.options[integerOption] = parseInteger(requireString(next, arg), arg);
    } else if (arg === "--client") {
      const client = parseClient(requireString(next, arg));
      parsed.setup.client = client;
      parsed.install.client = client;
    } else if (arg === "--name") {
      parsed.install.serverName = requireString(next, arg);
    } else {
      throw new ObyteMcpError("CONFIG_ERROR", `Unknown argument: ${arg}`);
    }
    index += 1;
  }

  return parsed;
}

function requireString(value: string | undefined, label: string): string {
  if (!value || value.startsWith("--")) throw new ObyteMcpError("CONFIG_ERROR", `${label} requires a value`);
  return value;
}

function parseInteger(value: string, label: string): number {
  const number = Number(value);
  if (!Number.isInteger(number)) throw new ObyteMcpError("CONFIG_ERROR", `${label} requires an integer`);
  return number;
}

function parseClient(value: string): ClientName {
  if (CLIENT_NAMES.includes(value as ClientName)) return value as ClientName;
  throw new ObyteMcpError("CONFIG_ERROR", `--client must be one of ${CLIENT_NAMES.join(", ")}`, { value });
}
