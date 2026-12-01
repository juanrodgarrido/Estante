"use client";

import { useState } from "react";
import { useBookPreview } from "@/lib/book-preview";
import { BookCover } from "./book-cover";

/**
 * Al pasar de la vista previa a la ficha completa, deja la portada de la vista
 * previa encima hasta que la definitiva se puede pintar, para que no quede un hueco.
 */
export function CoverHandoff({
  bookId,
  coverUrl,
  children,
}: {
  bookId: string;
  /** Portada de la ficha; sin ella no hay nada que esperar. */
  coverUrl?: string;
  /** La portada de la ficha. */
  children: React.ReactNode;
}) {
  const preview = useBookPreview(bookId);
  // Solo se tapa la portada con la que llega la ficha, no una que se encuentre después.
  const [startedWithCover] = useState(!!coverUrl);
  const [ready, setReady] = useState(false);
  const covering = startedWithCover && !!coverUrl && !!preview && !ready;

  function reveal(image: HTMLImageElement) {
    // `decode` termina cuando la imagen se puede pintar; si falla, se ve la cubierta tipográfica.
    void image
      .decode()
      .catch(() => {})
      .then(() => setReady(true));
  }

  return (
    <div className="relative flex">
      <div
        className="flex"
        // Una imagen que el navegador ya tenía puede estar cargada antes de poder oír `load`.
        ref={
          covering
            ? (node) => {
                const image = node?.querySelector("img");
                if (image?.complete) reveal(image);
              }
            : undefined
        }
        onLoadCapture={(event) => reveal(event.target as HTMLImageElement)}
        onErrorCapture={() => setReady(true)}
      >
        {children}
      </div>
      {covering ? (
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {/* Sin sombra ni borde: ya los pone la portada de debajo. */}
          <BookCover
            title={preview.title}
            author={preview.authors[0]}
            coverUrl={preview.coverUrl}
            size="lg"
            className="shadow-none ring-0"
          />
        </div>
      ) : null}
    </div>
  );
}
