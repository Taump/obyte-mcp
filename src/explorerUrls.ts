import { MAINNET_EXPLORER, TESTNET_EXPLORER } from "./constants.js";
import type { Network } from "./types.js";

function explorerBaseUrl(network: Network): string {
  return network === "testnet" ? TESTNET_EXPLORER : MAINNET_EXPLORER;
}

/** Explorer page listing an asset's description and holders. */
export function assetExplorerUrl(network: Network, symbolOrAsset: string): string {
  return `${explorerBaseUrl(network)}/asset/${encodeURIComponent(symbolOrAsset)}`;
}
