"use client";

import { useSyncExternalStore } from "react";
import { relativeTime } from "@/lib/relative-time";

const MINUTE_MS = 60_000;

/** Minuto actual compartido por todas las horas de la pantalla: un solo temporizador. */
let current = Math.floor(Date.now() / MINUTE_MS);
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function tick() {
  const minute = Math.floor(Date.now() / MINUTE_MS);
  if (minute === current) return;
  current = minute;
  for (const listener of listeners) listener();
}

function onVisible() {
  if (document.visibilityState === "visible") tick();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    current = Math.floor(Date.now() / MINUTE_MS);
    timer = setInterval(tick, MINUTE_MS);
    document.addEventListener("visibilitychange", onVisible);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}

/** «hace 5 minutos»: se actualiza cada minuto y al volver a la app, sin depender de refrescar los datos. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const minute = useSyncExternalStore(
    subscribe,
    () => current,
    () => Math.floor(Date.now() / MINUTE_MS),
  );
  return (
    <time dateTime={iso} suppressHydrationWarning className={className}>
      {relativeTime(iso, minute * MINUTE_MS)}
    </time>
  );
}
