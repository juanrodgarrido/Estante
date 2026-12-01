import "server-only";
import { z } from "zod";
import type { NormalizedBook } from "@/types/book";
import {
  cleanCategories,
  htmlToText,
  normalizeLanguage,
  pickGoogleCover,
  pickIsbns,
  yearFrom,
} from "./normalize";
import {
  ProviderError,
  type BookProvider,
  type ProviderSearchItem,
  type ProviderSearchResult,
  type SearchOptions,
} from "./types";

const BASE_URL = "https://www.googleapis.com/books/v1/volumes";
const PAGE_SIZE = 20;
const TIMEOUT_MS = 6000;

const volumeSchema = z.object({
  id: z.string(),
  volumeInfo: z
    .object({
      title: z.string().optional(),
      subtitle: z.string().optional(),
      authors: z.array(z.string()).optional(),
      description: z.string().optional(),
      publishedDate: z.string().optional(),
      pageCount: z.number().optional(),
      categories: z.array(z.string()).optional(),
      language: z.string().optional(),
      ratingsCount: z.number().optional(),
      industryIdentifiers: z.array(z.object({ identifier: z.string().optional() })).optional(),
      imageLinks: z
        .object({
          extraLarge: z.string().optional(),
          large: z.string().optional(),
          medium: z.string().optional(),
          small: z.string().optional(),
          thumbnail: z.string().optional(),
          smallThumbnail: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

const searchSchema = z.object({
  totalItems: z.number().optional(),
  items: z.array(volumeSchema).optional(),
});

type Volume = z.infer<typeof volumeSchema>;

function apiKey(): string | undefined {
  return process.env.GOOGLE_BOOKS_API_KEY?.trim() || undefined;
}

function toNormalized(volume: Volume): NormalizedBook | null {
  const info = volume.volumeInfo;
  if (!info?.title) return null;
  return {
    source: "google",
    sourceId: volume.id,
    title: info.title,
    subtitle: info.subtitle || undefined,
    authors: info.authors ?? [],
    description: htmlToText(info.description),
    coverUrl: pickGoogleCover(info.imageLinks),
    coverSource: info.imageLinks ? "google" : undefined,
    pageCount: info.pageCount && info.pageCount > 0 ? info.pageCount : undefined,
    publishedDate: info.publishedDate || undefined,
    ...pickIsbns(info.industryIdentifiers?.map((entry) => entry.identifier)),
    categories: cleanCategories(info.categories),
    language: normalizeLanguage(info.language),
  };
}

function toItem(book: NormalizedBook, ratings: number | undefined): ProviderSearchItem {
  return {
    id: `g-${book.sourceId}`,
    title: book.title,
    authors: book.authors,
    year: yearFrom(book.publishedDate),
    coverUrl: book.coverUrl,
    language: book.language,
    hasDescription: book.description !== undefined,
    isbns: [book.isbn13, book.isbn10].filter((isbn): isbn is string => !!isbn),
    popularity: ratings ?? 0,
  };
}

async function request(url: URL, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const key = apiKey();
  if (key) url.searchParams.set("key", key);
  try {
    return await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  } catch {
    throw new ProviderError("google", "sin respuesta (red o tiempo agotado)");
  }
}

async function searchOnce(
  query: string,
  page: number,
  langRestrict?: string,
  timeoutMs?: number,
): Promise<ProviderSearchResult> {
  const url = new URL(BASE_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("printType", "books");
  url.searchParams.set("maxResults", String(PAGE_SIZE));
  url.searchParams.set("startIndex", String(page * PAGE_SIZE));
  url.searchParams.set("projection", "full");
  if (langRestrict) url.searchParams.set("langRestrict", langRestrict);

  const response = await request(url, timeoutMs);
  if (!response.ok) throw new ProviderError("google", `HTTP ${response.status}`);
  const parsed = searchSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new ProviderError("google", "respuesta no válida");

  const raw = parsed.data.items ?? [];
  const items = raw.flatMap((volume) => {
    const book = toNormalized(volume);
    return book ? [toItem(book, volume.volumeInfo?.ratingsCount)] : [];
  });
  const total = parsed.data.totalItems ?? 0;
  return { items, hasMore: raw.length === PAGE_SIZE && (page + 1) * PAGE_SIZE < total };
}

export const googleBooks: BookProvider = {
  name: "google",
  isEnabled: () => apiKey() !== undefined,

  /**
   * Pide a la vez los resultados en español (`langRestrict=es`) y los generales y
   * los junta (español primero; `arrange` reordena después). Google ordena los
   * generales según desde dónde llega la petición: desde las funciones de Vercel
   * (París) «geronimo stilton» devolvía ediciones italianas aunque haya españolas.
   * En la primera página y con varias palabras pide además el título entre
   * comillas (`intitle:"…"`): con «la mujer de nadie» las dos primeras se llenan
   * de otro libro y el buscado solo sale así. Si alguna falla se usan las demás.
   */
  async search(query: string, { page, timeoutMs }: SearchOptions) {
    const phrase = query.replace(/"/g, " ").replace(/\s+/g, " ").trim();
    const byTitle = page === 0 && phrase.includes(" ");
    const results = await Promise.allSettled([
      searchOnce(query, page, "es", timeoutMs),
      searchOnce(query, page, undefined, timeoutMs),
      ...(byTitle ? [searchOnce(`intitle:"${phrase}"`, page, undefined, timeoutMs)] : []),
    ]);
    const ok = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    if (ok.length === 0) throw (results[0] as PromiseRejectedResult).reason;
    return { items: ok.flatMap((result) => result.items), hasMore: ok.some((result) => result.hasMore) };
  },

  async getById(sourceId: string) {
    const response = await request(new URL(`${BASE_URL}/${encodeURIComponent(sourceId)}`));
    if (response.status === 404) return null;
    if (!response.ok) throw new ProviderError("google", `HTTP ${response.status}`);
    const parsed = volumeSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new ProviderError("google", "respuesta no válida");
    return toNormalized(parsed.data);
  },

  async findIdByIsbn(isbn13: string, isbn10?: string) {
    const url = new URL(BASE_URL);
    url.searchParams.set("q", `isbn:${isbn13}`);
    url.searchParams.set("maxResults", "5");
    const response = await request(url);
    if (!response.ok) throw new ProviderError("google", `HTTP ${response.status}`);
    const parsed = searchSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new ProviderError("google", "respuesta no válida");
    // Se prefiere el volumen que declara este ISBN; si ninguno lo declara (Google lo indexa
    // aunque el volumen solo liste otros identificadores) vale el primero, que es el que casa.
    const volumes = (parsed.data.items ?? []).filter((volume) => volume.volumeInfo?.title);
    const wanted = new Set([isbn13, isbn10]);
    const declared = volumes.find((volume) => {
      const ids = pickIsbns(volume.volumeInfo?.industryIdentifiers?.map((entry) => entry.identifier));
      return wanted.has(ids.isbn13) || (ids.isbn10 !== undefined && wanted.has(ids.isbn10));
    });
    return (declared ?? volumes[0])?.id ?? null;
  },
};
