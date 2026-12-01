import "server-only";
import { cacheLife } from "next/cache";
import type { BookSearchItem, BookSearchPage } from "@/types/book";
import { googleBooks } from "./google";
import { SPANISH_STOPWORDS, isSpanishQuery } from "./language";
import { foldText as fold } from "./normalize";
import { openLibrary } from "./openlibrary";
import type { BookProvider, ProviderSearchItem, ProviderSearchResult } from "./types";

/** Palabras gramaticales que no cuentan al comparar títulos (español e inglés). */
const STOPWORDS = new Set([...SPANISH_STOPWORDS, "the", "of", "a", "an", "and", "by", "in", "on", "to"]);

/**
 * Open Library corre en paralelo a Google en la primera página; si tarda más que
 * esto se sigue sin ella (solo aporta popularidad y algún libro más).
 */
const OPENLIBRARY_PARALLEL_TIMEOUT_MS = 1500;

function words(text: string): string[] {
  return fold(text).split(" ").filter(Boolean);
}

/** Palabras de la búsqueda que cuentan: sin las gramaticales (salvo que no quede ninguna). */
function significant(list: readonly string[]): string[] {
  const meaningful = list.filter((word) => !STOPWORDS.has(word));
  return meaningful.length > 0 ? meaningful : [...list];
}

/** La última palabra de la búsqueda puede estar a medio escribir: basta con que sea el principio. */
function matchesAt(candidate: string, wanted: readonly string[], index: number): boolean {
  const word = wanted[index];
  return candidate === word || (index === wanted.length - 1 && candidate.startsWith(word));
}

/**
 * Cómo de bien encaja el título con la búsqueda (menor es mejor):
 * 0 título exacto (sin más palabras que las buscadas, ignorando lo que va entre paréntesis),
 * 1 empieza por la búsqueda, 2 todas las palabras están en el título o el autor, 3 resto.
 * Las palabras de la búsqueda que son del autor del resultado no cuentan para el
 * título: «la mujer de nadie artigue» es exacto para el libro de Luis Artigue.
 */
function titleLevel(item: ProviderSearchItem, query: readonly string[]): 0 | 1 | 2 | 3 {
  const title = significant(words(item.title));
  const authors = new Set(words(item.authors.join(" ")));
  const rest = query.filter((word) => !authors.has(word));
  const wanted = rest.length > 0 ? rest : query;

  const startsWith = wanted.every((_, index) => title[index] !== undefined && matchesAt(title[index], wanted, index));
  if (startsWith && title.length === wanted.length) return 0;
  if (startsWith) return 1;
  const pool = [...title, ...authors];
  return wanted.every((_, index) => pool.some((candidate) => matchesAt(candidate, wanted, index))) ? 2 : 3;
}

/** Menor es mejor: con portada, luego sin ficha de catálogo vacía. */
function completeness(item: ProviderSearchItem): number {
  return (item.coverUrl ? 0 : 1) + (item.hasDescription === false ? 1 : 0);
}

/** 0: español; 1: idioma desconocido; 2: otro. */
function languageRank(language: string | undefined): number {
  return language === "es" ? 0 : language ? 2 : 1;
}

const isGoogle = (item: ProviderSearchItem) => item.id.startsWith("g-");

const compatible = (a: string | undefined, b: string | undefined) => !a || !b || a === b;

type Group = {
  members: ProviderSearchItem[];
  firstIndex: number;
  titleKey: string;
  surname: string;
  language?: string;
  isbns: Set<string>;
};

/**
 * Agrupa ediciones del mismo libro: mismo ISBN, o mismo título normalizado (sin
 * tildes, mayúsculas ni paréntesis) y mismo apellido del primer autor (basta el
 * apellido: «J. R. R. Tolkien» y «John Ronald Reuel Tolkien»; sin autor, vale
 * cualquiera). Los idiomas deben ser compatibles: «Dune» en inglés y en español
 * siguen siendo dos entradas, y uno de idioma desconocido se une a cualquiera.
 */
function group(items: readonly ProviderSearchItem[]): Group[] {
  const groups: Group[] = [];
  items.forEach((item, index) => {
    const titleKey = fold(item.title);
    const surname = words(item.authors[0] ?? "").at(-1) ?? "";
    const found = groups.find(
      (g) =>
        compatible(g.language, item.language) &&
        (item.isbns?.some((isbn) => g.isbns.has(isbn)) ||
          (g.titleKey === titleKey && (g.surname === surname || !g.surname || !surname))),
    );
    const target = found ?? { members: [], firstIndex: index, titleKey, surname, isbns: new Set<string>() };
    if (!found) groups.push(target);
    target.members.push(item);
    target.language ??= item.language;
    if (!target.surname) target.surname = surname;
    item.isbns?.forEach((isbn) => target.isbns.add(isbn));
  });
  return groups;
}

/** La edición que se enseña: con portada, luego de Google (más datos), luego con descripción. */
function representative(members: readonly ProviderSearchItem[]): ProviderSearchItem {
  const score = (item: ProviderSearchItem) =>
    (item.coverUrl ? 0 : 4) + (isGoogle(item) ? 0 : 2) + (item.hasDescription === false ? 1 : 0);
  return members.reduce((best, item) => (score(item) < score(best) ? item : best));
}

/** Popularidad de las ediciones agrupadas: lo mejor de cada fuente, sumado (escalas distintas). */
function popularity(members: readonly ProviderSearchItem[]): number {
  const best = (google: boolean) =>
    Math.max(0, ...members.filter((item) => isGoogle(item) === google).map((item) => item.popularity ?? 0));
  return best(true) + best(false);
}

/**
 * Junta ediciones duplicadas y ordena:
 * 1. Título: exacto, empieza por la búsqueda, coincidencia parcial (en título o
 *    autor), resto. A igual nivel, el que coincide palabra por palabra (con las
 *    gramaticales) antes que el que solo coincide sin ellas.
 * 2. Popularidad (valoraciones de Google; ediciones y valoraciones de Open Library).
 * 3. Español antes que desconocido y que otros idiomas, solo si la búsqueda parece
 *    española. Es solo un desempate: un título exacto nunca se esconde por su idioma.
 * 4. Ficha completa (portada y descripción) y orden del proveedor.
 */
function arrange(items: readonly ProviderSearchItem[], query: string, preferSpanish: boolean): BookSearchItem[] {
  const all = words(query);
  const wanted = significant(all);
  return group(items)
    .map((g) => {
      const item = representative(g.members);
      const authors = new Set(words(item.authors.join(" ")));
      const literal = words(item.title).join(" ") === all.filter((word) => !authors.has(word)).join(" ");
      return {
        item,
        literal: literal ? 0 : 1,
        language: g.language ?? item.language,
        level: titleLevel(item, wanted),
        popularity: popularity(g.members),
        key: `${g.titleKey}|${g.surname}|${g.language ?? "?"}`,
        index: g.firstIndex,
      };
    })
    .sort(
      (a, b) =>
        a.level - b.level ||
        a.literal - b.literal ||
        // Lo que no encaja con el título no se ordena por popularidad: vale el orden de Google.
        (a.level === 3 ? 0 : b.popularity - a.popularity) ||
        (preferSpanish ? languageRank(a.language) - languageRank(b.language) : 0) ||
        completeness(a.item) - completeness(b.item) ||
        a.index - b.index,
    )
    .map(({ item, language, key }): BookSearchItem => {
      const { isbns, popularity: ratings, ...visible } = item;
      void isbns;
      void ratings;
      return { ...visible, language: visible.language ?? language, editionKey: key };
    });
}

async function tryProvider(
  provider: BookProvider,
  query: string,
  page: number,
  preferSpanish: boolean,
  timeoutMs?: number,
): Promise<ProviderSearchResult | null> {
  if (!provider.isEnabled()) return null;
  try {
    return await provider.search(query, { page, preferSpanish, timeoutMs });
  } catch (error) {
    console.error("Búsqueda de libros: proveedor con error", error);
    return null;
  }
}

/**
 * Busca libros: Google Books y, si falla, se agota la cuota, no está
 * configurado o no devuelve nada, Open Library. En la primera página las dos
 * corren a la vez y se juntan (Google no siempre trae el libro buscado entre sus
 * primeros resultados, y Open Library aporta la popularidad). Se cachea en la
 * caché remota de Next (compartida entre instancias) para no gastar cuota con
 * búsquedas repetidas. Los errores se lanzan, así que nunca se cachean.
 */
export async function searchBooks(query: string, page: number): Promise<BookSearchPage> {
  "use cache: remote";

  const preferSpanish = isSpanishQuery(query);

  const [google, parallel] = await Promise.all([
    tryProvider(googleBooks, query, page, preferSpanish),
    page === 0 ? tryProvider(openLibrary, query, page, preferSpanish, OPENLIBRARY_PARALLEL_TIMEOUT_MS) : null,
  ]);

  if (google && google.items.length > 0) {
    // Sin Open Library (falló o tardó) se revalida antes para volver a juntarla.
    if (page === 0 && !parallel) cacheLife("hours");
    else cacheLife("days");
    return {
      items: arrange([...google.items, ...(parallel?.items ?? [])], query, preferSpanish),
      hasMore: google.hasMore,
      provider: "google",
    };
  }

  // Si Google respondió bien pero vacío, "sin resultados" también vale en el respaldo.
  const fallback = parallel ?? (await tryProvider(openLibrary, query, page, preferSpanish));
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
    items: arrange(fallback.items, query, preferSpanish),
    hasMore: fallback.hasMore,
    provider: "openlibrary",
  };
}
