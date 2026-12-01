import type { BookSearchItem, BookSource, NormalizedBook } from "@/types/book";

export type SearchOptions = {
  page: number;
  preferSpanish: boolean;
  /** Tiempo máximo de la petición (si no, el propio del proveedor). */
  timeoutMs?: number;
};

/** Resultado de un proveedor, con datos que solo usa `arrange` (no salen al cliente). */
export type ProviderSearchItem = BookSearchItem & {
  isbns?: string[];
  /** Valoraciones (Google) o ediciones + valoraciones (Open Library). */
  popularity?: number;
};

export type ProviderSearchResult = {
  items: ProviderSearchItem[];
  hasMore: boolean;
};

export interface BookProvider {
  readonly name: BookSource;
  /** Falso si falta configuración (p. ej. la API key de Google). */
  isEnabled(): boolean;
  search(query: string, options: SearchOptions): Promise<ProviderSearchResult>;
  /** `null` si el proveedor confirma que el libro no existe. */
  getById(sourceId: string): Promise<NormalizedBook | null>;
  /** Id del proveedor del libro con ese ISBN, o `null` si no lo tiene. */
  findIdByIsbn(isbn13: string, isbn10?: string): Promise<string | null>;
}

/** Fallo del proveedor (red, cuota, 5xx, respuesta rara): activa el respaldo. */
export class ProviderError extends Error {
  constructor(
    readonly provider: BookSource,
    message: string,
  ) {
    super(`[${provider}] ${message}`);
    this.name = "ProviderError";
  }
}
