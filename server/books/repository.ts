import "server-only";
import { after, connection } from "next/server";
import { ObjectId, type Collection } from "mongodb";
import { getDb } from "@/lib/db";
import type { Book, BookSearchItem, BookSource, NormalizedBook } from "@/types/book";
import { googleBooks } from "./google";
import { openLibrary } from "./openlibrary";
import {
  coverPatch,
  isGoodStoredCover,
  needsCoverCheck,
  resolveCover,
  type CoverQuery,
  type FallbackStep,
} from "./cover-fallback";
import { findFallbackDescription, type DescriptionQuery } from "./description-fallback";
import type { BookProvider } from "./types";

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Sin descripción y ya buscada: no se vuelve a intentar hasta pasado este tiempo (1 día si alguna fuente falló). */
const DESCRIPTION_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;
const DESCRIPTION_RETRY_SOON_MS = 24 * 60 * 60 * 1000;
/** Tiempo máximo que dura cada búsqueda de portada. */
const COVER_BUDGET_MS = 10_000;
/** Fuentes de respaldo: se saltan mientras la ficha espera y se prueban después de responder. */
const FALLBACK_STEPS: ReadonlySet<FallbackStep> = new Set(["openlibrary-isbn", "google-edition", "openlibrary-search"]);
const COVER_KEYS = ["coverUrl", "coverSource", "coverWidth", "coverHeight", "coverLanguage"] as const;

type BookDoc = NormalizedBook & { _id: ObjectId; fetchedAt: Date; coverCheckedAt?: Date; descriptionCheckedAt?: Date };

let indexesReady: Promise<unknown> | undefined;

async function getBooksCollection(): Promise<Collection<BookDoc>> {
  const collection = (await getDb()).collection<BookDoc>("books");
  // Los índices del plan se crean una vez por instancia (createIndex es idempotente).
  indexesReady ??= Promise.all([
    collection.createIndex({ source: 1, sourceId: 1 }, { unique: true }),
    collection.createIndex({ isbn13: 1 }),
    collection.createIndex({ isbn10: 1 }),
  ]).catch((error) => {
    indexesReady = undefined;
    throw error;
  });
  await indexesReady;
  return collection;
}

function publicIdOf(source: BookSource, sourceId: string): string {
  return `${source === "google" ? "g" : "ol"}-${sourceId}`;
}

function toBook(doc: BookDoc, coverPending = false, descriptionPending = false): Book {
  const { _id, fetchedAt, ...rest } = doc;
  // interno: no viaja al cliente
  delete rest.coverCheckedAt;
  delete rest.descriptionCheckedAt;
  return {
    ...rest,
    _id: _id.toHexString(),
    publicId: publicIdOf(doc.source, doc.sourceId),
    fetchedAt: fetchedAt.toISOString(),
    ...(coverPending ? { coverPending } : {}),
    ...(descriptionPending ? { descriptionPending } : {}),
  };
}

/** Sin descripción y sin buscarla (o buscada hace más de 30 días). */
function needsDescriptionCheck(book: Pick<BookDoc, "description" | "descriptionCheckedAt">, now = Date.now()): boolean {
  if (book.description) return false;
  return !book.descriptionCheckedAt || now - book.descriptionCheckedAt.getTime() > DESCRIPTION_RECHECK_MS;
}

function parsePublicId(
  id: string,
): { kind: "object"; objectId: ObjectId } | { kind: "source"; source: BookSource; sourceId: string } | null {
  if (/^[a-f0-9]{24}$/.test(id)) return { kind: "object", objectId: new ObjectId(id) };
  if (id.startsWith("g-")) return { kind: "source", source: "google", sourceId: id.slice(2) };
  if (id.startsWith("ol-")) return { kind: "source", source: "openlibrary", sourceId: id.slice(3) };
  return null;
}

function providerFor(source: BookSource): BookProvider {
  return source === "google" ? googleBooks : openLibrary;
}

function lookupCover(book: CoverQuery, skip?: ReadonlySet<FallbackStep>) {
  return resolveCover(book, { deadline: Date.now() + COVER_BUDGET_MS, skip });
}

/** Búsquedas de portada en marcha en esta instancia, por `_id`. */
const pendingCovers = new Map<string, Promise<void>>();

/** Recorre la cadena de portadas de un libro ya guardado y anota el resultado. Nunca lanza. */
async function findCover(books: Collection<BookDoc>, doc: BookDoc, query: CoverQuery): Promise<void> {
  try {
    const lookup = await lookupCover(query);
    // Si no se ha podido medir la actual (red) y no hay otra, la guardada no se toca.
    const keepCurrent = !!query.current && !lookup.found && lookup.failed.includes("own");
    const patch = coverPatch(lookup, { keepCurrent });
    const unset = !lookup.found && !keepCurrent ? ["coverUrl", ...patch.unset] : patch.unset;
    await books.updateOne(
      // Solo sobre la copia que se acaba de leer o guardar: un refresco posterior manda.
      { _id: doc._id, fetchedAt: doc.fetchedAt },
      { $set: patch.set, $unset: Object.fromEntries(unset.map((key) => [key, 1 as const])) },
    );
  } catch (error) {
    console.error("Portada de respaldo: no se ha podido guardar", error);
  }
}

/** Busca la portada cuando ya se ha enviado la respuesta; queda guardada para la próxima visita. */
function findCoverLater(books: Collection<BookDoc>, doc: BookDoc, query: CoverQuery): void {
  const key = doc._id.toHexString();
  after(() => {
    let job = pendingCovers.get(key);
    if (!job) {
      job = findCover(books, doc, query).finally(() => pendingCovers.delete(key));
      pendingCovers.set(key, job);
    }
    return job;
  });
}

/** Búsquedas de descripción en marcha en esta instancia, por `_id`. */
const pendingDescriptions = new Map<string, Promise<void>>();

/** Busca la descripción de un libro ya guardado y anota el resultado. Nunca lanza. */
async function findDescription(books: Collection<BookDoc>, doc: BookDoc): Promise<void> {
  try {
    const query: DescriptionQuery = {
      source: doc.source,
      sourceId: doc.sourceId,
      title: doc.title,
      authors: doc.authors,
      language: doc.language,
    };
    const { found, failed } = await findFallbackDescription(query);
    const now = Date.now();
    const checked = found || !failed ? now : now - (DESCRIPTION_RECHECK_MS - DESCRIPTION_RETRY_SOON_MS);
    await books.updateOne(
      // Solo sobre la copia que se acaba de leer o guardar y mientras siga sin descripción.
      { _id: doc._id, fetchedAt: doc.fetchedAt, description: { $exists: false } },
      {
        $set: {
          descriptionCheckedAt: new Date(checked),
          ...(found ? { description: found.text, descriptionSource: found.source } : {}),
        },
      },
    );
  } catch (error) {
    console.error("Descripción de respaldo: no se ha podido guardar", error);
  }
}

/** Busca la descripción cuando ya se ha enviado la respuesta; queda guardada para la próxima visita. */
function findDescriptionLater(books: Collection<BookDoc>, doc: BookDoc): void {
  const key = doc._id.toHexString();
  after(() => {
    let job = pendingDescriptions.get(key);
    if (!job) {
      job = findDescription(books, doc).finally(() => pendingDescriptions.delete(key));
      pendingDescriptions.set(key, job);
    }
    return job;
  });
}

/**
 * En los resultados de búsqueda, si un libro no trae portada pero ya está
 * guardado en `books` con una, usa la guardada. Solo lee la base de datos; nunca
 * llama a ninguna API y nunca rompe la búsqueda.
 */
export async function fillStoredCovers(items: BookSearchItem[]): Promise<BookSearchItem[]> {
  const missing = items.flatMap((item) => {
    const parsed = item.coverUrl ? null : parsePublicId(item.id);
    return parsed?.kind === "source" ? [parsed] : [];
  });
  if (missing.length === 0) return items;
  try {
    const books = await getBooksCollection();
    const stored = await books
      .find(
        {
          $or: missing.map(({ source, sourceId }) => ({ source, sourceId })),
          coverUrl: { $exists: true, $ne: "" },
        },
        { projection: { source: 1, sourceId: 1, coverUrl: 1 } },
      )
      .toArray();
    const covers = new Map(stored.map((doc) => [publicIdOf(doc.source, doc.sourceId), doc.coverUrl]));
    return items.map((item) => (item.coverUrl ? item : { ...item, coverUrl: covers.get(item.id) }));
  } catch (error) {
    console.error("Búsqueda de libros: no se han podido leer portadas guardadas", error);
    return items;
  }
}

/**
 * Devuelve el libro, usando la colección `books` como caché: si hay copia de
 * menos de 30 días no se llama a la API; si no, se pide al proveedor y se hace
 * upsert por source+sourceId. Si la API falla y hay una copia caducada, se usa
 * esa. `null` si el libro no existe.
 *
 * Las fuentes de portada de respaldo no se esperan: se prueban después de
 * responder (`after()`) y el libro sale con `coverPending`.
 *
 * `id` es el id público (`g-…`, `ol-…`) o el `_id` de Mongo (24 hex). La
 * Sesión 5 lo usa también para guardar el libro al añadirlo a la estantería.
 */
export async function getBook(id: string): Promise<Book | null> {
  // Usa la hora actual y la base de datos: siempre en tiempo de petición.
  await connection();
  const parsed = parsePublicId(id);
  if (!parsed) return null;

  const books = await getBooksCollection();
  const cached =
    parsed.kind === "object"
      ? await books.findOne({ _id: parsed.objectId })
      : await books.findOne({ source: parsed.source, sourceId: parsed.sourceId });

  if (cached && Date.now() - cached.fetchedAt.getTime() < MAX_AGE_MS) {
    // Un libro guardado sin portada lo intenta en la siguiente apertura, sin esperar a los 30 días.
    const search = needsCoverCheck(cached);
    if (search) findCoverLater(books, cached, cached);
    const describe = needsDescriptionCheck(cached);
    if (describe) findDescriptionLater(books, cached);
    const key = cached._id.toHexString();
    return toBook(cached, search || pendingCovers.has(key), describe || pendingDescriptions.has(key));
  }

  const source = cached?.source ?? (parsed.kind === "source" ? parsed.source : null);
  const sourceId = cached?.sourceId ?? (parsed.kind === "source" ? parsed.sourceId : null);
  if (!source || !sourceId) return null;

  const provider = providerFor(source);
  let fresh: NormalizedBook | null;
  try {
    if (!provider.isEnabled()) throw new Error("Proveedor no disponible");
    fresh = await provider.getById(sourceId);
  } catch (error) {
    if (cached) return toBook(cached);
    throw error;
  }
  if (!fresh) return null;

  const fetchedAt = new Date();
  const merged: NormalizedBook & { coverCheckedAt?: Date } = { ...fresh };
  // Si el proveedor sigue sin descripción, se conserva la de respaldo ya guardada.
  if (!merged.description && cached?.description && cached.descriptionSource) {
    merged.description = cached.description;
    merged.descriptionSource = cached.descriptionSource;
  }
  // Portada candidata: la del proveedor o, si ya no trae ninguna, la que teníamos (quizá de respaldo).
  const current = fresh.coverUrl
    ? { url: fresh.coverUrl, source: fresh.coverSource ?? fresh.source }
    : cached?.coverUrl
      ? { url: cached.coverUrl, source: cached.coverSource ?? cached.source, language: cached.coverLanguage }
      : undefined;
  const unsetKeys: string[] = [];
  const unchanged = !!current && cached?.coverUrl === current.url;
  // Al guardar se mide la portada y, si no es suficiente (pequeña, apaisada, de otro idioma), se busca otra.
  const check = current ? !(unchanged && isGoodStoredCover(cached)) : needsCoverCheck({ coverCheckedAt: cached?.coverCheckedAt });
  /** Búsqueda de portada que queda para después de responder. */
  let later: CoverQuery | undefined;
  if (check) {
    const query: CoverQuery = { ...merged, current };
    if (cached?.coverUrl) {
      // Ya había una portada guardada: se sigue enseñando esa hasta que termine la búsqueda.
      for (const key of COVER_KEYS) {
        delete merged[key];
        if (cached[key] !== undefined) Object.assign(merged, { [key]: cached[key] });
      }
      later = query;
    } else if (current) {
      // Portada nueva: en la petición solo se mide esa (para no guardar una miniatura).
      const lookup = await lookupCover(query, FALLBACK_STEPS);
      // Sin ningún paso saltado, es suficiente y la cadena habría parado aquí.
      const done = lookup.failed.length === 0;
      // Si no se ha podido medir (red), se conserva tal cual en vez de descartarla.
      const keepCurrent = !lookup.found && lookup.failed.includes("own");
      if (!lookup.found && !keepCurrent) {
        delete merged.coverUrl;
        delete merged.coverSource;
      }
      const patch = coverPatch(lookup, { keepCurrent });
      // Si falta la cadena, la fecha de revisión se anota cuando termine.
      if (!done) {
        delete patch.set.coverCheckedAt;
        later = query;
      }
      Object.assign(merged, patch.set);
      unsetKeys.push(...patch.unset);
    } else {
      later = query;
    }
  } else if (unchanged && cached) {
    // Sin cambios: se conservan las medidas guardadas.
    for (const key of COVER_KEYS) {
      if (cached[key] !== undefined) Object.assign(merged, { [key]: cached[key] });
    }
  }
  // Los campos opcionales ausentes se quitan para no dejar datos viejos.
  const optional = ["subtitle", "description", "descriptionSource", "coverUrl", "coverSource", "coverWidth", "coverHeight", "coverLanguage", "pageCount", "publishedDate", "isbn13", "isbn10", "categories", "language"] as const;
  const unset = Object.fromEntries(
    [...optional.filter((key) => merged[key] === undefined), ...unsetKeys.filter((key) => !(key in merged))].map(
      (key) => [key, 1 as const],
    ),
  );
  const saved = await books.findOneAndUpdate(
    { source, sourceId },
    {
      $set: { ...Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined)), fetchedAt },
      ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}),
    },
    { upsert: true, returnDocument: "after" },
  );
  if (!saved) return null;
  if (later) findCoverLater(books, saved, later);
  const describe = needsDescriptionCheck(saved);
  if (describe) findDescriptionLater(books, saved);
  const key = saved._id.toHexString();
  return toBook(saved, !!later || pendingCovers.has(key), describe || pendingDescriptions.has(key));
}

/** Portada guardada de un libro, sin consultar ninguna API. */
export async function getStoredCoverUrl(id: string): Promise<string | null> {
  await connection();
  const parsed = parsePublicId(id);
  if (!parsed) return null;
  const books = await getBooksCollection();
  const doc = await books.findOne(
    parsed.kind === "object" ? { _id: parsed.objectId } : { source: parsed.source, sourceId: parsed.sourceId },
    { projection: { coverUrl: 1 } },
  );
  return doc?.coverUrl ?? null;
}

/** Descripción guardada de un libro, sin consultar ninguna API. */
export async function getStoredDescription(id: string): Promise<string | null> {
  await connection();
  const parsed = parsePublicId(id);
  if (!parsed) return null;
  const books = await getBooksCollection();
  const doc = await books.findOne(
    parsed.kind === "object" ? { _id: parsed.objectId } : { source: parsed.source, sourceId: parsed.sourceId },
    { projection: { description: 1 } },
  );
  return doc?.description ?? null;
}

/** Id público del libro guardado en `books` con ese ISBN, o `null` si aún no se ha guardado. */
export async function findBookByIsbn(isbn13: string, isbn10?: string): Promise<string | null> {
  await connection();
  const books = await getBooksCollection();
  const doc = await books.findOne(
    { $or: [{ isbn13 }, ...(isbn10 ? [{ isbn10 }] : [])] },
    { projection: { source: 1, sourceId: 1 } },
  );
  return doc ? publicIdOf(doc.source, doc.sourceId) : null;
}

/** Alias para la estantería (Sesión 5): garantiza que el libro está en `books`. */
export const ensureBook = getBook;
