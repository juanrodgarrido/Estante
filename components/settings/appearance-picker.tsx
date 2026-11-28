"use client";

import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { THEME_EVENT, type ThemePref } from "@/lib/theme";

const OPTIONS: { value: ThemePref; label: string; Icon: LucideIcon }[] = [
  { value: "system", label: "Sistema", Icon: Monitor },
  { value: "light", label: "Claro", Icon: Sun },
  { value: "dark", label: "Oscuro", Icon: Moon },
];

function subscribe(notify: () => void) {
  window.addEventListener(THEME_EVENT, notify);
  return () => window.removeEventListener(THEME_EVENT, notify);
}

/** Tema de la app: se guarda en este dispositivo y se aplica al instante. */
export function AppearancePicker() {
  const current = useSyncExternalStore<ThemePref>(
    subscribe,
    () => window.__estanteTheme?.get() ?? "system",
    () => "system",
  );

  return (
    <section aria-labelledby="appearance-title" className="space-y-4 border-t border-border pt-6">
      <div className="space-y-1">
        <h2 id="appearance-title" className="text-xl font-semibold">
          Apariencia
        </h2>
        <p className="text-sm text-muted-foreground">Se guarda solo en este dispositivo.</p>
      </div>
      <div role="group" aria-labelledby="appearance-title" className="grid grid-cols-3 gap-2">
        {OPTIONS.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={current === value}
            onClick={() => window.__estanteTheme?.set(value)}
            className={
              current === value
                ? "flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-primary bg-primary px-2 text-sm font-medium text-primary-foreground active:scale-[0.97]"
                : "flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-2 text-sm font-medium hover:bg-muted active:scale-[0.97]"
            }
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}
