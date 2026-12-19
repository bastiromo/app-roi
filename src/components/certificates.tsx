"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const BUCKET = "certificados";
const MAX_BYTES = 10 * 1024 * 1024;

export interface CertItem {
  id: string;
  storage_path: string;
  thumb_path: string | null;
  file_name: string;
  mime_type: string;
  url: string | null;
  thumbUrl: string | null;
}

/** Achica una foto a JPEG (lado mayor ≤ max px). */
async function toJpeg(file: File, max: number, quality: number): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // fondo blanco para PNG con transparencia
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("No se pudo procesar la imagen"))), "image/jpeg", quality));
}

type Supa = ReturnType<typeof createClient>;

/** Achica la foto (o deja el PDF) y la sube con su miniatura. Devuelve las rutas. */
export async function storeFile(supabase: Supa, file: File, userId: string, folder: string) {
  const isPdf = file.type === "application/pdf";
  if (!isPdf && !file.type.startsWith("image/")) throw new Error(`"${file.name}" no es una foto ni un PDF.`);
  const base = `${userId}/${folder}/${crypto.randomUUID()}`;
  let body: Blob = file;
  let thumb: Blob | null = null;
  if (!isPdf) {
    try {
      body = await toJpeg(file, 2000, 0.88);
      thumb = await toJpeg(file, 480, 0.75);
    } catch {
      throw new Error(`No se pudo leer la imagen "${file.name}". Prueba con una captura o un PDF.`);
    }
  }
  if (body.size > MAX_BYTES) throw new Error(`"${file.name}" pesa más de 10 MB.`);
  const path = `${base}.${isPdf ? "pdf" : "jpg"}`;
  const mime = isPdf ? "application/pdf" : "image/jpeg";
  const up = await supabase.storage.from(BUCKET).upload(path, body, { contentType: mime });
  if (up.error) throw new Error(up.error.message);
  const thumbPath = thumb ? `${base}_mini.jpg` : null;
  if (thumb && thumbPath) {
    const t = await supabase.storage.from(BUCKET).upload(thumbPath, thumb, { contentType: "image/jpeg" });
    if (t.error) throw new Error(t.error.message);
  }
  const name = isPdf ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg";
  return { path, thumbPath, name, mime, size: body.size };
}

/** Registra el certificado y lo liga a sus payouts (si falla, borra los archivos). */
export async function saveDocument(
  supabase: Supa,
  f: { path: string; thumbPath: string | null; name: string; mime: string; size: number; payoutIds: string[]; date?: string | null; amount?: number | null },
) {
  const files = [f.path, ...(f.thumbPath ? [f.thumbPath] : [])];
  const ins = await supabase
    .from("payout_documents")
    .insert({ storage_path: f.path, thumb_path: f.thumbPath, file_name: f.name.slice(0, 200), mime_type: f.mime, size_bytes: f.size, doc_date: f.date ?? null, doc_amount: f.amount ?? null })
    .select("id")
    .single();
  if (ins.error) {
    await supabase.storage.from(BUCKET).remove(files);
    throw new Error(ins.error.message);
  }
  if (f.payoutIds.length) {
    const links = await supabase.from("payout_document_links").insert(f.payoutIds.map((payout_id) => ({ document_id: ins.data.id, payout_id })));
    if (links.error) {
      await supabase.from("payout_documents").delete().eq("id", ins.data.id);
      await supabase.storage.from(BUCKET).remove(files);
      throw new Error(links.error.message);
    }
  }
}

/** Sube fotos o PDF de un payout: archivo, miniatura (fotos) y registro. Lanza un Error con un mensaje para el usuario. */
export async function uploadCertificates(files: File[], payoutId: string, userId: string, onProgress?: (msg: string) => void) {
  const supabase = createClient();
  let n = 0;
  for (const file of files) {
    n++;
    onProgress?.(files.length > 1 ? `Subiendo ${n} de ${files.length}…` : "Subiendo…");
    const stored = await storeFile(supabase, file, userId, payoutId);
    await saveDocument(supabase, { ...stored, payoutIds: [payoutId] });
  }
}

/** Botón 📎 de la lista de Payouts: adjunta sin entrar al payout; muestra cuántos hay. */
export function AttachButton({ payoutId, userId, count, disabled }: { payoutId: string; userId: string; count: number; disabled?: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      await uploadCertificates(Array.from(files), payoutId, userId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir el archivo.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
      router.refresh();
    }
  }

  return (
    <span className="inline-flex items-center gap-1" onClick={(ev) => ev.stopPropagation()}>
      {count > 0 && (
        <Link
          href={`/payouts/${payoutId}#certificados`}
          title={`Ver ${count} ${count === 1 ? "certificado" : "certificados"}`}
          className="num inline-grid h-8 min-w-8 place-items-center rounded-full bg-credit/12 px-2 text-xs font-semibold text-credit hover:bg-credit/20"
        >
          {count}
        </Link>
      )}
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => input.current?.click()}
        aria-label="Adjuntar certificado"
        title={error ?? (busy ? "Subiendo…" : "Adjuntar certificado")}
        className={`inline-grid size-8 place-items-center rounded-full transition-colors disabled:opacity-50 ${
          error ? "text-debit hover:bg-debit/10" : "text-ink-3 hover:bg-surface-2 hover:text-ink"
        }`}
      >
        {busy ? (
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" className="animate-spin" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M12 3a9 9 0 1 0 9 9" />
          </svg>
        ) : (
          <PaperclipIcon size={15} />
        )}
      </button>
      <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => upload(e.target.files)} />
      {error && (
        <span role="alert" className="sr-only">
          {error}
        </span>
      )}
    </span>
  );
}

/** Adjuntar y ver los certificados de un payout. */
export function PayoutCertificates({ payoutId, userId, docs }: { payoutId: string; userId: string; docs: CertItem[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    try {
      await uploadCertificates(Array.from(files), payoutId, userId, setBusy);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir el archivo.");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
      router.refresh();
    }
  }

  async function remove(doc: CertItem) {
    setBusy("Borrando…");
    setError(null);
    const supabase = createClient();
    const del = await supabase.from("payout_documents").delete().eq("id", doc.id);
    if (del.error) setError(del.error.message);
    else await supabase.storage.from(BUCKET).remove([doc.storage_path, ...(doc.thumb_path ? [doc.thumb_path] : [])]);
    setConfirming(null);
    setBusy(null);
    router.refresh();
  }

  return (
    <section id="certificados" className="scroll-mt-24 space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Certificados</h2>
          <p className="text-sm text-ink-2">Foto, captura o PDF del pago. Solo tú puedes verlos.</p>
        </div>
        <button
          type="button"
          disabled={!!busy}
          onClick={() => input.current?.click()}
          className="inline-flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
        >
          <PaperclipIcon />
          {busy ?? "Adjuntar"}
        </button>
        <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => upload(e.target.files)} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-debit">
          {error}
        </p>
      )}
      {docs.length === 0 ? (
        <p className="text-sm text-ink-3">Aún no hay certificados para este payout.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {docs.map((d) => (
            <li key={d.id} className="space-y-1.5">
              <CertThumb doc={d} />
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-ink-2" title={d.file_name}>
                  {d.file_name}
                </span>
                {confirming === d.id ? (
                  <span className="flex shrink-0 gap-2">
                    <button type="button" onClick={() => remove(d)} className="font-semibold text-debit">
                      Borrar
                    </button>
                    <button type="button" onClick={() => setConfirming(null)} className="text-ink-2">
                      No
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirming(d.id)} className="shrink-0 text-ink-3 hover:text-debit" aria-label={`Borrar ${d.file_name}`}>
                    Quitar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Miniatura que abre el archivo completo en otra pestaña. */
export function CertThumb({ doc, caption }: { doc: CertItem; caption?: React.ReactNode }) {
  const isPdf = doc.mime_type === "application/pdf";
  return (
    <a
      href={doc.url ?? "#"}
      target="_blank"
      rel="noopener noreferrer"
      className="group relative block aspect-[4/5] overflow-hidden rounded-2xl border border-line bg-surface-2 transition-colors hover:border-ink-3"
    >
      {isPdf || !doc.thumbUrl ? (
        <span className="grid size-full place-items-center text-ink-3">
          <svg viewBox="0 0 24 24" width="36" height="36" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
            <path d="M14 3v5h5" />
          </svg>
          <span className="absolute bottom-3 text-xs font-semibold">PDF</span>
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- enlace firmado de Supabase, no pasa por next/image
        <img src={doc.thumbUrl} alt={doc.file_name} loading="lazy" className="size-full object-cover transition-transform group-hover:scale-[1.02]" />
      )}
      {caption && <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent p-3 pt-8 text-xs text-white">{caption}</span>}
    </a>
  );
}

export function PaperclipIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.5 11.5 12 20a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 18a2 2 0 0 1-3-3l7.5-7.5" />
    </svg>
  );
}

/** Borrar un certificado desde la galería (dos toques). */
export function DeleteCertButton({ id, paths }: { id: string; paths: string[] }) {
  const router = useRouter();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ask)
    return (
      <button type="button" onClick={() => setAsk(true)} className="text-ink-3 hover:text-debit">
        Quitar
      </button>
    );
  return (
    <span className="flex gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const supabase = createClient();
          const del = await supabase.from("payout_documents").delete().eq("id", id);
          if (!del.error) await supabase.storage.from(BUCKET).remove(paths);
          setBusy(false);
          setAsk(false);
          router.refresh();
        }}
        className="font-semibold text-debit"
      >
        Borrar
      </button>
      <button type="button" onClick={() => setAsk(false)} className="text-ink-2">
        No
      </button>
    </span>
  );
}
