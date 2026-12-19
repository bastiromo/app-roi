import { describe, expect, it } from "vitest";
import { matchAll, matchCertificate, parseCertAmount, parseCertDate } from "../src/domain/cert-match";

// Payouts reales de Lucid (captura del usuario)
const P = [
  { id: "pro008-7oct", date: "2026-10-07", gross: 1003.5 },
  { id: "pro009-6oct", date: "2026-10-06", gross: 1064.13 },
  { id: "pro007-6oct", date: "2026-10-06", gross: 869.13 },
  { id: "pro008-29sep", date: "2026-09-29", gross: 1304.5 },
  { id: "pro007-29sep", date: "2026-09-29", gross: 905.25 },
  { id: "pro009-29sep", date: "2026-09-29", gross: 1290.75 },
  { id: "pro003-21jul", date: "2026-07-21", gross: 1552.38 },
  { id: "pro003-14jul", date: "2026-07-14", gross: 1009.75 },
  { id: "pro001-1jul", date: "2026-07-01", gross: 809.75 },
];

describe("lectura del texto (OCR)", () => {
  it("fechas en inglés, con errores típicos", () => {
    expect(parseCertDate("CEO, FOUNDER October 07, 2026 7E62-WMC0")).toBe("2026-10-07");
    expect(parseCertDate("July 02,2026 A: ty")).toBe("2026-07-02");
    expect(parseCertDate("QVYQ-VDR2 September 30, 2026")).toBe("2026-09-30");
    expect(parseCertDate("7 de octubre de 2026")).toBe("2026-10-07");
    expect(parseCertDate("November re, 2026")).toBeNull();
  });
  it("montos con coma de miles y letras confundidas", () => {
    expect(parseCertAmount("PAYOUT AMOUNT\n$1,933")).toBe(1933);
    expect(parseCertAmount("$4,0O0")).toBe(4000);
    expect(parseCertAmount("$810")).toBe(810);
    expect(parseCertAmount("$1,933.50")).toBe(1933.5);
    expect(parseCertAmount("sin monto")).toBeNull();
    expect(parseCertAmount("$1,933 0 \\ ly")).toBe(1933); // basura después del monto
    expect(parseCertAmount("$1, 932")).toBe(1932);
    expect(parseCertAmount("$4000")).toBe(4000);
  });
});

describe("emparejar con payouts", () => {
  it("un certificado = un payout (fecha del certificado un día después)", () => {
    expect(matchCertificate({ date: "2026-10-08", amount: 1004 }, P)?.ids).toEqual(["pro008-7oct"]);
    expect(matchCertificate({ date: "2026-07-02", amount: 810 }, P)?.ids).toEqual(["pro001-1jul"]);
    expect(matchCertificate({ date: "2026-07-22", amount: 1552 }, P)?.ids).toEqual(["pro003-21jul"]);
  });
  it("pagos pedidos el mismo día vienen sumados: $1,933 = PRO009 + PRO007", () => {
    expect(matchCertificate({ date: "2026-10-07", amount: 1933 }, P)?.ids.sort()).toEqual(["pro007-6oct", "pro009-6oct"]);
  });
  it("tres payouts sumados: $3,501", () => {
    expect(matchCertificate({ date: "2026-09-30", amount: 3501 }, P)?.ids).toHaveLength(3);
  });
  it("tolera el error de lectura de un dígito final ($1,935 leído en vez de $1,933)", () => {
    expect(matchCertificate({ date: "2026-10-07", amount: 1935 }, P)?.ids).toHaveLength(2);
  });
  it("sin fecha legible: empareja por monto si hay una sola opción", () => {
    expect(matchCertificate({ date: null, amount: 1010 }, P)?.ids).toEqual(["pro003-14jul"]);
  });
  it("sin fecha y con montos repetidos no adivina", () => {
    const dup = [...P, { id: "otro-1500", date: "2026-11-10", gross: 1500 }, { id: "otro2-1500", date: "2026-12-01", gross: 1500 }];
    expect(matchCertificate({ date: null, amount: 1500 }, dup)).toBeNull();
    expect(matchCertificate({ date: "2026-12-02", amount: 1500 }, dup)?.ids).toEqual(["otro2-1500"]);
  });
  it("sin coincidencia devuelve null", () => {
    expect(matchCertificate({ date: "2026-10-21", amount: 1237 }, P)).toBeNull();
  });
  it("en lote no repite payouts", () => {
    const m = matchAll(
      [
        { key: "a", date: "2026-10-07", amount: 1933 },
        { key: "b", date: "2026-10-08", amount: 1004 },
      ],
      P,
      new Set(),
    );
    expect(m.get("a")?.ids).toHaveLength(2);
    expect(m.get("b")?.ids).toEqual(["pro008-7oct"]);
  });
});
