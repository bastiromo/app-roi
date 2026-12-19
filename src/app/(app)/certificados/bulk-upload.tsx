"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { saveDocument, storeFile } from "@/components/certificates";
import { matchAll, matchCertificate, parseCertAmount, parseCertDate } from "@/domain/cert-match";
import { createClient } from "@/lib/supabase/client";

export interface BulkPayout {
  id: string;
  date: string;
  gross: number;
  label: string;
  hasCert: boolean;
}

type Status = "leyendo" | "listo" | "guardando" | "guardado" | "error";
interface Item {
  key: string;
  file: File;
  preview: string | null;
  status: Status;
  date: string;
  amount: string;
  payoutIds: string[];
  auto: boolean; // emparejado por la app (no tocado a mano)
  error?: string;
}

const usd = new Intl.NumberFormat("es-CL", { style: "currency", currency: "USD", minimumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDate = (iso: string) => dateFmt.format(new Date(`${iso}T12:00:00Z`));

/** Recorta una zona de la imagen (proporciones 0–1), la agranda y la pasa a gris con contraste. */
function crop(img: HTMLImageElement, x0: number, y0: number, x1: number, y1: number, scale: number, smooth: boolean) {
  const sw = Math.round(img.naturalWidth * (x1 - x0));
  const sh = Math.round(img.naturalHeight * (y1 - y0));
  const k = Math.min(scale, 4000 / Math.max(sw, 1));
  const c = document.createElement("canvas");
  c.width = Math.round(sw * k);
  c.height = Math.round(sh * k);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = smooth || k < 1;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, img.naturalWidth * x0, img.naturalHeight * y0, sw, sh, 0, 0, c.width, c.height);
  const px = ctx.getImageData(0, 0, c.width, c.height);
  const d = px.data;
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = g;
    if (g < lo) lo = g;
    if (g > hi) hi = g;
  }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const g = ((d[i] - lo) * 255) / span;
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(px, 0, 0);
  return c;
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("imagen"));
    img.src = src;
  });
}

type Worker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;

/** Lee monto y fecha probando zonas típicas de un certificado (monto al medio, fecha abajo). */
async function readCertificate(worker: Worker, src: string) {
  const img = await loadImage(src);
  // Zonas típicas (proporciones del certificado), con o sin suavizado al agrandar: cada diseño
  // se lee mejor de una forma, así que se prueban en orden hasta tener monto y fecha.
  const zones: [number, number, number, number, number, boolean][] = [
    [0, 0.55, 1, 0.76, 1, true], // monto
    [0.04, 0.875, 0.375, 0.93, 4, false], // fecha pequeña abajo a la izquierda (diseño verde)
    [0, 0.82, 1, 0.97, 1.5, true], // franja inferior (diseño oscuro)
    [0, 0.55, 1, 0.76, 2, true], // monto agrandado
    [0, 0.5, 1, 0.8, 0.6, true], // monto reducido
    [0, 0.82, 1, 0.97, 3, false], // franja inferior agrandada
    [0, 0, 1, 1, 1, true], // todo
  ];
  let date: string | null = null;
  let amount: number | null = null;
  for (const [x0, y0, x1, y1, s, smooth] of zones) {
    const { data } = await worker.recognize(crop(img, x0, y0, x1, y1, s, smooth));
    date ??= parseCertDate(data.text);
    amount ??= parseCertAmount(data.text);
    if (date && amount) break;
  }
  return { date, amount };
}

export function BulkUpload({ userId, payouts }: { userId: string; payouts: BulkPayout[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const byId = new Map(payouts.map((p) => [p.id, p]));
  const withCert = new Set(payouts.filter((p) => p.hasCert).map((p) => p.id));

  const patch = (key: string, p: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    const fresh: Item[] = Array.from(files).map((file) => ({
      key: crypto.randomUUID(),
      file,
      preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
      status: "leyendo",
      date: "",
      amount: "",
      payoutIds: [],
      auto: true,
    }));
    if (input.current) input.current.value = "";
    setItems((list) => [...list, ...fresh]);

    const read: { key: string; date: string | null; amount: number | null }[] = [];
    const images = fresh.filter((i) => i.preview);
    if (images.length) {
      setProgress("Preparando el lector…");
      const { createWorker } = await import("tesseract.js");
      // Archivos servidos por la propia app (public/ocr), solo motor LSTM
      const worker = await createWorker("eng", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr/lang" });
      // Cada recorte es un bloque de texto (no una página con columnas): lee mejor números y fechas
      await worker.setParameters({ tessedit_pageseg_mode: "6" as never });
      let n = 0;
      for (const it of images) {
        n++;
        setProgress(`Leyendo ${n} de ${images.length}…`);
        try {
          read.push({ key: it.key, ...(await readCertificate(worker, it.preview!)) });
        } catch {
          read.push({ key: it.key, date: null, amount: null });
        }
      }
      await worker.terminate();
    }
    for (const it of fresh.filter((i) => !i.preview)) read.push({ key: it.key, date: null, amount: null });

    // Emparejar todos juntos sin repetir payouts (ni los que ya están en la lista)
    setItems((list) => {
      const usedByOthers = new Set([...withCert, ...list.filter((i) => !fresh.some((f) => f.key === i.key)).flatMap((i) => i.payoutIds)]);
      const matches = matchAll(read, payouts, usedByOthers);
      return list.map((i) => {
        const r = read.find((x) => x.key === i.key);
        if (!r) return i;
        const m = matches.get(i.key);
        return { ...i, status: "listo", date: r.date ?? "", amount: r.amount ? String(r.amount) : "", payoutIds: m?.ids ?? [] };
      });
    });
    setProgress(null);
  }

  function rematch(key: string, date: string, amount: string) {
    setItems((list) => {
      const others = new Set([...withCert, ...list.filter((i) => i.key !== key).flatMap((i) => i.payoutIds)]);
      const m = matchCertificate({ date: date || null, amount: amount ? Number(amount) : null }, payouts.filter((p) => !others.has(p.id) || withCert.has(p.id)), withCert);
      return list.map((i) => (i.key === key ? { ...i, date, amount, payoutIds: m?.ids ?? [], auto: true } : i));
    });
  }

  async function saveAll() {
    setSaving(true);
    const supabase = createClient();
    const todo = items.filter((i) => i.status === "listo" || i.status === "error");
    let n = 0;
    for (const it of todo) {
      n++;
      setProgress(`Guardando ${n} de ${todo.length}…`);
      patch(it.key, { status: "guardando", error: undefined });
      try {
        const stored = await storeFile(supabase, it.file, userId, "lote");
        await saveDocument(supabase, { ...stored, payoutIds: it.payoutIds, date: it.date || null, amount: it.amount ? Number(it.amount) : null });
        patch(it.key, { status: "guardado" });
      } catch (e) {
        patch(it.key, { status: "error", error: e instanceof Error ? e.message : "No se pudo guardar" });
      }
    }
    setProgress(null);
    setSaving(false);
    setItems((list) => {
      list.filter((i) => i.status === "guardado").forEach((i) => i.preview && URL.revokeObjectURL(i.preview));
      return list.filter((i) => i.status !== "guardado");
    });
    router.refresh();
  }

  const reading = items.some((i) => i.status === "leyendo");
  const pending = items.filter((i) => i.status === "listo" || i.status === "error");
  const matched = pending.filter((i) => i.payoutIds.length > 0).length;

  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={reading || saving}
        className="inline-flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
        </svg>
        Subir varios
      </button>
      <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => pick(e.target.files)} />

      {items.length > 0 && (
        <section className="w-full basis-full space-y-4 rounded-3xl border border-line bg-surface p-4 shadow-card md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Revisa antes de guardar</h2>
              <p className="text-sm text-ink-2">
                {progress ??
                  `${matched} de ${pending.length} emparejados con tus payouts. Corrige la fecha o el monto si se leyó mal, o elige el payout a mano.`}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  items.forEach((i) => i.preview && URL.revokeObjectURL(i.preview));
                  setItems([]);
                }}
                className="h-10 rounded-full border border-line px-4 text-sm font-medium text-ink-2 hover:text-ink disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={reading || saving || pending.length === 0}
                onClick={saveAll}
                className="h-10 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              >
                Guardar todo ({pending.length})
              </button>
            </div>
          </div>

          <ul className="divide-y divide-line">
            {items.map((it) => {
              const linked = it.payoutIds.map((id) => byId.get(id)).filter((p): p is BulkPayout => !!p);
              const sum = linked.reduce((t, p) => t + p.gross, 0);
              const near = [...payouts]
                .filter((p) => !it.payoutIds.includes(p.id))
                .sort((a, b) => (it.date ? Math.abs(Date.parse(a.date) - Date.parse(it.date)) - Math.abs(Date.parse(b.date) - Date.parse(it.date)) : b.date.localeCompare(a.date)))
                .slice(0, 40);
              return (
                <li key={it.key} className="grid grid-cols-[4.5rem_1fr] gap-3 py-3 sm:grid-cols-[6rem_1fr]">
                  <div className="aspect-[4/3] overflow-hidden rounded-xl border border-line bg-surface-2">
                    {it.preview ? (
                      // eslint-disable-next-line @next/next/no-img-element -- vista previa local
                      <img src={it.preview} alt="" className="size-full object-cover" />
                    ) : (
                      <span className="grid size-full place-items-center text-xs font-semibold text-ink-3">PDF</span>
                    )}
                  </div>
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-end gap-2">
                      <label className="text-xs">
                        <span className="mb-0.5 block text-ink-3">Fecha</span>
                        <input
                          type="date"
                          value={it.date}
                          disabled={it.status !== "listo" && it.status !== "error"}
                          onChange={(e) => rematch(it.key, e.target.value, it.amount)}
                          className="h-9 rounded-full border border-line bg-surface px-3 text-sm"
                        />
                      </label>
                      <label className="text-xs">
                        <span className="mb-0.5 block text-ink-3">Monto (USD)</span>
                        <input
                          inputMode="decimal"
                          value={it.amount}
                          disabled={it.status !== "listo" && it.status !== "error"}
                          onChange={(e) => patch(it.key, { amount: e.target.value.replace(",", ".") })}
                          onBlur={(e) => rematch(it.key, it.date, e.target.value)}
                          className="num h-9 w-28 rounded-full border border-line bg-surface px-3 text-sm"
                        />
                      </label>
                      <span className="pb-2 text-xs text-ink-3">
                        {it.status === "leyendo" && "Leyendo…"}
                        {it.status === "guardando" && "Guardando…"}
                        {it.status === "error" && <span className="text-debit">{it.error}</span>}
                      </span>
                      <button
                        type="button"
                        aria-label="Quitar de la lista"
                        onClick={() => {
                          if (it.preview) URL.revokeObjectURL(it.preview);
                          setItems((l) => l.filter((x) => x.key !== it.key));
                        }}
                        className="ml-auto pb-2 text-xs text-ink-3 hover:text-debit"
                      >
                        Quitar
                      </button>
                    </div>
                    {it.status !== "leyendo" && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {linked.length === 0 ? (
                          <span className="rounded-full bg-estimate/15 px-2.5 py-1 font-medium text-estimate">Sin payout</span>
                        ) : (
                          linked.map((p) => (
                            <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-credit/12 px-2.5 py-1 font-medium text-credit">
                              {p.label} · {fmtDate(p.date)} · {usd.format(p.gross)}
                              <button
                                type="button"
                                aria-label={`Quitar ${p.label}`}
                                onClick={() => patch(it.key, { payoutIds: it.payoutIds.filter((x) => x !== p.id), auto: false })}
                                className="ml-0.5 opacity-70 hover:opacity-100"
                              >
                                ×
                              </button>
                            </span>
                          ))
                        )}
                        {linked.length > 1 && <span className="num text-ink-3">suma {usd.format(sum)}</span>}
                        <select
                          value=""
                          onChange={(e) => e.target.value && patch(it.key, { payoutIds: [...it.payoutIds, e.target.value], auto: false })}
                          className="h-8 max-w-56 rounded-full border border-line bg-surface px-2 text-xs text-ink-2"
                          aria-label="Agregar payout"
                        >
                          <option value="">+ Agregar payout…</option>
                          {near.map((p) => (
                            <option key={p.id} value={p.id}>
                              {fmtDate(p.date)} · {p.label} · {usd.format(p.gross)}
                              {p.hasCert ? " (ya tiene)" : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
