import "server-only";
import { z } from "zod";
import type { BookSource, DescriptionSource } from "@/types/book";
import { guessTextLanguage } from "./language";
import { foldText, htmlToText, normalizeLanguage } from "./normalize";
import { getJson } from "./openlibrary";

// Descripción de un libro que no la trae: se busca en otras ediciones del mismo
// libro en Google Books y en la obra de Open Library, siempre en el mismo idioma.

const GOOGLE_URL = "https://www.googleapis.com/books/v1/volumes";
const STEP_TIMEOUT_MS = 6000;
/** Una descripción más corta que esto es una nota suelta, no una sinopsis. */
const MIN_LENGTH = 40;
const MAX_WORKS = 3;
/** Tiempo máximo de cada fuente entera (puede encadenar varias peticiones). */
const TOTAL_TIMEOUT_MS = 10_000;

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("tiempo agotado")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export type DescriptionQuery = {
  source: BookSource;
  sourceId: string;
  title: string;
  authors: string[];
  language?: string;
};

export type DescriptionLookup = {
  found: { text: string; source: DescriptionSource } | null;
  /** Alguna fuente falló (red, cuota) en vez de responder «no hay». */
  failed: boolean;
};

function sameTitle(a: string, b: string): boolean {
  const x = foldText(a);
  const y = foldText(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

function authorWords(authors: readonly string[]): Set<string> {
  return new Set(
    foldText(authors.join(" "))
      .split(" ")
      .filter((word) => word.length > 2),
  );
}

/** Sin autores en alguna de las dos partes no se puede descartar. */
function sameAuthor(known: ReadonlySet<string>, other: readonly string[] | undefined): boolean {
  if (known.size === 0 || !other?.length) return true;
  return [...authorWords(other)].some((word) => known.has(word));
}

/** Con idioma conocido en las dos partes deben coincidir. */
const sameLanguage = (wanted: string | undefined, other: string | undefined) => !wanted || !other || wanted === other;

const googleSchema = z.object({
  items: z
    .array(
      z.object({
        volumeInfo: z
          .object({
            title: z.string().optional(),
            authors: z.array(z.string()).optional(),
            language: z.string().optional(),
            description: z.string().optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

const olSearchSchema = z.object({
  docs: z
    .array(
      z.object({
        key: z.string(),
        title: z.string().optional(),
        author_name: z.array(z.string()).optional(),
        language: z.array(z.string()).optional(),
      }),
    )
    .default([]),
});

const olWorkSchema = z.object({
  description: z.union([z.string(), z.object({ value: z.string() })]).optional(),
});

/** Otras ediciones en Google Books con mismo título y autor y mismo idioma: la descripción más larga. */
async function fromGoogle(query: DescriptionQuery): Promise<string | null> {
  const key = process.env.GOOGLE_BOOKS_API_KEY?.trim();
  if (!key) return null;
  // Solo por título: `inauthor:"Orwell George"` con el nombre tal cual solo casa con el propio
  // registro (guardado así), no con las demás ediciones. El autor se filtra después, en local.
  const params = new URLSearchParams({
    q: `intitle:"${query.title.replace(/"/g, " ")}"`,
    printType: "books",
    maxResults: "40",
    fields: "items(volumeInfo(title,authors,language,description))",
    key,
  });
  const response = await fetch(`${GOOGLE_URL}?${params}`, {
    signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Google HTTP ${response.status}`);
  const parsed = googleSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error("Google: respuesta no válida");

  const known = authorWords(query.authors);
  const texts = (parsed.data.items ?? []).flatMap(({ volumeInfo: info }) => {
    if (!info?.title || !info.description) return [];
    if (!sameTitle(info.title, query.title) || !sameAuthor(known, info.authors)) return [];
    if (!sameLanguage(query.language, normalizeLanguage(info.language))) return [];
    const text = htmlToText(info.description);
    return text && text.length >= MIN_LENGTH ? [text] : [];
  });
  return texts.sort((a, b) => b.length - a.length)[0] ?? null;
}

/** La obra de Open Library (búsqueda por título y autor): su descripción, si está en el idioma del libro. */
async function fromOpenLibrary(query: DescriptionQuery): Promise<string | null> {
  const params = new URLSearchParams({ title: query.title, limit: "5", fields: "key,title,author_name,language" });
  if (query.authors[0]) params.set("author", query.authors[0]);
  const parsed = olSearchSchema.safeParse(await getJson(`/search.json?${params}`, STEP_TIMEOUT_MS));
  if (!parsed.success) throw new Error("Open Library: respuesta no válida");

  const known = authorWords(query.authors);
  const own = query.source === "openlibrary" ? `/works/${query.sourceId}` : null;
  const works = parsed.data.docs
    .filter((doc) => {
      if (doc.key === own || !doc.key.startsWith("/works/")) return false;
      if (!doc.title || !sameTitle(doc.title, query.title) || !sameAuthor(known, doc.author_name)) return false;
      // `language` lista los idiomas de todas las ediciones: solo descarta si no incluye el del libro.
      const codes = (doc.language ?? []).map((code) => normalizeLanguage(code));
      return !query.language || codes.length === 0 || codes.includes(query.language);
    })
    .slice(0, MAX_WORKS);

  for (const doc of works) {
    const work = olWorkSchema.safeParse(await getJson(`${doc.key}.json`, STEP_TIMEOUT_MS));
    const raw = typeof work.data?.description === "string" ? work.data.description : work.data?.description?.value;
    const text = htmlToText(raw);
    if (!text || text.length < MIN_LENGTH) continue;
    // Open Library no dice en qué idioma está la descripción: se comprueba por el texto.
    if (query.language && guessTextLanguage(text) !== query.language) continue;
    return text;
  }
  return null;
}

/** Busca una descripción para un libro que no la trae. Nunca lanza. Las dos fuentes van a la vez; gana Google. */
export async function findFallbackDescription(query: DescriptionQuery): Promise<DescriptionLookup> {
  const [google, openLibrary] = await Promise.allSettled([
    within(fromGoogle(query), TOTAL_TIMEOUT_MS),
    within(fromOpenLibrary(query), TOTAL_TIMEOUT_MS),
  ]);
  if (google.status === "fulfilled" && google.value) return { found: { text: google.value, source: "google-edition" }, failed: false };
  if (openLibrary.status === "fulfilled" && openLibrary.value) {
    return { found: { text: openLibrary.value, source: "openlibrary-work" }, failed: false };
  }
  for (const result of [google, openLibrary]) {
    if (result.status === "rejected") console.error("Descripción de respaldo: fuente con error", result.reason);
  }
  return { found: null, failed: google.status === "rejected" || openLibrary.status === "rejected" };
}
