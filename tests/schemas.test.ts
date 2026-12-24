import { describe, expect, it } from "vitest";
import { accountSchema, firmSchema, parseDecimalInput } from "../src/domain/schemas";

describe("números escritos a mano", () => {
  it.each([
    ["25", "25"], ["25.000", "25000"], ["1.234,56", "1234.56"], ["1,234.56", "1234.56"], ["105,20", "105.20"],
    ["105.20", "105.20"], ["US$ 2.000", "2000"], ["90 %", "90"], ["0.500", "0.500"], ["", null], ["abc", "NaN"],
  ])("%s → %s", (input, out) => expect(parseDecimalInput(input)).toBe(out));
});

const firmBase = { name: "Apex", default_trader_share_pct: "90", default_transfer_fee: "25", is_active: "on" };

describe("formulario de empresa", () => {
  it("regla escalonada completa", () => {
    const r = firmSchema.safeParse({ ...firmBase, has_tier: "on", split_tier_threshold: "25.000", split_tier_pct_before: "100" });
    expect(r.success && r.data.split_tier_threshold).toBe("25000");
  });
  it("tramo incompleto da error en el umbral", () => {
    const r = firmSchema.safeParse({ ...firmBase, has_tier: "on", split_tier_pct_before: "100" });
    expect(r.success).toBe(false);
    expect(!r.success && r.error.issues[0].path[0]).toBe("split_tier_threshold");
  });
  it("sin tramo se borran sus valores", () => {
    const r = firmSchema.safeParse({ ...firmBase, split_tier_threshold: "1000", split_tier_pct_before: "100" });
    expect(r.success && r.data.split_tier_threshold).toBeNull();
  });
  it("porcentaje sobre 100 es inválido", () => expect(firmSchema.safeParse({ ...firmBase, default_trader_share_pct: "120" }).success).toBe(false));
});

describe("formulario de cuenta", () => {
  const base = { firm_id: "0b9a2c55-6f1e-4c2b-9d0a-3f1e2a4b5c6d", label: "PRO008", phase: "financiada", status: "activa" };
  it("válida con lo mínimo", () => expect(accountSchema.safeParse(base).success).toBe(true));
  it("cuenta perdida exige fecha de cierre", () => {
    const r = accountSchema.safeParse({ ...base, status: "perdida" });
    expect(!r.success && r.error.issues[0].path[0]).toBe("closed_on");
  });
  it("cierre anterior a la apertura es inválido", () =>
    expect(accountSchema.safeParse({ ...base, opened_on: "2026-10-10", closed_on: "2026-10-01" }).success).toBe(false));
});

import { expenseSchema } from "../src/domain/schemas";

describe("formulario de gasto", () => {
  const base = { kind: "cost", status: "paid", occurred_on: "2026-10-15", category: "evaluacion", amount: "105,20", currency: "USD", fx_usd_clp: "945,30" };
  it("normaliza montos chilenos", () => {
    const r = expenseSchema.safeParse(base);
    expect(r.success && r.data.data.amount).toBe("105.20");
    expect(r.success && r.data.data.fx_usd_clp).toBe("945.30");
    expect(r.success && r.data.data.usd_rate).toBeNull();
  });
  it("stablecoin sin tasa → 1", () => {
    const r = expenseSchema.safeParse({ ...base, currency: "USDT" });
    expect(r.success && r.data.data.usd_rate).toBe("1");
  });
  it("reembolso exige gasto original", () => {
    const r = expenseSchema.safeParse({ ...base, kind: "refund" });
    expect(!r.success && r.error.issues[0].path[0]).toBe("refund_of_id");
  });
  it("cuenta sin empresa es inválido", () => {
    expect(expenseSchema.safeParse({ ...base, account_id: "0b9a2c55-6f1e-4c2b-9d0a-3f1e2a4b5c6d" }).success).toBe(false);
  });
  it("monto cero o sin dólar es inválido", () => {
    expect(expenseSchema.safeParse({ ...base, amount: "0" }).success).toBe(false);
    expect(expenseSchema.safeParse({ ...base, fx_usd_clp: "" }).success).toBe(false);
  });
});

import { batchAccountLabels, splitRefs } from "../src/domain/schemas";

describe("varias compras iguales", () => {
  const base = { kind: "cost", status: "paid", occurred_on: "2026-10-19", category: "evaluacion", amount: "144", currency: "USD", fx_usd_clp: "950", firm_id: "0b9a2c55-6f1e-4c2b-9d0a-3f1e2a4b5c6d" };
  it("12 compras sin n.º de orden", () => {
    const r = expenseSchema.safeParse({ ...base, quantity: "12" });
    expect(r.success && r.data.batch.quantity).toBe(12);
  });
  it("n.º de orden: uno por compra", () => {
    expect(expenseSchema.safeParse({ ...base, quantity: "3", external_ref: "#11, #12, #13" }).success).toBe(true);
    const bad = expenseSchema.safeParse({ ...base, quantity: "3", external_ref: "11 12" });
    expect(!bad.success && bad.error.issues[0].path[0]).toBe("external_ref");
  });
  it("no permite hash con varias compras ni más de 50", () => {
    expect(expenseSchema.safeParse({ ...base, quantity: "2", tx_hash: "0xabc" }).success).toBe(false);
    expect(expenseSchema.safeParse({ ...base, quantity: "51" }).success).toBe(false);
  });
  it("crear cuentas exige nombre", () => {
    expect(expenseSchema.safeParse({ ...base, quantity: "2", create_accounts: "on" }).success).toBe(false);
    const ok = expenseSchema.safeParse({ ...base, quantity: "2", create_accounts: "on", account_prefix: "Select 50K", account_start: "5" });
    expect(ok.success && ok.data.batch.accounts).toEqual({ prefix: "Select 50K", start: 5 });
  });
  it("utilidades", () => {
    expect(splitRefs("#1, 2;3\n4")).toEqual(["1", "2", "3", "4"]);
    expect(batchAccountLabels("Select 50K", 5, 3)).toEqual(["Select 50K 5", "Select 50K 6", "Select 50K 7"]);
  });
});

import { estimateReceived, payoutRpcArgs, payoutSchema } from "../src/domain/schemas";

describe("payouts", () => {
  const base = { firm_id: "0b9a2c55-6f1e-4c2b-9d0a-3f1e2a4b5c6d", account_id: "1b9a2c55-6f1e-4c2b-9d0a-3f1e2a4b5c6d", requested_on: "2026-10-22", requested_amount: "2.000", trader_share_pct: "90", transfer_fee: "25" };
  it("estimado Lucid: 2.000 × 90 % − 25 = 1.775", () => expect(estimateReceived("2000", "90", "25")).toBe("1775.00"));
  it("Apex mezclado: 3.000 × 93,333333 % − 25 = 2.775", () => expect(estimateReceived("3000", "93.333333", "25")).toBe("2775.00"));
  it("nunca negativo", () => expect(estimateReceived("10", "90", "25")).toBe("0.00"));
  it("pagado exige dólar del día", () => {
    expect(payoutSchema.safeParse({ ...base, status: "paid" }).success).toBe(false);
    expect(payoutSchema.safeParse({ ...base, status: "paid", fx_usd_clp: "950" }).success).toBe(true);
  });
  it("monto real exige cuánto llegó", () =>
    expect(payoutSchema.safeParse({ ...base, status: "paid", fx_usd_clp: "950", receipt_mode: "actual" }).success).toBe(false));
  it("la cuenta es opcional; la empresa no", () => {
    const r = payoutSchema.safeParse({ ...base, account_id: "", status: "requested" });
    expect(r.success && r.data.account_id).toBeNull();
    expect(payoutSchema.safeParse({ ...base, account_id: undefined, status: "requested" }).success).toBe(true);
    expect(payoutSchema.safeParse({ ...base, firm_id: "", status: "requested" }).success).toBe(false);
  });
  it.each(["requested", "approved", "paid"])("%s: manda siempre los 20 argumentos a save_payout", (status) => {
    // Lo mínimo que envía el formulario: sin fecha de pago, hash ni cuenta
    const p = payoutSchema.parse({ ...base, account_id: "", status, notes: "", ...(status === "paid" ? { fx_usd_clp: "950" } : {}) });
    const args = JSON.parse(JSON.stringify(payoutRpcArgs(null, p)));
    expect(Object.keys(args)).toHaveLength(20);
    if (status !== "paid") expect(args).toMatchObject({ p_paid_on: null, p_tx_hash: null, p_receipt_mode: "none" });
  });
  it("solicitado no exige dólar", () => expect(payoutSchema.safeParse({ ...base, status: "requested" }).success).toBe(true));
});

import { deviceLabel, sha256Hex } from "../src/lib/trusted-device";

describe("dispositivos recordados", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", "iPhone · Safari"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36", "Windows · Chrome"],
    ["Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36", "Android · Chrome"],
    ["", "Dispositivo"],
  ])("%s → %s", (ua, label) => expect(deviceLabel(ua)).toBe(label));
  it("sha256", async () => expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
});
