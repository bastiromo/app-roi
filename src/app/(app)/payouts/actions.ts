"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { payoutRpcArgs, payoutSchema } from "@/domain/schemas";
import { requireUser } from "@/lib/auth";
import { dbMessage, fieldErrors, type FormState, formValues } from "@/lib/form";

export async function savePayout(id: string | null, _prev: FormState, form: FormData): Promise<FormState> {
  const { supabase } = await requireUser();
  const values = formValues(form);
  const parsed = payoutSchema.safeParse(values);
  if (!parsed.success) return { errors: fieldErrors(parsed.error), values };
  const p = parsed.data;

  // Una evaluación no tiene payouts: solo cuentas financiadas o live
  const { data: acc } = p.account_id
    ? await supabase.from("accounts").select("phase").eq("id", p.account_id).maybeSingle<{ phase: string }>()
    : { data: null };
  if (acc?.phase === "evaluacion") {
    return { errors: { account_id: "Es una cuenta de evaluación: los payouts se registran en cuentas financiadas." }, values };
  }

  const { data: newId, error } = await supabase.rpc("save_payout", payoutRpcArgs(id, p));
  if (error) {
    if (error.code === "23505") return { errors: { tx_hash: "Ese hash de transacción ya está registrado." }, values };
    if (error.code === "23503") return { errors: { account_id: "La cuenta no es de la empresa elegida." }, values };
    if (error.code === "23502" && !p.account_id) {
      return { message: "Para guardar sin cuenta falta aplicar la última migración a Supabase.", values };
    }
    if (error.code === "23514") return { message: error.message, values };
    return { message: dbMessage(error), values };
  }

  revalidatePath("/payouts");
  revalidatePath("/");
  redirect(`/payouts?guardado=1#${newId}`);
}

export interface PayoutDeleteResult {
  ok: boolean;
  message: string;
  ids?: string[];
}

export async function deletePayouts(ids: string[]): Promise<PayoutDeleteResult> {
  const { supabase } = await requireUser();
  const clean = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (clean.length === 0) return { ok: false, message: "No seleccionaste ningún payout." };
  const { data, error } = await supabase.rpc("delete_payouts", { p_ids: clean });
  if (error) return { ok: false, message: dbMessage(error) };
  revalidatePath("/payouts");
  revalidatePath("/");
  const n = Number(data ?? 0);
  return { ok: true, ids: clean, message: n === 1 ? "Payout eliminado." : `${n} payouts eliminados.` };
}

export async function restorePayouts(ids: string[]): Promise<PayoutDeleteResult> {
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("restore_payouts", { p_ids: ids });
  if (error) return { ok: false, message: dbMessage(error) };
  revalidatePath("/payouts");
  revalidatePath("/");
  return { ok: true, message: "Eliminación deshecha." };
}
