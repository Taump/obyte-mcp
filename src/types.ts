export type Network = "mainnet" | "testnet";
export type ConfigSource = "env" | "cli" | "default";

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "CONFIG_ERROR"
  | "HUB_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "OUTPUT_TOO_LARGE"
  | "SECRET_INPUT_REJECTED"
  | "INTERNAL_ERROR";

export interface NetworkConfig {
  network: Network;
  hubAddress: string;
  tokenRegistryAddress: string | undefined;
  hubSource: ConfigSource;
  tokenRegistrySource: ConfigSource | "unset";
}

export interface RuntimeConfig {
  defaultNetwork: Network;
  defaultNetworkSource: ConfigSource;
  networks: Record<Network, NetworkConfig>;
  timeoutMs: number;
  maxConcurrency: number;
  maxOutputBytes: number;
  limitsSource: {
    timeoutMs: ConfigSource;
    maxConcurrency: ConfigSource;
    maxOutputBytes: ConfigSource;
  };
}

export interface CliOptions {
  network?: Network | undefined;
  hubAddress?: string | undefined;
  tokenRegistryAddress?: string | undefined;
  mainnetHubAddress?: string | undefined;
  testnetHubAddress?: string | undefined;
  mainnetTokenRegistryAddress?: string | undefined;
  testnetTokenRegistryAddress?: string | undefined;
  timeoutMs?: number | undefined;
  maxConcurrency?: number | undefined;
  maxOutputBytes?: number | undefined;
}
