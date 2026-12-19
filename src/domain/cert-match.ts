/**
 * Lectura y emparejamiento de certificados de pago.
 * - parseCertText: saca monto y fecha del texto leído (OCR) de un certificado.
 * - matchCertificate: busca el payout, o la suma de payouts del mismo día, que corresponde.
 *   Los certificados (p. ej. Lucid) muestran el RETIRO BRUTO redondeado, y si se pidieron
 *   varios retiros el mismo día vienen sumados en un solo certificado. La fecha del
 *   certificado suele ser el día del pago o uno o dos días después.
 */
import { addDays } from "./periods";

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, ene: 1, enero: 1, feb: 2, february: 2, febrero: 2, mar: 3, march: 3, marzo: 3,
  apr: 4, april: 4, abr: 4, abril: 4, may: 5, mayo: 5, jun: 6, june: 6, junio: 6, jul: 7, july: 7, julio: 7,
  aug: 8, august: 8, ago: 8, agosto: 8, sep: 9, sept: 9, september: 9, septiembre: 9, oct: 10, october: 10, octubre: 10,
  nov: 11, november: 11, noviembre: 11, dec: 12, december: 12, dic: 12, diciembre: 12,
};

const iso = (y: number, m: number, d: number) =>
  y >= 2000 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31
    ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    : null;

/** Corrige confusiones típicas del OCR en cifras (O→0, l/I→1, S→5, B→8). */
function digits(s: string) {
  return s.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1").replace(/S/g, "5").replace(/B/g, "8");
}

export function parseCertDate(text: string): string | null {
  // "October 07, 2026" / "Oct 7 2026" / "7 de octubre de 2026"
  const en = /\b([A-Za-z]{3,10})\.?\s+([0-9OoIl]{1,2})\s*,?\s*(20[0-9OoIl]{2})\b/g;
  for (const m of text.matchAll(en)) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month) {
      const r = iso(Number(digits(m[3])), month, Number(digits(m[2])));
      if (r) return r;
    }
  }
  const es = /\b(\d{1,2})\s+de\s+([a-záéíóú]+)\s+(?:de\s+)?(20\d{2})\b/gi;
  for (const m of text.matchAll(es)) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) {
      const r = iso(Number(m[3]), month, Number(m[1]));
      if (r) return r;
    }
  }
  const ymd = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text);
  if (ymd) return iso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  return null;
}

/** Monto en dólares: el número que sigue a "$" (formato 1,933 o 1,933.50; tolera "1, 933"). */
export function parseCertAmount(text: string): number | null {
  const amounts: number[] = [];
  for (const m of text.matchAll(/\$/g)) {
    const after = digits(text.slice(m.index + 1, m.index + 16));
    const g = /^\s*(?:(\d{1,3}(?:\s?,\s?\d{3})+)(?:\.(\d{1,2}))?|(\d+)(?:\.(\d{1,2}))?)/.exec(after);
    if (!g) continue;
    const whole = (g[1] ?? g[3]).replace(/[\s,]/g, "");
    const n = Number(`${whole}.${g[2] ?? g[4] ?? "0"}`);
    if (Number.isFinite(n) && n >= 10 && n < 1_000_000) amounts.push(n);
  }
  return amounts.length ? Math.max(...amounts) : null;
}

export function parseCertText(text: string) {
  return { date: parseCertDate(text), amount: parseCertAmount(text) };
}

export interface MatchPayout {
  id: string;
  date: string; // fecha de pago (o de solicitud)
  gross: number; // retiro bruto en USD
}

export interface Match {
  ids: string[];
  total: number;
  diff: number; // |monto del certificado − suma|
  confidence: "alta" | "media";
}

/**
 * Busca el payout o grupo de payouts (mismo día, hasta 4) cuyo retiro sume el monto del certificado.
 * Con fecha: solo payouts de 3 días antes a 1 día después. Sin fecha: entre todos, solo si hay una única opción.
 * `taken` = payouts que ya tienen certificado (se usan solo si no hay otra opción).
 */
export function matchCertificate(cert: { date: string | null; amount: number | null }, payouts: MatchPayout[], taken: Set<string> = new Set()): Match | null {
  if (cert.amount === null) {
    if (!cert.date) return null;
    // Solo fecha: el grupo de payouts del día anterior o del mismo día, si es uno solo
    for (const off of [-1, 0, -2]) {
      const day = addDays(cert.date, off);
      const group = payouts.filter((p) => p.date === day && !taken.has(p.id));
      if (group.length) {
        const total = group.reduce((t, p) => t + p.gross, 0);
        return { ids: group.map((p) => p.id), total, diff: 0, confidence: "media" };
      }
    }
    return null;
  }
  const amount = cert.amount;
  const tol = Math.max(2.5, amount * 0.0015);
  const pool = cert.date ? payouts.filter((p) => p.date >= addDays(cert.date!, -3) && p.date <= addDays(cert.date!, 1)) : payouts;

  const byDay = new Map<string, MatchPayout[]>();
  for (const p of pool) byDay.set(p.date, [...(byDay.get(p.date) ?? []), p]);

  type Cand = Match & { score: number };
  const cands: Cand[] = [];
  for (const [day, list] of byDay) {
    const items = list.slice(0, 12);
    const n = items.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const pick = items.filter((_, i) => mask & (1 << i));
      if (pick.length > 4) continue;
      const total = pick.reduce((t, p) => t + p.gross, 0);
      const diff = Math.abs(total - amount);
      if (diff > tol) continue;
      const dayGap = cert.date ? Math.abs(daysDiff(day, cert.date) + 1) : 0; // lo típico: 1 día después
      const usedPenalty = pick.some((p) => taken.has(p.id)) ? 100 : 0;
      cands.push({ ids: pick.map((p) => p.id), total, diff, confidence: "alta", score: diff + dayGap * 2 + usedPenalty });
    }
  }
  if (cands.length === 0) return null;
  cands.sort((a, b) => a.score - b.score);
  const { ids, total, diff } = cands[0];
  // Sin fecha y con otra opción parecida (p. ej. dos retiros de $1.500): no adivinar
  const close = cands.length > 1 && cands[1].score - cands[0].score < 1;
  if (!cert.date && close) return null;
  return { ids, total, diff, confidence: cert.date ? "alta" : "media" };
}

function daysDiff(a: string, b: string) {
  return Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);
}

/** Empareja una lista de certificados sin repetir payouts (primero los de mejor calce). */
export function matchAll(certs: { key: string; date: string | null; amount: number | null }[], payouts: MatchPayout[], alreadyWithCert: Set<string>) {
  const out = new Map<string, Match | null>();
  const taken = new Set(alreadyWithCert);
  const scored = certs.map((c) => ({ c, m: matchCertificate(c, payouts, taken) }));
  scored.sort((a, b) => (a.m?.diff ?? 1e9) - (b.m?.diff ?? 1e9));
  for (const { c } of scored) {
    const m = matchCertificate(c, payouts.filter((p) => ![...out.values()].some((x) => x?.ids.includes(p.id))), taken);
    out.set(c.key, m);
  }
  return out;
}
