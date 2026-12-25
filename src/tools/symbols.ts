import * as schemas from "../schemas.js";
import { getAssetBySymbol, getDecimalsBySymbolOrAsset, getSymbolByAsset } from "../symbols.js";
import { defineTool, registryOptions } from "./define.js";
import type { ToolDefinition } from "./define.js";

/** Token registry lookups: asset id <-> symbol, and decimals. */
export const symbolTools: ToolDefinition[] = [
  defineTool({
    name: "obyte_get_official_token_registry_address",
    title: "Get Token Registry Address",
    schema: schemas.registrySchema,
    description:
      "Returns the token registry address for the selected network. The mainnet default comes from obyte.js; custom and testnet registries must be explicitly trusted by the user.",
    handler: async (args, { network }) => ({
      network: network.network,
      token_registry_address: args.token_registry_address ?? network.tokenRegistryAddress ?? null,
      trust_model: "Registry mappings are metadata convenience, not proof of asset legitimacy."
    })
  }),
  defineTool({
    name: "obyte_get_symbol_by_asset",
    title: "Get Symbol By Asset",
    schema: schemas.symbolByAssetSchema,
    description:
      "Resolves an Obyte asset id to a token symbol through the selected registry. base/null maps to GBYTE; unknown assets fall back to the first sanitized asset characters as in obyte.js.",
    handler: async (args, { client, network }) =>
      getSymbolByAsset(client, args.asset, registryOptions(network, args.token_registry_address))
  }),
  defineTool({
    name: "obyte_get_asset_by_symbol",
    title: "Get Asset By Symbol",
    schema: schemas.assetBySymbolSchema,
    description:
      "Resolves a token symbol to an Obyte asset id through the selected registry. Symbols are uppercased before lookup. GBYTE, MBYTE, KBYTE, and BYTE resolve to base.",
    handler: async (args, { client, network }) =>
      getAssetBySymbol(client, args.symbol, registryOptions(network, args.token_registry_address))
  }),
  defineTool({
    name: "obyte_get_decimals_by_symbol_or_asset",
    title: "Get Decimals By Symbol Or Asset",
    schema: schemas.decimalsSchema,
    description:
      "Returns decimals for base aliases or a registry-known token symbol/asset. Symbols are uppercased before lookup. base and GBYTE use 9, MBYTE 6, KBYTE 3, BYTE 0. Registry data is untrusted metadata.",
    handler: async (args, { client, network }) =>
      getDecimalsBySymbolOrAsset(client, args.symbol_or_asset, registryOptions(network, args.token_registry_address))
  })
];
