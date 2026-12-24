import "server-only";
import { requireUser } from "@/lib/auth";
import { Q } from "@/lib/queries";

export const CERT_BUCKET = "certificados";

export interface CertDoc {
  id: string;
  storage_path: string;
  thumb_path: string | null;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  doc_date: string | null;
  doc_amount: string | null;
}

export interface CertUrls {
  url: string | null; // archivo completo (enlace firmado, 1 h)
  thumbUrl: string | null; // miniatura (solo fotos)
}

/** Agrega enlaces firmados (los archivos son privados: el enlace vence en 1 hora). */
export async function withUrls<T extends CertDoc>(docs: T[]): Promise<(T & CertUrls)[]> {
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
    .select(Q.payoutDocumentsByPayout)
    .eq("payout_document_links.payout_id", payoutId)
    .order("created_at")
    .returns<CertDoc[]>();
  return withUrls(data ?? []);
}

/** Cantidad de certificados por payout (para la lista). */
export async function documentCounts(payoutIds: string[]) {
  const out = new Map<string, number>();
  if (payoutIds.length === 0) return out;
  const { supabase } = await requireUser();
  const { data } = await supabase.from("payout_document_links").select("payout_id").in("payout_id", payoutIds).returns<{ payout_id: string }[]>();
  for (const r of data ?? []) out.set(r.payout_id, (out.get(r.payout_id) ?? 0) + 1);
  return out;
}

export interface LinkedPayout {
  paid_on: string | null;
  requested_on: string;
  requested_amount: string;
  firm_id: string;
  deleted_at: string | null;
  firms: { name: string } | null;
  accounts: { label: string } | null;
}

export type GalleryDoc = CertDoc & { payout_document_links: { payout_id: string; payouts: LinkedPayout | null }[] };

/** Todos los certificados con sus payouts (sin los payouts eliminados). */
export async function galleryDocuments() {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.from("payout_documents").select(Q.payoutDocumentsGallery).order("created_at", { ascending: false }).returns<GalleryDoc[]>();
  if (error) throw new Error(error.message);
  const docs = (data ?? []).map((d) => ({
    ...d,
    payout_document_links: d.payout_document_links.filter((l) => l.payouts && !l.payouts.deleted_at),
  }));
  return withUrls(docs);
}

export interface PayoutForMatch {
  id: string;
  firm_id: string;
  status: string;
  paid_on: string | null;
  requested_on: string;
  requested_amount: string;
  firms: { name: string } | null;
  accounts: { label: string } | null;
}

/** Payouts para emparejar certificados, con los que ya tienen uno. */
export async function payoutsForMatching() {
  const { supabase } = await requireUser();
  const [{ data }, { data: links }] = await Promise.all([
    supabase
      .from("payouts")
      .select(Q.payoutsForMatching)
      .is("deleted_at", null)
      .in("status", ["paid", "approved", "requested"])
      .order("requested_on", { ascending: false })
      .returns<PayoutForMatch[]>(),
    supabase.from("payout_document_links").select("payout_id").returns<{ payout_id: string }[]>(),
  ]);
  const withCert = new Set((links ?? []).map((l) => l.payout_id));
  return (data ?? []).map((p) => ({
    id: p.id,
    date: p.paid_on ?? p.requested_on,
    gross: Number(p.requested_amount),
    label: `${p.accounts?.label ?? "Sin cuenta"} · ${p.firms?.name ?? ""}`,
    firmId: p.firm_id,
    hasCert: withCert.has(p.id),
  }));
}
export type MatchablePayout = Awaited<ReturnType<typeof payoutsForMatching>>[number];
