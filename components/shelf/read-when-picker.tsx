"use client";

import { READ_WHEN_LABELS, type ReadWhen } from "@/types/shelf";

const OPTIONS: ReadWhen[] = ["year", "before"];

/** «¿Cuándo lo leíste?»: este año o antes de este año. Se envía al tocar una opción. */
export function ReadWhenPicker({
  current,
  pending,
  onSubmit,
  onCancel,
}: {
  /** Opción vigente (al cambiar la fecha de un libro ya leído). */
  current?: ReadWhen;
  pending?: boolean;
  onSubmit: (value: { readWhen: ReadWhen }) => void;
  onCancel: () => void;
}) {
  return (
    <div role="group" aria-label="¿Cuándo lo leíste?" className="space-y-3 rounded-xl border border-border bg-card p-4 text-center">
      <p className="font-display text-lg font-semibold">¿Cuándo lo leíste?</p>
      <div className="grid grid-cols-2 gap-2">
        {OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            disabled={pending}
            aria-pressed={current === option}
            onClick={() => onSubmit({ readWhen: option })}
            className={
              current === option
                ? "min-h-11 rounded-full border border-primary bg-primary px-2 text-sm font-medium text-primary-foreground active:scale-[0.97] disabled:opacity-50"
                : "min-h-11 rounded-full border border-border bg-card px-2 text-sm font-medium hover:bg-muted active:scale-[0.97] disabled:opacity-50"
            }
          >
            {READ_WHEN_LABELS[option]}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="mx-auto flex h-11 items-center rounded-full px-4 text-sm font-medium text-muted-foreground hover:bg-muted"
      >
        Cancelar
      </button>
    </div>
  );
}
