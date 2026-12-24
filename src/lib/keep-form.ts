import { type FormEvent, startTransition } from "react";

/**
 * Para <form onSubmit>. React vacía el formulario después de <form action={…}>, también cuando la
 * acción devuelve errores: los <select> vuelven a su primera opción aunque el estado diga otra cosa,
 * y al reenviar se manda el valor equivocado. Enviando así, lo elegido se mantiene.
 */
export function submitKeeping(action: (fd: FormData) => void) {
  return (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const fd = new FormData(ev.currentTarget);
    startTransition(() => action(fd));
  };
}
