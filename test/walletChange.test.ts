import { describe, expect, it } from "vitest";
import { definitionTemplate, detectChangeFromUnit, isSharedTemplate, scoreChange } from "../src/wallet/changeDetection.js";
import type { AddressFacts } from "../src/wallet/changeDetection.js";
import { compareUnits, parseUnit } from "../src/wallet/unit.js";
import type { LedgerUnit } from "../src/wallet/unit.js";

const NEW: AddressFacts = { usedBefore: false, template: null };
const USED: AddressFacts = { usedBefore: true, template: null };
const UNKNOWN: AddressFacts = { usedBefore: null, template: null };

function unit(overrides: Partial<LedgerUnit> & { out?: Array<[string, number]> } = {}): LedgerUnit {
  const { out = [["PAYEE", 5_000_000_000], ["CHANGE", 1_234_567_891]], ...rest } = overrides;
  return {
    unit: "U",
    mci: 10,
    timestamp: 1,
    authors: ["SENDER"],
    signed: true,
    payments: [{ asset: "base", outputs: out.map(([address, amount]) => ({ address, amount })) }],
    paymentOnly: true,
    commissionRecipient: null,
    ...rest
  };
}

const facts = (entries: Record<string, AddressFacts>) => new Map(Object.entries(entries));

describe("detectChangeFromUnit", () => {
  it("trusts the headers commission recipient of a multi-author unit", () => {
    expect(detectChangeFromUnit(unit({ authors: ["A", "B"], commissionRecipient: "CHANGE" }))).toMatchObject({
      status: "new_change_address",
      change_address: "CHANGE",
      confidence: "strong"
    });
  });

  it("does not mistake the payee of a send-all for change", () => {
    // ocore assigns the commission to the payee here, because the payee takes the change slot.
    const sendAll = unit({ authors: ["A", "B"], commissionRecipient: "PAYEE", out: [["PAYEE", 1_234_567_891]] });
    expect(detectChangeFromUnit(sendAll)).toMatchObject({ status: "no_change", change_address: null });
  });

  it("ignores a commission recipient that single-author units may set freely", () => {
    expect(detectChangeFromUnit(unit({ commissionRecipient: "PAYEE" }))).toBeUndefined();
  });

  it("recognises change returned to a single-address wallet", () => {
    expect(detectChangeFromUnit(unit({ out: [["PAYEE", 1000], ["SENDER", 77]] }))).toMatchObject({
      status: "returned_to_sender",
      change_address: "SENDER"
    });
  });

  it("reports autonomous agents", () => {
    expect(detectChangeFromUnit(unit({ signed: false }))?.status).toBe("autonomous_agent");
  });
});

describe("scoreChange", () => {
  it("is strong when the non-round output is also the only new address", () => {
    expect(scoreChange(unit(), null, facts({ PAYEE: USED, CHANGE: NEW }))).toMatchObject({
      change_address: "CHANGE",
      confidence: "strong",
      evidence: ["non_round_amount", "new_address", "only_new_address"]
    });
  });

  it("is only likely when histories are unknown or both outputs are new", () => {
    for (const other of [UNKNOWN, NEW]) {
      expect(scoreChange(unit(), null, facts({ PAYEE: other, CHANGE: other }))).toMatchObject({ change_address: "CHANGE", confidence: "likely" });
    }
  });

  it("refuses to guess when both amounts are non-round and both addresses are new", () => {
    const both = unit({ out: [["X", 1_234_567_891], ["Y", 987_654_321]] });
    const result = scoreChange(both, null, facts({ X: NEW, Y: NEW }));
    expect(result).toMatchObject({ status: "ambiguous", change_address: null, confidence: null });
    expect(result.candidates.map((candidate) => candidate.address)).toEqual(["X", "Y"]);
  });

  it("refuses to guess when the evidence conflicts", () => {
    expect(scoreChange(unit(), null, facts({ PAYEE: NEW, CHANGE: USED })).status).toBe("ambiguous");
  });

  it("excludes outputs whose definition differs from the sender's", () => {
    const single = definitionTemplate(["sig", { pubkey: "a" }]);
    const agent = definitionTemplate(["autonomous agent", {}]);
    const result = scoreChange(unit(), single, facts({ PAYEE: USED, CHANGE: { usedBefore: false, template: agent } }));
    expect(result.status).toBe("ambiguous");
    expect(result.candidates.map((candidate) => candidate.address)).toEqual(["PAYEE"]);
  });

  it("counts a shared multi-key template but not the ubiquitous single-key one", () => {
    const multi = definitionTemplate(["r of set", { required: 1, set: [["sig", { pubkey: "a" }], ["sig", { pubkey: "b" }]] }]);
    const single = definitionTemplate(["sig", { pubkey: "a" }]);
    const score = (template: string | null) => scoreChange(unit(), template, facts({ PAYEE: NEW, CHANGE: { usedBefore: false, template } }));
    expect(score(multi)).toMatchObject({ confidence: "strong", evidence: ["non_round_amount", "new_address", "same_multi_key_definition"] });
    expect(score(single)).toMatchObject({ confidence: "likely", evidence: ["non_round_amount", "new_address"] });
  });

  it("takes the lone bytes output of an asset payment as change", () => {
    const asset = unit({
      payments: [
        { asset: "base", outputs: [{ address: "CHANGE", amount: 1000 }] },
        { asset: "TOKEN", outputs: [{ address: "PAYEE", amount: 5 }, { address: "CHANGE", amount: 6 }] }
      ]
    });
    expect(scoreChange(asset, null, facts({ PAYEE: USED, CHANGE: NEW }))).toMatchObject({
      change_address: "CHANGE",
      confidence: "strong",
      evidence: ["only_bytes_output", "new_address", "only_new_address"]
    });
  });
});

describe("parsing", () => {
  it("orders by main chain index, then timestamp, with unstable units last", () => {
    // The hub omits `level`; relying on it silently made every address look new.
    const units = [unit({ unit: "c", mci: null }), unit({ unit: "b", mci: 5, timestamp: 2 }), unit({ unit: "a", mci: 5, timestamp: 1 })];
    expect(units.sort(compareUnits).map((entry) => entry.unit)).toEqual(["a", "b", "c"]);
  });

  it("tolerates malformed and private data", () => {
    expect(parseUnit(null)).toBeUndefined();
    expect(parseUnit({ unit: "U" })).toBeUndefined();
    const parsed = parseUnit({ unit: "U", authors: [{ address: "A", authentifiers: { r: "s" } }, 5], messages: [{ app: "payment", payload_hash: "h" }, "x"] });
    expect(parsed).toMatchObject({ authors: ["A"], signed: true, mci: null, payments: [{ asset: "private", outputs: [] }] });
  });

  it("detects definitions that involve other parties", () => {
    expect(isSharedTemplate(definitionTemplate(["and", [["address", "A"], ["address", "B"]]]))).toBe(true);
    expect(isSharedTemplate(definitionTemplate(["sig", { pubkey: "address" }]))).toBe(false);
    expect(definitionTemplate(null)).toBeNull();
  });
});
