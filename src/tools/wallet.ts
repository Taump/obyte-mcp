import { formatAmount, summarizeBalanceAmounts } from "../amounts.js";
import { BASE_DECIMALS } from "../constants.js";
import { ObyteMcpError } from "../errors.js";
import { isPlainObject } from "../jsonUtils.js";
import type { ObyteHttpClient } from "../obyteClient.js";
import * as schemas from "../schemas.js";
import { fundingSources, walletType } from "../wallet/addressProfile.js";
import { clusterWallet } from "../wallet/clusterWallet.js";
import { LedgerReader } from "../wallet/ledgerReader.js";
import type { ReadBudget } from "../wallet/ledgerReader.js";
import { traceOrigin } from "../wallet/traceOrigin.js";
import { defineTool, registryOptions } from "./define.js";
import type { ToolDefinition } from "./define.js";

/** Kept under the 60 s after which common MCP clients give up on a call. */
const BUDGET: ReadBudget = { maxRequests: 300, deadlineMs: 45_000 };
const MAX_FUNDING_SOURCES = 5;
/** Hub limit for one get_balances call is 100 addresses. */
const BALANCES_CHUNK = 100;

const HEURISTIC_NOTE =
  "Addresses are linked by heuristics based on how Obyte wallets build transactions. The ledger does not record wallets, so this is probable, not proven, and it never identifies a person. Only a message signed by the address proves ownership.";

/** Tools that see through temporary change addresses of multi-address (not single-address) wallets. */
export const walletTools: ToolDefinition[] = [
  defineTool({
    name: "obyte_detect_change",
    title: "Detect Change Output",
    schema: schemas.detectChangeSchema,
    amounts: true,
    description:
      "Tells which output of one Obyte transaction is the sender's own change and which are real payments, with the evidence. Use to answer \"how much was actually sent and to whom\". Multi-address wallets send change to a brand-new address, which looks like a second recipient. To find who a payment came from use obyte_trace_origin instead.",
    handler: async (args, { client }) => {
      const reader = new LedgerReader(client, BUDGET);
      const unit = await reader.unit(args.unit);
      const change = await reader.detectChange(unit);
      return {
        unit: unit.unit,
        senders: unit.authors,
        ...change,
        outputs: unit.payments.flatMap((payment) =>
          payment.outputs.map((output) => ({
            address: output.address,
            asset: payment.asset,
            raw_amount: output.amount,
            ...(payment.asset === "base" ? { display_amount: `${formatAmount(output.amount, BASE_DECIMALS)} GBYTE` } : {}),
            role: outputRole(output.address, change.change_address, change.status)
          }))
        ),
        note: HEURISTIC_NOTE
      };
    }
  }),
  defineTool({
    name: "obyte_trace_origin",
    title: "Trace Origin Wallet",
    schema: schemas.traceOriginSchema,
    amounts: true,
    description:
      "Recommended tool whenever the user asks who really sent an Obyte payment, or which wallet is behind a temporary (one-time) address. Multi-address wallets pay from change addresses that are used once; this walks the chain of change back to the wallet's permanent address. Pass exactly one of unit (the received transaction) or address (the sender). Returns origin_address, the path with evidence for every hop, confidence, and funding_sources (who pays that wallet; a separate wallet unless proven otherwise). When complete is false, origin_address is only the earliest address reached and stop_reason says why. May take up to 45 seconds.",
    handler: async (args, { client }) => {
      const reader = new LedgerReader(client, BUDGET);
      const unit = args.unit === undefined ? undefined : await reader.unit(args.unit);
      if (unit && !unit.signed) {
        throw new ObyteMcpError("VALIDATION_ERROR", "This unit was sent by an autonomous agent, not a wallet. Trace the unit that triggered the agent instead.", {
          autonomous_agent: unit.authors[0]
        });
      }
      const start = unit ? unit.authors[0] : args.address;
      if (start === undefined) throw new ObyteMcpError("HUB_ERROR", "The unit has no authors", { unit: args.unit });

      const trace = await traceOrigin(reader, start, args.max_hops);
      // Already cached by the walk unless its budget ran out.
      const history = await reader.history(trace.origin_address).catch(() => null);
      const sources = history ? fundingSources(history, trace.origin_address) : [];
      return {
        ...(unit ? { unit: unit.unit, senders: unit.authors } : {}),
        ...trace,
        wallet_type: history ? walletType(history, trace.origin_address) : "unknown",
        funding_sources: sources.slice(0, MAX_FUNDING_SOURCES).map(({ raw_bytes_received, ...source }) => ({
          ...source,
          display_received: `${formatAmount(raw_bytes_received, BASE_DECIMALS)} GBYTE`
        })),
        funding_sources_total: sources.length,
        note: HEURISTIC_NOTE
      };
    }
  }),
  defineTool({
    name: "obyte_cluster_wallet",
    title: "Cluster Wallet Addresses",
    schema: schemas.clusterWalletSchema,
    amounts: true,
    description:
      "Collects the addresses that probably belong to the same Obyte wallet as the given address (co-signers and change addresses, in both directions) and their combined balance. Use when the user asks for all addresses or the total balance of a multi-address wallet; to only find the sender behind a temporary address use the faster obyte_trace_origin. One wrong link can add a stranger's wallet, so keep min_confidence at \"strong\" unless the user accepts more risk. When complete is false the wallet may have more addresses and a higher balance. May take up to 45 seconds.",
    handler: async (args, { client, network }) => {
      const cluster = await clusterWallet(new LedgerReader(client, BUDGET), args.address, {
        maxAddresses: args.max_addresses,
        minConfidence: args.min_confidence
      });
      const addresses = cluster.members.map((member) => member.address);
      const balanceSummary = args.include_balances
        ? await summarizeBalanceAmounts(client, await getAllBalances(client, addresses), { ...registryOptions(network), network: network.network })
        : undefined;
      return { address_count: addresses.length, balance_summary: balanceSummary, ...cluster, note: HEURISTIC_NOTE };
    }
  })
];

function outputRole(address: string, changeAddress: string | null, status: string): "change" | "payment" | "unknown" {
  if (address === changeAddress) return "change";
  return status === "ambiguous" ? "unknown" : "payment";
}

async function getAllBalances(client: ObyteHttpClient, addresses: string[]): Promise<Record<string, unknown>> {
  const chunks: string[][] = [];
  for (let index = 0; index < addresses.length; index += BALANCES_CHUNK) chunks.push(addresses.slice(index, index + BALANCES_CHUNK));
  const results = await Promise.all(chunks.map((chunk) => client.getBalances(chunk)));
  return Object.assign({}, ...results.filter(isPlainObject));
}
