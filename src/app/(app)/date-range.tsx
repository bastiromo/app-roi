"use client";

import Link from "next/link";
import { useState } from "react";

/** Botón "Fechas" del Resumen: abre Desde/Hasta y filtra con ?desde=&hasta= en la URL. */
export function DateRange({ desde, hasta, active, label }: { desde?: string; hasta?: string; active: boolean; label: string }) {
  const [open, setOpen] = useState(false);
  const control = "h-10 w-full rounded-full border border-line bg-surface px-3 text-sm text-ink sm:w-auto";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors ${
          active ? "bg-accent text-accent-ink" : "bg-surface-2 text-ink-2 shadow-[inset_0_0_0_1px_var(--line)] hover:text-ink"
        }`}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3.5" y="5" width="17" height="15" rx="3" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
        {active ? label : "Fechas"}
      </button>
      {open && (
        <form action="/" className="flex w-full flex-wrap items-end gap-2 rounded-3xl border border-line bg-surface p-3 shadow-card sm:w-auto">
          <label className="min-w-0 flex-1 text-sm sm:flex-none">
            <span className="mb-1 block text-ink-2">Desde</span>
            <input type="date" name="desde" defaultValue={desde} className={control} />
          </label>
          <label className="min-w-0 flex-1 text-sm sm:flex-none">
            <span className="mb-1 block text-ink-2">Hasta</span>
            <input type="date" name="hasta" defaultValue={hasta} className={control} />
          </label>
          <button className="h-10 rounded-full bg-accent px-4 text-sm font-semibold text-accent-ink hover:opacity-90">Aplicar</button>
          {active && (
            <Link href="/" onClick={() => setOpen(false)} className="h-10 px-2 text-sm leading-10 text-ink-2 hover:text-ink">
              Quitar
            </Link>
          )}
        </form>
      )}
    </>
  );
}
