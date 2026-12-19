import type { Metadata } from "next";
import Link from "next/link";
import { CertThumb } from "@/components/certificates";
import { PageHeader } from "@/components/ui";
import { d } from "@/domain/money";
import { galleryDocuments } from "@/lib/certificates";
import { formatDate, formatMoney } from "@/lib/format";
import { requireUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Certificados" };

const monthFmt = new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric", timeZone: "UTC" });

export default async function CertificadosPage({ searchParams }: { searchParams: Promise<{ empresa?: string }> }) {
  const { empresa } = await searchParams;
  const { supabase } = await requireUser();
  const [docs, { data: firms }] = await Promise.all([
    galleryDocuments(empresa || undefined),
    supabase.from("firms").select("id,name").order("name").returns<{ id: string; name: string }[]>(),
  ]);

  // Agrupar por mes del pago
  const groups = new Map<string, typeof docs>();
  for (const doc of docs) {
    const day = doc.payouts.paid_on ?? doc.payouts.requested_on;
    const key = day.slice(0, 7);
    groups.set(key, [...(groups.get(key) ?? []), doc]);
  }
  const usedFirms = firms ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Certificados"
        description="Los comprobantes de tus payouts. Para adjuntar uno, abre el payout en Payouts y toca Adjuntar."
      />

      <form className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="mb-1 block text-ink-2">Empresa</span>
          <select name="empresa" defaultValue={empresa ?? ""} className="h-10 rounded-full border border-line bg-surface px-3">
            <option value="">Todas</option>
            {usedFirms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
        <button className="h-10 rounded-full border border-line bg-surface px-4 text-sm font-medium hover:border-ink-3">Filtrar</button>
        {empresa && (
          <Link href="/certificados" className="h-10 px-2 text-sm leading-10 text-ink-2 hover:text-ink">
            Quitar filtro
          </Link>
        )}
      </form>

      {docs.length === 0 ? (
        <section className="rounded-3xl border border-dashed border-line bg-surface p-6">
          <h2 className="font-semibold">{empresa ? "Esta empresa no tiene certificados" : "Aún no hay certificados"}</h2>
          <p className="mt-2 text-sm text-ink-2">
            Ve a <Link href="/payouts" className="underline">Payouts</Link>, abre un payout y adjunta la foto, captura o PDF del pago.
          </p>
        </section>
      ) : (
        [...groups.entries()].map(([month, items]) => (
          <section key={month} className="space-y-3">
            <h2 className="text-sm font-semibold capitalize text-ink-2">
              {monthFmt.format(new Date(`${month}-01T12:00:00Z`))} <span className="font-normal text-ink-3">· {items.length}</span>
            </h2>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {items.map((doc) => (
                <li key={doc.id} className="space-y-1">
                  <CertThumb
                    doc={doc}
                    caption={
                      <>
                        <span className="num block font-semibold">{formatMoney(d(doc.payouts.requested_amount), "usd")}</span>
                        {doc.payouts.firms?.name} · {doc.payouts.accounts?.label}
                      </>
                    }
                  />
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="num text-ink-2">{formatDate(doc.payouts.paid_on ?? doc.payouts.requested_on)}</span>
                    <Link href={`/payouts/${doc.payout_id}#certificados`} className="text-ink-3 hover:text-ink">
                      Ver payout
                    </Link>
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
