import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export interface CurrentUser {
  id: string;
  email: string;
}

/**
 * Capa de acceso a datos: toda página y acción con datos llama a esto.
 * No confía solo en el proxy: vuelve a verificar la sesión (correo y contraseña; sin código 2FA, a pedido).
 */
export async function requireUser(): Promise<{ user: CurrentUser; supabase: Awaited<ReturnType<typeof createClient>> }> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) redirect("/login");
  const email = String(claims.email ?? "");
  return { user: { id: claims.sub, email }, supabase };
}
