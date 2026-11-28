"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useMediaQuery } from "@/lib/use-media-query";
import { useChannelEvent, userChannel } from "@/lib/pusher-client";

/** Huella actual de mi lista de conversaciones, o `null` si no se ha podido saber. */
async function fetchVersion(): Promise<string | null> {
  try {
    const response = await fetch("/api/chat/list-version", { cache: "no-store" });
    if (!response.ok) return null;
    return ((await response.json()) as { version: string }).version;
  } catch {
    return null;
  }
}

/**
 * Vuelve a pedir la pantalla al servidor cuando cambian mis conversaciones (mensaje nuevo, leído…).
 * Con `media`, solo actúa mientras se cumple (la lista oculta en móvil junto a la sala no debe escuchar).
 *
 * `router.refresh()` vacía la caché del router de todas las rutas (las demás pestañas se vuelven a
 * precargar), así que al mostrarse solo se refresca si la lista ha cambiado de verdad (`version`).
 */
export function LiveRefresh({ userId, version, media }: { userId: string; version: string; media?: string }) {
  const router = useRouter();
  const active = useMediaQuery(media);
  const latest = useRef(version);

  useEffect(() => {
    latest.current = version;
  }, [version]);

  useChannelEvent(active ? userChannel(userId) : null, "unread-changed", () => router.refresh(), () => router.refresh());

  // Cada vez que se muestra (también tras <Activity>, cuando no escuchaba a Pusher).
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void fetchVersion().then((current) => {
      if (!cancelled && current !== null && current !== latest.current) router.refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [router, active]);

  return null;
}
