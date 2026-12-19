import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { isConfigured, SUPABASE_KEY, SUPABASE_URL } from "@/lib/env";

/**
 * Se ejecuta antes de cada página:
 *  1. Refresca la sesión de Supabase (cookies).
 *  2. Sin sesión → /login.
 *  3. (El acceso por invitación lo controla la base de datos.)
 *  4. Con sesión, las pantallas de acceso (y las antiguas de 2FA) llevan al Resumen.
 *  El código de verificación (2FA) se quitó a pedido: basta correo y contraseña.
 */
const PUBLIC_PATHS = ["/login", "/registro", "/configuracion-pendiente"];

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;

  if (!isConfigured) {
    return path === "/configuracion-pendiente"
      ? NextResponse.next()
      : NextResponse.redirect(new URL("/configuracion-pendiente", request.url));
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(toSet, headers) {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const redirect = (to: string) => {
    const r = NextResponse.redirect(new URL(to, request.url));
    for (const c of response.cookies.getAll()) r.cookies.set(c);
    return r;
  };

  if (!claims) {
    return PUBLIC_PATHS.some((p) => path === p) ? response : redirect("/login");
  }


  // Las acciones de servidor (POST con cabecera next-action) nunca se redirigen: cada acción
  // verifica la sesión por sí misma, y una redirección aquí deja la acción sin respuesta.
  if (request.headers.has("next-action")) return response;

  if (["/login", "/registro", "/login/2fa", "/seguridad/2fa"].includes(path)) return redirect("/");

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|ocr/|manifest.webmanifest|sw.js|.*\\.(?:svg|png|jpg|webp)$).*)"],
};
