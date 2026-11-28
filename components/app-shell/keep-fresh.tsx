"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { SOCIAL_CHANGED, useChannelEvent, userChannel } from "@/lib/pusher-client";

/** Datos con menos edad que esto no se comprueban al mostrarse la pantalla. */
const CHECK_AFTER_MS = 10_000;

/** Con más edad que esto se refresca sin comprobar (cubre lo que la huella no ve: nombre, avatar…). */
const MAX_AGE_MS = 5 * 60_000;

/** La comprobación espera a que la pantalla lleve este tiempo a la vista (no en cambios rápidos). */
const DWELL_MS = 1_000;

/** Avisos seguidos de Pusher (mover un libro y ponerle nota…) se juntan en un solo refresco. */
const EVENT_DEBOUNCE_MS = 600;

/** Llegó un aviso con la app en segundo plano: refrescar al volver. */
let changedWhileAway = false;

/** Cuándo vio el cliente por primera vez cada render (cubre el desfase de reloj con el servidor). */
const firstSeen = new Map<number, number>();
/** Última comprobación sin cambios de cada render: no se repite en los 10 s siguientes. */
const lastChecked = new Map<number, number>();

function ageOf(renderedAt: number) {
  const now = Date.now();
  let seen = firstSeen.get(renderedAt);
  if (seen === undefined) {
    seen = now;
    firstSeen.set(renderedAt, now);
    if (firstSeen.size > 50) {
      const oldest = firstSeen.keys().next().value!;
      firstSeen.delete(oldest);
      lastChecked.delete(oldest);
    }
  }
  return Math.max(now - renderedAt, now - seen);
}

/** Huella actual de lo que cambian mis amigos, o `null` si no se ha podido saber. */
async function fetchVersion(): Promise<string | null> {
  try {
    const response = await fetch("/api/freshness", { cache: "no-store" });
    if (!response.ok) return null;
    return ((await response.json()) as { version: string }).version;
  } catch {
    return null;
  }
}

/**
 * Mantiene al día la pantalla visible con lo que cambian mis amigos:
 *
 * - **Mientras se ve**: el servidor avisa por Pusher (`social-changed` en mi canal privado) cuando
 *   un amigo cambia su estantería, reseñas, reto o perfil, o cuando alguien me envía, acepta o
 *   retira una solicitud. Se refresca enseguida (agrupando avisos seguidos). Si la app está en
 *   segundo plano, se anota y se refresca al volver.
 * - **Al volver a mostrarse** (con <Activity> el efecto se repite, y al volver a la app): si los
 *   datos tienen más de 10 s, pide la huella de cambios (`/api/freshness`, unas pocas consultas
 *   pequeñas) y solo si ha cambiado refresca. Cubre los avisos perdidos mientras estaba oculta
 *   o sin Pusher.
 *
 * El refresco es `router.refresh()`, en una transición, sin volver al esqueleto. No se refresca
 * sin motivo porque vacía la caché del router de **todas** las rutas y Next tiene que volver a
 * precargar las pestañas; tocar otra en ese rato enseña su esqueleto. Lo que cambio yo ya llega
 * con `revalidatePath` de las acciones.
 */
export function KeepFresh({ userId, renderedAt, version }: { userId: string; renderedAt: number; version: string }) {
  const router = useRouter();
  const latest = useRef({ renderedAt, version });
  const checkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const eventTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    latest.current = { renderedAt, version };
  }, [renderedAt, version]);

  async function check() {
    if (document.visibilityState !== "visible") return;
    if (changedWhileAway) {
      changedWhileAway = false;
      return router.refresh();
    }
    const { renderedAt: at, version: shown } = latest.current;
    const age = ageOf(at);
    if (age <= CHECK_AFTER_MS || Date.now() - (lastChecked.get(at) ?? 0) <= CHECK_AFTER_MS) return;
    if (age > MAX_AGE_MS) return router.refresh();
    const current = await fetchVersion();
    if (current === null) return;
    lastChecked.set(at, Date.now());
    if (current !== shown && latest.current.renderedAt === at) router.refresh();
  }

  function scheduleCheck() {
    clearTimeout(checkTimer.current);
    checkTimer.current = setTimeout(() => void check(), DWELL_MS);
  }

  useChannelEvent(
    userChannel(userId),
    SOCIAL_CHANGED,
    () => {
      if (document.visibilityState !== "visible") {
        changedWhileAway = true;
        return;
      }
      clearTimeout(eventTimer.current);
      eventTimer.current = setTimeout(() => router.refresh(), EVENT_DEBOUNCE_MS);
    },
    // Al reconectar se pudo perder algún aviso: comprobar la huella.
    () => {
      lastChecked.delete(latest.current.renderedAt);
      scheduleCheck();
    },
  );

  // Al mostrarse (dependencias estables): un render nuevo tras el refresco no vuelve a refrescar.
  useEffect(() => {
    scheduleCheck();
    const onVisible = () => {
      if (document.visibilityState === "visible") scheduleCheck();
      else clearTimeout(checkTimer.current);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      // Se oculta (otra pestaña) antes de tiempo: no comprueba ni refresca.
      clearTimeout(checkTimer.current);
      clearTimeout(eventTimer.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
