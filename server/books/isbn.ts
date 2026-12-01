import "server-only";
import type { ParsedIsbn } from "@/lib/isbn";
import { googleBooks } from "./google";
import { openLibrary } from "./openlibrary";
import { findBookByIsbn, getBook } from "./repository";
import type { BookProvider } from "./types";

export type IsbnLookup =
  | { status: "found"; publicId: string }
  | { status: "not-found" }
  | { status: "error" };

const PROVIDERS: Array<{ provider: BookProvider; prefix: "g" | "ol" }> = [
  { provider: googleBooks, prefix: "g" },
  { provider: openLibrary, prefix: "ol" },
];

/**
 * Busca un libro por ISBN: primero en `books`; si no está, en Google Books y, si falla
 * o no lo tiene, en Open Library. El libro encontrado se guarda en `books` (como al abrir
 * su ficha; las portadas de respaldo se buscan después) antes de devolver su id público.
 */
export async function lookupIsbn({ isbn13, isbn10 }: ParsedIsbn): Promise<IsbnLookup> {
  try {
    const stored = await findBookByIsbn(isbn13, isbn10);
    if (stored) return { status: "found", publicId: stored };
  } catch (error) {
    // La caché es un atajo: si falla se sigue con los proveedores.
    console.error("ISBN: no se ha podido leer books", error);
  }

  let failures = 0;
  for (const { provider, prefix } of PROVIDERS) {
    if (!provider.isEnabled()) {
      failures++;
      continue;
    }
    try {
      const sourceId = await provider.findIdByIsbn(isbn13, isbn10);
      if (!sourceId) continue;
      const publicId = `${prefix}-${sourceId}`;
      // Guardarlo ahora evita repetir la búsqueda; si falla, la ficha lo reintenta al abrirse.
      await getBook(publicId).catch((error) => console.error("ISBN: no se ha podido guardar el libro", error));
      return { status: "found", publicId };
    } catch (error) {
      failures++;
      console.error(`ISBN: ${provider.name} ha fallado`, error);
    }
  }
  return failures === PROVIDERS.length ? { status: "error" } : { status: "not-found" };
}
