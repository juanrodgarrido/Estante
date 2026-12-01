"use client";

import { useEffect, useState } from "react";
import { BookDescription } from "./book-description";

/** Cuándo se pregunta por la descripción (ms desde que la ficha se muestra); la búsqueda dura 10 s como mucho. */
const CHECKS_MS = [2000, 5000, 9000, 13_000];

type LiveDescriptionProps = {
  bookId: string;
  description?: string;
  /** El servidor está buscando una descripción por detrás. */
  pending?: boolean;
};

/** La sinopsis de la ficha: aparece sola si la búsqueda en segundo plano encuentra una; sin ella, no se pinta. */
export function LiveDescription({ bookId, description, pending }: LiveDescriptionProps) {
  const [found, setFound] = useState<{ bookId: string; text: string } | null>(null);

  // Con <Activity> el efecto se repite al volver a la ficha, así que entonces vuelve a preguntar.
  useEffect(() => {
    if (!pending || description) return;
    const controller = new AbortController();
    const timers = CHECKS_MS.map((delay) =>
      setTimeout(async () => {
        try {
          const response = await fetch(`/api/books/${bookId}/description`, { signal: controller.signal });
          if (!response.ok) return;
          const body = (await response.json()) as { description: string | null };
          if (!body.description) return;
          setFound({ bookId, text: body.description });
          timers.forEach(clearTimeout);
        } catch {
          // Sin red o al salir de la ficha: se reintenta o se verá en la próxima visita.
        }
      }, delay),
    );
    return () => {
      controller.abort();
      timers.forEach(clearTimeout);
    };
  }, [bookId, description, pending]);

  const text = description ?? (found?.bookId === bookId ? found.text : undefined);
  if (!text) return null;

  return (
    <section aria-labelledby="sinopsis" className="mt-2">
      <h3 id="sinopsis" className="font-display mb-2 text-xl font-semibold">
        Sinopsis
      </h3>
      <BookDescription text={text} />
    </section>
  );
}
