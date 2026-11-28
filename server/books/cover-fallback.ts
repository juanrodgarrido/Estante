// Elección de la mejor portada de un libro: mide las candidatas, descarta lo que
// no es una portada y recorre las fuentes (Open Library por ISBN, otras ediciones
// de Google Books, Open Library por título y autor) hasta dar con una suficiente.
// Sin `server-only` ni alias `@/` a propósito: lo importa también el script
// `npm run covers:backfill` (Node sin compilar), por eso los imports llevan `.ts`.
import type { BookSource, CoverSource } from "../../types/book.ts";
import { measureImage, type ImageSize } from "./image-size.ts";
import { foldText, normalizeLanguage, pickGoogleCover, pickIsbns } from "./normalize.ts";
import { openLibraryUserAgent } from "./user-agent.ts";

/** Sin portada y ya probado: no se vuelve a intentar hasta pasado este tiempo. */
export const COVER_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;
/** Si alguna fuente falló (red, cuota), el siguiente intento es mucho antes. */
const RETRY_SOON_MS = 24 * 60 * 60 * 1000;

/** Ancho (px) a partir del cual una portada se considera suficiente. */
export const GOOD_COVER_WIDTH = 400;
/** Por debajo de este ancho (px) la imagen no es una portada. */
export const MIN_COVER_WIDTH = 100;

const GOOGLE_URL = "https://www.googleapis.com/books/v1/volumes";
const OPENLIBRARY_URL = "https://openlibrary.org";
const COVERS_URL = "https://covers.openlibrary.org/b";
const STEP_TIMEOUT_MS = 6000;
const MIN_BUDGET_MS = 1000;
const MAX_EDITION_ISBNS = 4;
const MAX_MEASURED_PER_STEP = 3;

export type FallbackStep = Extract<CoverSource, "openlibrary-isbn" | "google-edition" | "openlibrary-search">;

export type CoverQuery = {
  source: BookSource;
  sourceId: string;
  title: string;
  authors: string[];
  isbn13?: string;
  isbn10?: string;
  language?: string;
  /** Portada que el libro ya tiene (la del propio registro o una anterior): compite con las demás. */
  current?: { url: string; source: CoverSource; language?: string };
};

/** Portada elegida, con su tamaño real medido. */
export type CoverImage = {
  url: string;
  source: CoverSource;
  width: number;
  height: number;
  /** Idioma de la edición de la portada, si se conoce. */
  language?: string;
};

export type CoverLookup = {
  found: CoverImage | null;
  /** Pasos que fallaron (red, tiempo, cuota) en vez de responder «no hay». */
  failed: Array<FallbackStep | "own">;
};

export type CoverLookupOptions = {
  /** Instante (ms) a partir del cual no se empieza ni se espera más. */
  deadline?: number;
  /** Se espera antes de cada petición del paso (el script lo usa para ir despacio). */
  pace?: Partial<Record<FallbackStep, () => Promise<void>>>;
  /** Pasos que no se prueban (p. ej. Google sin cuota). Cuentan como fallidos. */
  skip?: ReadonlySet<FallbackStep>;
};

class StepError extends Error {}

/** Devuelve una función que espera lo necesario para que haya `ms` entre llamadas. */
export function createPacer(ms: number): () => Promise<void> {
  let next = 0;
  return async () => {
    const wait = next - Date.now();
    next = Math.max(Date.now(), next) + ms;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };
}

function timeLeft(options: CoverLookupOptions): number {
  const left = options.deadline === undefined ? STEP_TIMEOUT_MS : options.deadline - Date.now();
  if (left < MIN_BUDGET_MS) throw new StepError("sin tiempo");
  return Math.min(STEP_TIMEOUT_MS, left);
}

function headersFor(url: string): HeadersInit | undefined {
  return url.startsWith(OPENLIBRARY_URL) || url.startsWith(COVERS_URL)
    ? { "User-Agent": openLibraryUserAgent() }
    : undefined;
}

async function call(
  /** Paso al que pertenece la espera (`pace`): cada fuente tiene su propio ritmo. */
  step: FallbackStep,
  url: string,
  options: CoverLookupOptions,
  init: RequestInit = {},
): Promise<Response> {
  await options.pace?.[step]?.();
  const timeout = timeLeft(options);
  const headers = new Headers(init.headers);
  new Headers(headersFor(url)).forEach((value, key) => headers.set(key, value));
  try {
    return await fetch(url, { ...init, headers, signal: AbortSignal.timeout(timeout), cache: "no-store" });
  } catch {
    throw new StepError("sin respuesta (red o tiempo agotado)");
  }
}

/** Mide una imagen (solo se descarga la cabecera). `null` si no es una imagen. */
async function measure(step: FallbackStep, url: string, options: CoverLookupOptions): Promise<ImageSize | null> {
  await options.pace?.[step]?.();
  const timeoutMs = timeLeft(options);
  try {
    return await measureImage(url, { timeoutMs, headers: headersFor(url) });
  } catch {
    throw new StepError("sin respuesta (red o tiempo agotado)");
  }
}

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

// ---------------------------------------------------------------------------
// Candidatas

/** 0: idioma del libro; 1: idioma desconocido; 2: otro idioma. */
type Candidate = CoverImage & { langRank: 0 | 1 | 2 };

/** Google devuelve este PNG (575×750, siempre el mismo) cuando no tiene la imagen pedida. */
const isGooglePlaceholder = (url: string, image: ImageSize) =>
  url.startsWith("https://books.google.com/") && image.width === 575 && image.height === 750;

/** Una portada es apaisada si es más ancha que alta. */
const isLandscape = (image: ImageSize) => image.width > image.height;

/** Menor es mejor: vertical antes que apaisada, suficiente antes que pequeña, idioma, y la más grande. */
function compare(a: Candidate, b: Candidate): number {
  const key = (c: Candidate) => [isLandscape(c) ? 1 : 0, c.width >= GOOD_COVER_WIDTH ? 0 : 1, c.langRank] as const;
  const [ka, kb] = [key(a), key(b)];
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return b.width - a.width;
}

/** Candidata que ya no hace falta mejorar: vertical, suficiente y del idioma del libro. */
const isGood = (c: Candidate) => !isLandscape(c) && c.width >= GOOD_COVER_WIDTH && c.langRank < 2;

type Pool = {
  candidates: Candidate[];
  /** Portadas de otro idioma: solo se miden si no hay nada mejor al final. */
  lastResort: Array<() => Promise<void>>;
  seen: Set<string>;
};

/**
 * Mide `url` y, si es una portada válida (≥ 100 px), la añade al conjunto. En
 * URLs de Google con `zoom=N` prueba también `zoom=0` (la versión más grande) y
 * se queda con ella si es mayor y de proporción parecida (±25 %; las miniaturas
 * de Google van recortadas a 2:3). Cuando Google no tiene esa versión devuelve
 * un PNG de «imagen no disponible» de 575×750, que se descarta.
 */
async function addCandidate(
  pool: Pool,
  step: FallbackStep,
  url: string,
  meta: { source: CoverSource; langRank: 0 | 1 | 2; language?: string },
  options: CoverLookupOptions,
): Promise<void> {
  if (pool.seen.has(url)) return;
  pool.seen.add(url);
  const original = await measure(step, url, options);
  if (!original || isGooglePlaceholder(url, original)) return;
  let best = { url, size: original };

  if (/^https:\/\/books\.google\.com\/books\/(publisher\/)?content\?/.test(url)) {
    const parsed = new URL(url);
    if (parsed.searchParams.has("zoom") && parsed.searchParams.get("zoom") !== "0") {
      parsed.searchParams.set("zoom", "0");
      const bigUrl = parsed.toString();
      const big = await measure(step, bigUrl, options).catch(() => null);
      const ratio = big ? big.width / big.height / (original.width / original.height) : 0;
      if (big && !isGooglePlaceholder(bigUrl, big) && big.width > original.width && ratio > 0.8 && ratio < 1.25) best = { url: bigUrl, size: big };
    }
  }
  if (best.size.width < MIN_COVER_WIDTH) return;
  pool.candidates.push({ url: best.url, width: best.size.width, height: best.size.height, ...meta });
}

// ---------------------------------------------------------------------------
// Fuentes

/** Portada de Open Library por ISBN: 404 si no hay (`default=false`). */
function isbnUrl(isbn: string): string {
  return `${COVERS_URL}/isbn/${isbn}-L.jpg?default=false`;
}

/** a) Open Library por ISBN del propio libro (isbn13 y luego isbn10). */
async function byIsbn(query: CoverQuery, pool: Pool, options: CoverLookupOptions): Promise<void> {
  for (const isbn of [query.isbn13, query.isbn10]) {
    if (!isbn) continue;
    await addCandidate(pool, "openlibrary-isbn", isbnUrl(isbn), { source: "openlibrary-isbn", langRank: 0, language: query.language }, options);
    if (pool.candidates.some(isGood)) return;
  }
}

type GoogleVolume = {
  id?: string;
  volumeInfo?: {
    title?: string;
    authors?: string[];
    language?: string;
    industryIdentifiers?: { identifier?: string }[];
    imageLinks?: Parameters<typeof pickGoogleCover>[0];
  };
};

/**
 * b) Otras ediciones en Google Books con mismo título y autor y **del mismo
 * idioma que el libro**: solo se usa su portada o, si en Google no trae, la de su
 * ISBN en Open Library. Las de otro idioma quedan como último recurso.
 */
async function byGoogleEdition(query: CoverQuery, pool: Pool, options: CoverLookupOptions): Promise<void> {
  const key = process.env.GOOGLE_BOOKS_API_KEY?.trim();
  if (!key) return;
  const author = query.authors[0];
  const params = new URLSearchParams({
    q: `intitle:"${query.title.replace(/"/g, " ")}"${author ? ` inauthor:"${author.replace(/"/g, " ")}"` : ""}`,
    printType: "books",
    maxResults: "20",
    fields: "items(id,volumeInfo(title,authors,language,industryIdentifiers,imageLinks))",
    key,
  });
  const response = await call("google-edition", `${GOOGLE_URL}?${params}`, options);
  if (!response.ok) throw new StepError(`HTTP ${response.status}`);
  const data = (await response.json().catch(() => null)) as { items?: GoogleVolume[] } | null;
  if (!data || (data.items !== undefined && !Array.isArray(data.items))) throw new StepError("respuesta no válida");

  const known = authorWords(query.authors);
  const own = new Set([query.isbn13, query.isbn10]);
  const editions = (data.items ?? [])
    .flatMap((volume) => {
      const info = volume.volumeInfo;
      if (!info?.title || !sameTitle(info.title, query.title) || !sameAuthor(known, info.authors)) return [];
      const language = normalizeLanguage(info.language);
      const { isbn13, isbn10 } = pickIsbns(info.industryIdentifiers?.map((entry) => entry.identifier));
      return [
        {
          cover: pickGoogleCover(info.imageLinks),
          isbns: [isbn13, isbn10].filter((isbn): isbn is string => !!isbn && !own.has(isbn)),
          language,
          same: !query.language || language === query.language,
        },
      ];
    });

  const same = editions.filter((edition) => edition.same);
  for (const edition of same.filter((e) => e.cover).slice(0, MAX_MEASURED_PER_STEP)) {
    await addCandidate(pool, "google-edition", edition.cover!, { source: "google-edition", langRank: 0, language: edition.language }, options);
    if (pool.candidates.some(isGood)) return;
  }
  const isbns = [...new Set(same.flatMap((edition) => edition.isbns))].slice(0, MAX_EDITION_ISBNS);
  for (const isbn of isbns) {
    await addCandidate(pool, "openlibrary-isbn", isbnUrl(isbn), { source: "google-edition", langRank: 0, language: query.language }, options);
    if (pool.candidates.some(isGood)) return;
  }

  // Otro idioma: solo si al final no hay nada mejor.
  for (const edition of editions.filter((e) => !e.same).slice(0, MAX_MEASURED_PER_STEP)) {
    const url = edition.cover ?? (edition.isbns[0] ? isbnUrl(edition.isbns[0]) : undefined);
    if (!url) continue;
    pool.lastResort.push(() =>
      addCandidate(pool, edition.cover ? "google-edition" : "openlibrary-isbn", url, { source: "google-edition", langRank: 2, language: edition.language }, options),
    );
  }
}

type SearchDoc = { title?: string; author_name?: string[]; cover_i?: number; language?: string[] };

/** c) Búsqueda en Open Library por título y autor: `cover_i` del resultado que coincida. */
async function byOpenLibrarySearch(query: CoverQuery, pool: Pool, options: CoverLookupOptions): Promise<void> {
  const params = new URLSearchParams({
    title: query.title,
    limit: "10",
    fields: "title,author_name,cover_i,language",
  });
  if (query.authors[0]) params.set("author", query.authors[0]);
  const response = await call("openlibrary-search", `${OPENLIBRARY_URL}/search.json?${params}`, options, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new StepError(`HTTP ${response.status}`);
  const data = (await response.json().catch(() => null)) as { docs?: SearchDoc[] } | null;
  if (!data || !Array.isArray(data.docs)) throw new StepError("respuesta no válida");

  const known = authorWords(query.authors);
  const docs = data.docs
    .filter(
      (doc) =>
        doc.cover_i && doc.cover_i > 0 && doc.title && sameTitle(doc.title, query.title) && sameAuthor(known, doc.author_name),
    )
    .map((doc) => {
      const codes = [...new Set((doc.language ?? []).map((code) => normalizeLanguage(code)).filter(Boolean))];
      // `language` lista los idiomas de todas las ediciones de la obra: no distingue una en concreto.
      const langRank: 0 | 1 | 2 = !query.language || codes.length === 0 ? 1 : codes.includes(query.language) ? 0 : 2;
      return { url: `${COVERS_URL}/id/${doc.cover_i}-L.jpg`, langRank, language: codes.length === 1 ? codes[0] : undefined };
    })
    .sort((a, b) => a.langRank - b.langRank);

  for (const doc of docs.filter((d) => d.langRank < 2).slice(0, MAX_MEASURED_PER_STEP)) {
    await addCandidate(pool, "openlibrary-search", doc.url, { source: "openlibrary-search", ...doc }, options);
    if (pool.candidates.some(isGood)) return;
  }
  for (const doc of docs.filter((d) => d.langRank === 2).slice(0, MAX_MEASURED_PER_STEP)) {
    pool.lastResort.push(() =>
      addCandidate(pool, "openlibrary-search", doc.url, { source: "openlibrary-search", ...doc }, options),
    );
  }
}

const STEPS: ReadonlyArray<[FallbackStep, (query: CoverQuery, pool: Pool, options: CoverLookupOptions) => Promise<void>]> = [
  ["openlibrary-isbn", byIsbn],
  ["google-edition", byGoogleEdition],
  ["openlibrary-search", byOpenLibrarySearch],
];

/**
 * Elige la mejor portada del libro. Mide la que ya tiene (`current`) y, si no es
 * suficiente (vertical, ≥ 400 px, del idioma del libro), prueba las fuentes en
 * orden hasta dar con una que lo sea; si ninguna lo es, se queda con la mejor:
 * vertical antes que apaisada, suficiente antes que pequeña, del idioma del
 * libro antes que de otro, y la más grande. Las de menos de 100 px se descartan.
 * Nunca lanza: una fuente que falla o tarda se anota en `failed` y se pasa a la
 * siguiente. Las mediciones descargan solo la cabecera de cada imagen.
 */
export async function resolveCover(query: CoverQuery, options: CoverLookupOptions = {}): Promise<CoverLookup> {
  const failed: CoverLookup["failed"] = [];
  const pool: Pool = { candidates: [], lastResort: [], seen: new Set() };

  const { current } = query;
  if (current) {
    const step: FallbackStep = current.url.includes("openlibrary.org") ? "openlibrary-search" : "google-edition";
    try {
      await addCandidate(
        pool,
        step,
        current.url,
        { source: current.source, langRank: 0, language: current.language ?? query.language },
        options,
      );
    } catch {
      failed.push("own");
    }
  }

  for (const [step, run] of STEPS) {
    if (pool.candidates.some(isGood)) break;
    if (options.skip?.has(step)) {
      failed.push(step);
      continue;
    }
    try {
      await run(query, pool, options);
    } catch {
      failed.push(step);
    }
  }

  if (pool.candidates.length === 0) {
    for (const probe of pool.lastResort) {
      try {
        await probe();
      } catch {
        // la siguiente
      }
    }
  }

  const best = pool.candidates.sort(compare)[0];
  if (!best) return { found: null, failed };
  const { langRank: _langRank, ...image } = best;
  void _langRank;
  return { found: image, failed };
}

// ---------------------------------------------------------------------------
// Estado guardado en `books`

type StoredCover = {
  coverUrl?: string | null;
  coverSource?: CoverSource | null;
  coverWidth?: number | null;
  coverHeight?: number | null;
  coverLanguage?: string | null;
  coverCheckedAt?: Date | null;
  language?: string | null;
};

const checkedRecently = (book: StoredCover, now: number) =>
  !!book.coverCheckedAt && now - book.coverCheckedAt.getTime() < COVER_RECHECK_MS;

/** ¿Hay que buscar portada? Sin portada y sin intento en los últimos 30 días. */
export function needsCoverCheck(book: StoredCover, now = Date.now()): boolean {
  return !book.coverUrl && !checkedRecently(book, now);
}

/**
 * Portada guardada que no hace falta mejorar: vertical, de al menos 400 px y,
 * si se conoce, del idioma del libro. Sin medidas guardadas no se sabe, así que no.
 */
export function isGoodStoredCover(book: StoredCover): boolean {
  if (!book.coverUrl || !book.coverWidth || !book.coverHeight) return false;
  if (book.coverWidth < GOOD_COVER_WIDTH || book.coverWidth > book.coverHeight) return false;
  return !(book.coverLanguage && book.language && book.coverLanguage !== book.language);
}

/** `--recheck`: con portada que no es buena y sin revisión en los últimos 30 días. */
export function needsCoverRecheck(book: StoredCover, now = Date.now()): boolean {
  return !!book.coverUrl && !isGoodStoredCover(book) && !checkedRecently(book, now);
}

/**
 * Campos de `books` que hay que escribir tras buscar. Con portada: la URL, su
 * fuente, tamaño e idioma. Siempre `coverCheckedAt`; si alguna fuente **falló**
 * en vez de responder «no hay», la fecha se adelanta para que el reintento
 * llegue en un día y no en treinta. `keepCurrent`: el libro ya tenía portada y
 * no se ha encontrado nada mejor, así que no se toca.
 */
export function coverPatch(
  lookup: CoverLookup,
  { now = new Date(), keepCurrent = false }: { now?: Date; keepCurrent?: boolean } = {},
): { set: Record<string, unknown>; unset: string[] } {
  const checkedAt = lookup.failed.length > 0 ? new Date(now.getTime() - (COVER_RECHECK_MS - RETRY_SOON_MS)) : now;
  const { found } = lookup;
  if (!found) {
    return { set: { coverCheckedAt: checkedAt }, unset: keepCurrent ? [] : ["coverSource", "coverWidth", "coverHeight", "coverLanguage"] };
  }
  return {
    set: {
      coverUrl: found.url,
      coverSource: found.source,
      coverWidth: found.width,
      coverHeight: found.height,
      ...(found.language ? { coverLanguage: found.language } : {}),
      coverCheckedAt: checkedAt,
    },
    unset: found.language ? [] : ["coverLanguage"],
  };
}
