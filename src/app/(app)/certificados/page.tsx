import type { Metadata } from "next";
import Link from "next/link";
import { CertThumb, DeleteCertButton } from "@/components/certificates";
import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { galleryDocuments, payoutsForMatching } from "@/lib/certificates";
import { BulkUpload } from "./bulk-upload";

export const metadata: Metadata = { title: "Certificados" };

const monthFmt = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });
const dayFmt = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const usd = new Intl.NumberFormat("es-CL", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat("es-CL", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export default async function CertificadosPage({ searchParams }: { searchParams: Promise<{ empresa?: string; ver?: string }> }) {
  const { empresa, ver } = await searchParams;
  const { supabase, user } = await requireUser();
  const [all, payouts, { data: firms }] = await Promise.all([
    galleryDocuments(),
    payoutsForMatching(),
    supabase.from("firms").select("id,name").order("name").returns<{ id: string; name: string }[]>(),
  ]);

  const docs = all
    .map((doc) => {
      const linked = doc.payout_document_links.map((l) => ({ id: l.payout_id, ...l.payouts! }));
      const payoutDates = linked.map((p) => p.paid_on ?? p.requested_on).sort();
      const date = doc.doc_date ?? payoutDates[0] ?? doc.created_at.slice(0, 10);
      const amount = doc.doc_amount ? Number(doc.doc_amount) : linked.reduce((t, p) => t + Number(p.requested_amount), 0);
      return { doc, linked, date, amount };
    })
    .filter((x) => !empresa || x.linked.some((p) => p.firm_id === empresa))
    .filter((x) => ver !== "sin-payout" || x.linked.length === 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  const unlinked = all.filter((d) => d.payout_document_links.length === 0).length;

  const groups = new Map<string, typeof docs>();
  for (const x of docs) groups.set(x.date.slice(0, 7), [...(groups.get(x.date.slice(0, 7)) ?? []), x]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Certificados"
        description="Los comprobantes de tus payouts, ordenados por fecha. Sube varios a la vez: la app lee el monto y la fecha y los liga a sus payouts."
      />

      <div className="flex flex-wrap items-end gap-2">
        <BulkUpload userId={user.id} payouts={payouts} />
        <form className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="mb-1 block text-ink-2">Empresa</span>
            <select name="empresa" defaultValue={empresa ?? ""} className="h-10 rounded-full border border-line bg-surface px-3">
              <option value="">Todas</option>
              {(firms ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <button className="h-10 rounded-full border border-line bg-surface px-4 text-sm font-medium hover:border-ink-3">Filtrar</button>
          {(empresa || ver) && (
            <Link href="/certificados" className="h-10 px-2 text-sm leading-10 text-ink-2 hover:text-ink">
              Quitar filtro
            </Link>
          )}
        </form>
        {unlinked > 0 && ver !== "sin-payout" && (
          <Link href="/certificados?ver=sin-payout" className="h-10 rounded-full bg-estimate/15 px-4 text-sm font-medium leading-10 text-estimate">
            {unlinked} sin payout
          </Link>
        )}
      </div>

      {docs.length === 0 ? (
        <section className="rounded-3xl border border-dashed border-line bg-surface p-6">
          <h2 className="font-semibold">{empresa || ver ? "Ningún certificado coincide" : "Aún no hay certificados"}</h2>
          <p className="mt-2 text-sm text-ink-2">Toca «Subir varios» y elige todos tus certificados; la app los ordena por fecha.</p>
        </section>
      ) : (
        [...groups.entries()].map(([month, items]) => (
          <section key={month} className="space-y-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-sm font-semibold text-ink-2 first-letter:uppercase">
                {monthFmt.format(new Date(`${month}-01T12:00:00Z`))}{" "}
                <span className="font-normal text-ink-3">
                  · {items.length} {items.length === 1 ? "certificado" : "certificados"}
                </span>
              </h2>
              <span className="num rounded-full bg-credit/12 px-3 py-1 text-sm font-semibold text-credit">
                Total {usdCents.format(items.reduce((t, x) => t + x.amount, 0))}
              </span>
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {items.map(({ doc, linked, date, amount }) => (
                <li key={doc.id} className="space-y-1">
                  <CertThumb
                    doc={doc}
                    caption={
                      <>
                        {amount > 0 && <span className="num block font-semibold">{usd.format(amount)}</span>}
                        {linked.length > 0 ? (
                          <>
                            {[linked[0].firms?.name, linked.map((p) => p.accounts?.label).filter(Boolean).join(" + ")].filter(Boolean).join(" · ")}
                          </>
                        ) : (
                          <span className="text-amber-200">Sin payout</span>
                        )}
                      </>
                    }
                  />
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="num text-ink-2">{dayFmt.format(new Date(`${date}T12:00:00Z`))}</span>
                    <span className="flex gap-2">
                      {linked[0] && (
                        <Link href={`/payouts/${linked[0].id}#certificados`} className="text-ink-3 hover:text-ink">
                          Ver
                        </Link>
                      )}
                      <DeleteCertButton id={doc.id} paths={[doc.storage_path, ...(doc.thumb_path ? [doc.thumb_path] : [])]} />
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
