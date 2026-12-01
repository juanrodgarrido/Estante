"use client";

import { useEffect, useState } from "react";
import { getImageProps } from "next/image";
import { CoverViewer } from "./cover-viewer";

/** Cuándo se pregunta por la portada (ms desde que la ficha se muestra); la búsqueda dura 10 s como mucho. */
const CHECKS_MS = [1500, 4000, 8000, 13_000];

/** Descarga la portada igual que la pedirá la ficha (192 px), para cambiarla sin dejar un hueco. */
async function download(coverUrl: string): Promise<void> {
  const { props } = getImageProps({ src: coverUrl, alt: "", fill: true, sizes: "192px" });
  const image = new window.Image();
  image.sizes = "192px";
  if (props.srcSet) image.srcset = props.srcSet;
  image.src = props.src;
  await image.decode();
}

type LiveCoverProps = {
  bookId: string;
  title: string;
  author?: string;
  coverUrl?: string;
  /** El servidor está buscando una portada por detrás. */
  pending?: boolean;
};

/**
 * La portada de la ficha. Si el libro ya tiene una, se queda esa (la mejor que encuentre la
 * búsqueda en segundo plano se verá en la próxima visita, sin saltos); si no tiene ninguna,
 * aparece sola la que se encuentre.
 */
export function LiveCover({ bookId, title, author, coverUrl, pending }: LiveCoverProps) {
  const [found, setFound] = useState<{ bookId: string; coverUrl: string } | null>(null);

  // Con <Activity> el efecto se repite al volver a la ficha, así que entonces vuelve a preguntar.
  useEffect(() => {
    if (!pending || coverUrl) return;
    const controller = new AbortController();
    const timers = CHECKS_MS.map((delay) =>
      setTimeout(async () => {
        try {
          const response = await fetch(`/api/books/${bookId}/cover`, { signal: controller.signal });
          if (!response.ok) return;
          const body = (await response.json()) as { coverUrl: string | null };
          if (!body.coverUrl) return;
          await download(body.coverUrl);
          if (controller.signal.aborted) return;
          setFound({ bookId, coverUrl: body.coverUrl });
          timers.forEach(clearTimeout);
        } catch {
          // Sin red, imagen rota o al salir de la ficha: se reintenta o se verá en la próxima visita.
        }
      }, delay),
    );
    return () => {
      controller.abort();
      timers.forEach(clearTimeout);
    };
  }, [bookId, coverUrl, pending]);

  const current = coverUrl ?? (pending && found?.bookId === bookId ? found.coverUrl : undefined);
  return <CoverViewer title={title} author={author} coverUrl={current} />;
}
