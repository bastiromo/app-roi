import "server-only";
import { requireUser } from "@/lib/auth";
import { Q } from "@/lib/queries";

export const CERT_BUCKET = "certificados";

export interface CertDoc {
  id: string;
  payout_id: string;
  storage_path: string;
  thumb_path: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface CertView extends CertDoc {
  url: string | null; // archivo completo (enlace firmado, 1 h)
  thumbUrl: string | null; // miniatura (solo fotos)
}

/** Agrega enlaces firmados (los archivos son privados: el enlace vence en 1 hora). */
export async function withUrls<T extends CertDoc>(docs: T[]): Promise<(T & CertView)[]> {
  if (docs.length === 0) return [];
  const { supabase } = await requireUser();
  const paths = docs.flatMap((d) => (d.thumb_path ? [d.storage_path, d.thumb_path] : [d.storage_path]));
  const { data } = await supabase.storage.from(CERT_BUCKET).createSignedUrls(paths, 3600);
  const url = new Map((data ?? []).map((s) => [s.path, s.signedUrl]));
  return docs.map((d) => ({ ...d, url: url.get(d.storage_path) ?? null, thumbUrl: d.thumb_path ? (url.get(d.thumb_path) ?? null) : null }));
}

export async function payoutDocuments(payoutId: string) {
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("payout_documents")
    .select(Q.payoutDocuments)
    .eq("payout_id", payoutId)
    .order("created_at")
    .returns<CertDoc[]>();
  return withUrls(data ?? []);
}

/** Cantidad de certificados por payout (para el clip en la lista). */
export async function documentCounts(payoutIds: string[]) {
  const out = new Map<string, number>();
  if (payoutIds.length === 0) return out;
  const { supabase } = await requireUser();
  const { data } = await supabase.from("payout_documents").select("payout_id").in("payout_id", payoutIds).returns<{ payout_id: string }[]>();
  for (const r of data ?? []) out.set(r.payout_id, (out.get(r.payout_id) ?? 0) + 1);
  return out;
}

export type GalleryDoc = CertDoc & {
  payouts: {
    paid_on: string | null;
    requested_on: string;
    requested_amount: string;
    firm_id: string;
    deleted_at: string | null;
    firms: { name: string } | null;
    accounts: { label: string } | null;
  };
};

export async function galleryDocuments(firmId?: string) {
  const { supabase } = await requireUser();
  let q = supabase.from("payout_documents").select(Q.payoutDocumentsGallery).is("payouts.deleted_at", null);
  if (firmId) q = q.eq("payouts.firm_id", firmId);
  const { data, error } = await q.order("created_at", { ascending: false }).returns<GalleryDoc[]>();
  if (error) throw new Error(error.message);
  const docs = (data ?? []).sort((a, b) => (b.payouts.paid_on ?? b.payouts.requested_on).localeCompare(a.payouts.paid_on ?? a.payouts.requested_on));
  return withUrls(docs);
}
