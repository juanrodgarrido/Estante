"use client";

import { useParams } from "next/navigation";
import { useBookPreview } from "@/lib/book-preview";
import { BookCover } from "./book-cover";
import { BookHero, BookHeroSkeleton } from "./book-hero";

/** Mientras carga la ficha: lo que ya se sabe por la búsqueda o, si no se viene de ella, el esqueleto. */
export function KnownBookHero() {
  const { id } = useParams<{ id: string }>();
  const book = useBookPreview(id);
  if (!book) return <BookHeroSkeleton />;
  return (
    <BookHero
      cover={<BookCover title={book.title} author={book.authors[0]} coverUrl={book.coverUrl} size="lg" />}
      title={book.title}
      authors={book.authors}
      year={book.year}
    />
  );
}
