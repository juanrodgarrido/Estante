import { Suspense } from "react";
import { notFound } from "next/navigation";
import { bookIdSchema } from "@/lib/validation/books";
import { getCurrentUser } from "@/server/auth";
import { getBook } from "@/server/books/repository";
import { getShelfState } from "@/server/shelf/repository";
import { listFriendReviews } from "@/server/shelf/reviews";
import { FriendReviews } from "@/components/reviews/friend-reviews";
import { MyReview } from "@/components/reviews/my-review";
import { ShelfControl } from "@/components/shelf/shelf-control";
import { BookDescription } from "./book-description";
import { BookHero, BookHeroSkeleton } from "./book-hero";
import { CoverHandoff } from "./cover-handoff";
import { KnownBookHero } from "./known-book-hero";
import { LiveCover } from "./live-cover";

const LANGUAGES: Record<string, string> = {
  es: "Español", en: "Inglés", fr: "Francés", de: "Alemán", it: "Italiano", pt: "Portugués", ca: "Catalán",
};

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** "1967" → "1967"; "2004-05" → "mayo de 2004"; "2004-05-12" → "12 de mayo de 2004". */
function formatDate(raw: string): string {
  const match = raw.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  if (!match) return raw;
  const [, year, month, day] = match;
  const monthName = month ? MONTHS[Number(month) - 1] : undefined;
  if (!monthName) return year;
  return day ? `${Number(day)} de ${monthName} de ${year}` : `${monthName} de ${year}`;
}

export async function BookDetail({ id }: { id: string }) {
  if (!bookIdSchema.safeParse(id).success) notFound();
  // Primero la sesión: sin ella no se consultan las APIs externas ni se escribe en `books`.
  const user = await getCurrentUser();
  const book = await getBook(id);
  if (!book) notFound();
  const [shelf, friendReviews] = await Promise.all([
    getShelfState(user.id, book._id),
    listFriendReviews(user.id, book._id),
  ]);

  const details = [
    book.pageCount ? ["Páginas", String(book.pageCount)] : null,
    book.publishedDate ? ["Publicación", formatDate(book.publishedDate)] : null,
    book.language ? ["Idioma", LANGUAGES[book.language] ?? book.language.toUpperCase()] : null,
    book.isbn13 || book.isbn10 ? ["ISBN", (book.isbn13 ?? book.isbn10) as string] : null,
  ].filter((row): row is [string, string] => row !== null);

  return (
    <article className="px-gutter pb-10 pt-2">
      <BookHero
        cover={
          <CoverHandoff bookId={book.publicId} coverUrl={book.coverUrl}>
            <LiveCover
              bookId={book.publicId}
              title={book.title}
              author={book.authors[0]}
              coverUrl={book.coverUrl}
              pending={book.coverPending}
            />
          </CoverHandoff>
        }
        title={book.title}
        subtitle={book.subtitle}
        authors={book.authors}
      />

      <div data-slot="shelf-button" className="my-6">
        <ShelfControl
          bookId={book._id}
          pageCount={book.pageCount}
          initial={shelf}
        />
      </div>

      {book.description ? (
        <section aria-labelledby="sinopsis" className="mt-2">
          <h3 id="sinopsis" className="font-display mb-2 text-xl font-semibold">Sinopsis</h3>
          <BookDescription text={book.description} />
        </section>
      ) : null}

      {shelf?.status === "read" && shelf.review ? <MyReview bookId={book._id} review={shelf.review} /> : null}
      <FriendReviews reviews={friendReviews} />

      {book.categories?.length ? (
        <ul aria-label="Categorías" className="mt-6 flex flex-wrap gap-2">
          {book.categories.map((category) => (
            <li key={category} className="rounded-full bg-secondary px-3 py-1.5 text-sm text-secondary-foreground">
              {category}
            </li>
          ))}
        </ul>
      ) : null}

      {details.length > 0 ? (
        <dl className="mt-6 divide-y divide-border rounded-xl border border-border bg-card">
          {details.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-3">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-right text-base">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}

export function BookDetailSkeleton() {
  return (
    <div className="px-gutter pb-10 pt-2">
      {/* Lee el id de la URL, que no se conoce al prerenderizar: necesita su propio <Suspense>. */}
      <Suspense fallback={<BookHeroSkeleton />}>
        <KnownBookHero />
      </Suspense>
      <div aria-hidden className="animate-pulse">
        {/* Botones de estantería */}
        <div className="my-6 space-y-4">
          <div className="mx-auto h-5 w-40 rounded bg-muted" />
          <div className="grid grid-cols-3 gap-2">
            <div className="h-16 rounded-xl bg-muted" />
            <div className="h-16 rounded-xl bg-muted" />
            <div className="h-16 rounded-xl bg-muted" />
          </div>
        </div>
        {/* Sinopsis, reseñas y detalles */}
        <div className="mt-2 space-y-2">
          <div className="mb-3 h-6 w-28 rounded bg-muted" />
          <div className="h-4 w-full rounded bg-muted" />
          <div className="h-4 w-full rounded bg-muted" />
          <div className="h-4 w-2/3 rounded bg-muted" />
        </div>
        <div className="mt-6 h-36 w-full rounded-xl bg-muted" />
      </div>
    </div>
  );
}
