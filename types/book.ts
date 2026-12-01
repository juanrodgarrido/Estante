export type BookSource = "google" | "openlibrary";

/**
 * De dónde viene `coverUrl`: del propio registro (`google`, `openlibrary`) o de
 * la cadena de respaldo (`server/books/cover-fallback.ts`).
 */
export type CoverSource = BookSource | "openlibrary-isbn" | "google-edition" | "openlibrary-search";

/**
 * De dónde viene `description` cuando no es la del propio registro: otra edición
 * del mismo libro en Google Books o la obra en Open Library
 * (`server/books/description-fallback.ts`).
 */
export type DescriptionSource = "google-edition" | "openlibrary-work";

/** Libro normalizado, igual que el modelo `books` del plan (sin `_id` ni `fetchedAt`). */
export type NormalizedBook = {
  source: BookSource;
  sourceId: string;
  title: string;
  subtitle?: string;
  authors: string[];
  description?: string;
  /** Ausente si la descripción es la del propio registro. */
  descriptionSource?: DescriptionSource;
  coverUrl?: string;
  coverSource?: CoverSource;
  /** Medidas reales de la portada (px), si se han medido al guardar el libro. */
  coverWidth?: number;
  coverHeight?: number;
  /** Idioma de la edición de la portada, si se conoce. */
  coverLanguage?: string;
  pageCount?: number;
  publishedDate?: string;
  isbn13?: string;
  isbn10?: string;
  categories?: string[];
  language?: string;
};

/** Libro tal como sale del servidor: `_id` y `fetchedAt` serializables. */
export type Book = NormalizedBook & {
  _id: string;
  /** Id público para la URL: `g-<id>` o `ol-<id>`. */
  publicId: string;
  fetchedAt: string;
  /** Se está buscando una portada mejor por detrás (no se guarda en `books`). */
  coverPending?: boolean;
  /** Se está buscando una descripción por detrás (no se guarda en `books`). */
  descriptionPending?: boolean;
};

export type BookSearchItem = {
  /** Id público para la URL: `g-<id>` o `ol-<id>`. */
  id: string;
  title: string;
  authors: string[];
  year?: string;
  coverUrl?: string;
  language?: string;
  /** `false` si el proveedor confirma que no trae descripción (fichas de catálogo de Google). */
  hasDescription?: boolean;
  /** Mismo título, autor e idioma: la búsqueda muestra una sola edición de cada grupo. */
  editionKey?: string;
};

export type BookSearchPage = {
  items: BookSearchItem[];
  hasMore: boolean;
  provider: BookSource;
};
