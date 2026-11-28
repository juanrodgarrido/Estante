"use client";

import { useState } from "react";
import { Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  const [pending, setPending] = useState(false);

  async function onClick() {
    setPending(true);
    await authClient.signOut();
    // Recarga completa: borra la caché del router (también la privada), las pantallas que
    // <Activity> conserva y las suscripciones de Pusher. No puede quedar nada de esta cuenta.
    window.location.replace("/login");
  }

  return (
    <Button variant="outline" onClick={onClick} disabled={pending}>
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <LogOut aria-hidden />}
      {pending ? "Cerrando sesión…" : "Cerrar sesión"}
    </Button>
  );
}
