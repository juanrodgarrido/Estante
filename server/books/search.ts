import "server-only";
import { cacheLife } from "next/cache";
import type { BookSearchItem, BookSearchPage } from "@/types/book";
import { googleBooks } from "./google";
import { SPANISH_STOPWORDS, isSpanishQuery } from "./language";
import { foldText as fold } from "./normalize";
import { openLibrary } from "./openlibrary";
import type { BookProvider, ProviderSearchResult } from "./types";

/** Palabras gramaticales que no cuentan al comparar títulos (español e inglés). */
const STOPWORDS = new Set([...SPANISH_STOPWORDS, "the", "of", "a", "an", "and", "by", "in", "on", "to"]);

function words(text: string): string[] {
  return fold(text).split(" ").filter(Boolean);
}

/** Palabras de la búsqueda que cuentan: sin las gramaticales (salvo que no quede ninguna). */
function queryWords(query: string): string[] {
  const all = words(query);
  const meaningful = all.filter((word) => !STOPWORDS.has(word));
  return meaningful.length > 0 ? meaningful : all;
}

/** La última palabra de la búsqueda puede estar a medio escribir: basta con que sea el principio. */
function matches(candidate: string, wanted: readonly string[]): boolean {
  return wanted.some((word, index) => candidate === word || (index === wanted.length - 1 && candidate.startsWith(word)));
}

type Ranked = {
  item: BookSearchItem;
  index: number;
  /** 0: todas las palabras de la búsqueda están en el título o el autor; 1: no. */
  relevance: number;
  /** 0: el título no tiene más palabras que las buscadas (es «el» libro); 1: tiene más. */
  exact: number;
};

function rank(item: BookSearchItem, index: number, wanted: readonly string[]): Ranked {
  const title = words(item.title).filter((word) => !STOPWORDS.has(word));
  const pool = [...title, ...words(item.authors.join(" "))];
  const last = wanted.length - 1;
  const found = wanted.every((word, i) => pool.some((candidate) => candidate === word || (i === last && candidate.startsWith(word))));
  const extra = title.filter((word) => !matches(word, wanted)).length;
  return { item, index, relevance: wanted.length === 0 || found ? 0 : 1, exact: extra === 0 ? 0 : 1 };
}

/** 0: con portada y descripción; 1: le falta una; 2: ficha de catálogo vacía. */
function completeness(item: BookSearchItem): number {
  return (item.coverUrl ? 0 : 1) + (item.hasDescription === false ? 1 : 0);
}

/** 0: español; 1: idioma desconocido; 2: otro. La app es para lectores en español. */
function languageRank(item: BookSearchItem): number {
  return item.language === "es" ? 0 : item.language ? 2 : 1;
}

/**
 * Misma obra, autor e idioma = otra edición del mismo libro. El título se
 * normaliza sin lo que va entre paréntesis («(edición ilustrada)», «(TD)»…) y
 * del autor basta el apellido («J. R. R. Tolkien» y «John Ronald Reuel Tolkien»).
 */
function editionKey(item: BookSearchItem): string {
  const surname = words(item.authors[0] ?? "").at(-1) ?? "";
  return `${fold(item.title)}|${surname}|${item.language ?? "?"}`;
}

/**
 * Ordena los resultados y agrupa ediciones:
 * 1. Relevancia: todas las palabras de la búsqueda en el título o el autor
 *    («carrie stephen king»); los tomos de una saga también cuentan.
 * 2. Ficha completa (portada y descripción) antes que incompleta: Google tiene
 *    muchas fichas de catálogo vacías que, si no, adelantan a las ediciones buenas.
 * 3. Título exacto (sin más palabras que las buscadas) antes que el resto:
 *    «Dune» antes que «Herejes de Dune», «Carrie» antes que sus análisis.
 * 4. Idioma: español, desconocido, otros. La app es para lectores en español.
 * 5. Orden del proveedor, que ya refleja la popularidad.
 * De cada grupo de ediciones (mismo título, autor e idioma) queda solo la
 * primera tras ordenar, que es la más completa.
 */
function arrange(items: BookSearchItem[], query: string): BookSearchItem[] {
  const wanted = queryWords(query);
  const seen = new Set<string>();
  return items
    .map((item, index) => rank(item, index, wanted))
    .sort(
      (a, b) =>
        a.relevance - b.relevance ||
        completeness(a.item) - completeness(b.item) ||
        a.exact - b.exact ||
        languageRank(a.item) - languageRank(b.item) ||
        a.index - b.index,
    )
    .flatMap(({ item }) => {
      const key = editionKey(item);
      if (seen.has(item.id) || seen.has(key)) return [];
      seen.add(item.id);
      seen.add(key);
      return [{ ...item, editionKey: key }];
    });
}

async function tryProvider(
  provider: BookProvider,
  query: string,
  page: number,
  preferSpanish: boolean,
): Promise<ProviderSearchResult | null> {
  if (!provider.isEnabled()) return null;
  try {
    return await provider.search(query, { page, preferSpanish });
  } catch (error) {
    console.error("Búsqueda de libros: proveedor con error", error);
    return null;
  }
}

/**
 * Busca libros: Google Books y, si falla, se agota la cuota, no está
 * configurado o no devuelve nada, Open Library. Se cachea en la caché remota
 * de Next (compartida entre instancias) para no gastar cuota con búsquedas
 * repetidas. Los errores se lanzan, así que nunca se cachean.
 */
export async function searchBooks(query: string, page: number): Promise<BookSearchPage> {
  "use cache: remote";

  const preferSpanish = isSpanishQuery(query);

  const google = await tryProvider(googleBooks, query, page, preferSpanish);
  if (google && google.items.length > 0) {
    cacheLife("days");
    return {
      items: arrange(google.items, query),
      hasMore: google.hasMore,
      provider: "google",
    };
  }

  // Si Google respondió bien pero vacío, "sin resultados" también vale en el respaldo.
  const fallback = await tryProvider(openLibrary, query, page, preferSpanish);
  if (!fallback) {
    if (google) {
      cacheLife("hours");
      return { items: [], hasMore: false, provider: "google" };
    }
    throw new Error("Ningún proveedor de libros ha respondido");
  }
  // Resultado del respaldo (Google ha fallado o no ha encontrado nada). Se revalida al minuto para
  // volver a Google en cuanto responda; antes duraba horas y un fallo puntual se quedaba pegado.
  cacheLife("minutes");
  return {
    items: arrange(fallback.items, query),
    hasMore: fallback.hasMore,
    provider: "openlibrary",
  };
}
