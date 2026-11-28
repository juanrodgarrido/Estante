// Busca la mejor portada de los libros de `books`. Uso: npm run covers:backfill [-- --recheck]
//  - Sin opciones: solo los libros sin portada y no comprobados en los últimos 30 días.
//  - --recheck: además, las portadas guardadas que no son buenas (menos de 400 px de
//    ancho, apaisadas, de otro idioma o sin medidas guardadas) y no revisadas en 30 días.
// Se puede lanzar varias veces: lo ya resuelto o revisado hace menos de 30 días se salta.
import { MongoClient, type Document } from "mongodb";
import {
  coverPatch,
  createPacer,
  needsCoverCheck,
  needsCoverRecheck,
  resolveCover,
  type FallbackStep,
} from "../server/books/cover-fallback.ts";

// Open Library limita las portadas por ISBN a unas 100 peticiones cada 5 minutos por IP.
const PACE_MS: Record<FallbackStep, number> = {
  "openlibrary-isbn": 3200,
  "openlibrary-search": 1200,
  "google-edition": 400,
};
// Tres fallos seguidos de una fuente (cuota, caída): se deja de usar en esta pasada.
const MAX_CONSECUTIVE_FAILURES = 3;

const recheck = process.argv.includes("--recheck");

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("Falta la variable de entorno MONGODB_URI (¿.env.local?).");
  process.exit(1);
}

const client = new MongoClient(uri);
const found: Record<string, number> = {};
let processed = 0;
let stillMissing = 0;
let improved = 0;
let unchanged = 0;
let retrySoon = 0;
let interrupted = false;
process.on("SIGINT", () => {
  interrupted = true;
  console.log("\nInterrumpido: termino el libro en curso y muestro el resumen…");
});

const size = (doc: Document) => (doc.coverWidth ? `${doc.coverWidth}×${doc.coverHeight}` : "?");

try {
  await client.connect();
  const books = client.db(process.env.MONGODB_DB ?? "estante").collection("books");
  const all = await books
    .find({})
    .project({
      source: 1, sourceId: 1, title: 1, authors: 1, isbn13: 1, isbn10: 1, language: 1,
      coverUrl: 1, coverSource: 1, coverWidth: 1, coverHeight: 1, coverLanguage: 1, coverCheckedAt: 1,
    })
    .toArray();
  const pending = all.filter((doc) => needsCoverCheck(doc) || (recheck && needsCoverRecheck(doc)));
  console.log(
    `${pending.length} libros pendientes: ${pending.filter((doc) => !doc.coverUrl).length} sin portada` +
      (recheck ? `, ${pending.filter((doc) => doc.coverUrl).length} con portada a revisar.` : "."),
  );

  const pace = Object.fromEntries(
    (Object.keys(PACE_MS) as FallbackStep[]).map((step) => [step, createPacer(PACE_MS[step])]),
  );
  const skip = new Set<FallbackStep>();
  const failures: Partial<Record<FallbackStep, number>> = {};

  for (const [index, doc] of pending.entries()) {
    if (interrupted) break;
    const hadCover = !!doc.coverUrl;
    const lookup = await resolveCover(
      {
        source: doc.source,
        sourceId: doc.sourceId,
        title: doc.title,
        authors: doc.authors ?? [],
        isbn13: doc.isbn13,
        isbn10: doc.isbn10,
        language: doc.language,
        current: hadCover ? { url: doc.coverUrl, source: doc.coverSource ?? doc.source, language: doc.coverLanguage } : undefined,
      },
      { pace, skip },
    );
    for (const step of Object.keys(PACE_MS) as FallbackStep[]) {
      if (skip.has(step)) continue;
      failures[step] = lookup.failed.includes(step) ? (failures[step] ?? 0) + 1 : 0;
      if ((failures[step] ?? 0) >= MAX_CONSECUTIVE_FAILURES) {
        skip.add(step);
        console.warn(`  ! «${step}» falla de forma repetida: se omite el resto de esta pasada.`);
      }
    }

    // Sin medir (red): la actual se deja como está. Sin ninguna válida (menos de 100 px): se quita.
    const unmeasurable = hadCover && !lookup.found && lookup.failed.includes("own");
    const dropCurrent = hadCover && !lookup.found && !unmeasurable;
    const patch = coverPatch(lookup, { keepCurrent: unmeasurable });
    const unset = [...patch.unset, ...(dropCurrent ? ["coverUrl"] : [])];
    await books.updateOne(
      { _id: doc._id },
      { $set: patch.set, ...(unset.length ? { $unset: Object.fromEntries(unset.map((key) => [key, 1])) } : {}) },
    );

    processed++;
    let result: string;
    if (lookup.found) {
      const f = lookup.found;
      if (hadCover && f.url === doc.coverUrl) {
        unchanged++;
        result = `se queda la actual (${f.width}×${f.height})`;
      } else {
        found[f.source] = (found[f.source] ?? 0) + 1;
        if (hadCover) improved++;
        result = `portada de ${f.source} (${f.width}×${f.height}${f.language ? `, ${f.language}` : ""})${hadCover ? ` — antes ${size(doc)}` : ""}`;
      }
    } else {
      if (!hadCover) stillMissing++;
      else unchanged++;
      if (lookup.failed.length > 0) retrySoon++;
      result = hadCover ? "sin mejora" : "sin portada";
    }
    console.log(`[${index + 1}/${pending.length}] ${doc.title} — ${result}`);
  }

  const total = Object.values(found).reduce((sum, n) => sum + n, 0);
  console.log(`\nResumen: ${processed} libros revisados.`);
  console.log(`  Portadas nuevas o sustituidas: ${total}`);
  for (const [source, n] of Object.entries(found)) console.log(`    ${source}: ${n}`);
  if (recheck) console.log(`  Portadas guardadas mejoradas: ${improved}; sin cambios: ${unchanged}`);
  console.log(`  Siguen sin portada: ${stillMissing}`);
  if (retrySoon > 0) console.log(`    (${retrySoon} con alguna fuente caída: se reintentarán en un día)`);
  if (interrupted) console.log("  Quedaron libros sin revisar: vuelve a lanzar el script.");
} finally {
  await client.close();
}
