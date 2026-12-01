"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, Star, Trophy } from "lucide-react";
import { BookCover } from "@/components/books/book-cover";
import { Avatar } from "@/components/profile/avatar";
import { Button } from "@/components/ui/button";
import type { ActivityItem, ActivityPage } from "@/types/friends";
import { RelativeTime } from "./relative-time";

function Verb({ item }: { item: ActivityItem }) {
  if (item.type === "started") return <>empezó a leer</>;
  if (item.type === "finished") {
    return (
      <>
        terminó
        {item.rating ? <Rating value={item.rating} /> : null}
      </>
    );
  }
  if (item.type === "reviewed") return <>ha reseñado</>;
  return (
    <>
      valoró
      {item.rating ? <Rating value={item.rating} /> : null}
    </>
  );
}

function Rating({ value }: { value: number }) {
  return (
    <span className="ml-1.5 inline-flex items-center gap-0.5 align-middle text-xs text-muted-foreground">
      <Star className="size-3.5 fill-primary text-primary" aria-hidden />
      <span className="sr-only">con </span>
      {value}
    </span>
  );
}

function GoalRow({ item, goal }: { item: ActivityItem; goal: NonNullable<ActivityItem["goal"]> }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <Link href={`/u/${item.user.username}`} aria-label={`Perfil de ${item.user.name}`} className="shrink-0">
        <Avatar name={item.user.name} image={item.user.image} size={40} />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="text-pretty leading-snug">
          <Link href={`/u/${item.user.username}`} className="font-semibold">
            {item.user.name}
          </Link>{" "}
          ha cumplido su reto de {goal.target} {goal.target === 1 ? "libro" : "libros"} de {goal.year}
        </p>
        <RelativeTime iso={item.createdAt} className="text-sm text-muted-foreground" />
      </div>
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-primary" aria-hidden>
        <Trophy className="size-5" />
      </span>
    </li>
  );
}

function Row({ item }: { item: ActivityItem }) {
  if (item.type === "goal-completed") return item.goal ? <GoalRow item={item} goal={item.goal} /> : null;
  if (!item.book) return null;
  const book = item.book;
  return (
    <li className="flex items-center gap-3 py-3">
      <Link href={`/u/${item.user.username}`} aria-label={`Perfil de ${item.user.name}`} className="shrink-0">
        <Avatar name={item.user.name} image={item.user.image} size={40} />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="text-pretty leading-snug">
          <Link href={`/u/${item.user.username}`} className="font-semibold">
            {item.user.name}
          </Link>{" "}
          <Verb item={item} />{" "}
          <Link href={`/libro/${book.publicId}`} className="font-medium italic">
            {book.title}
          </Link>
        </p>
        {item.excerpt ? (
          <Link
            href={`/libro/${book.publicId}`}
            className="mt-1 line-clamp-2 block text-pretty break-words text-sm leading-snug text-muted-foreground"
          >
            «{item.excerpt}»
          </Link>
        ) : null}
        <RelativeTime iso={item.createdAt} className="text-sm text-muted-foreground" />
      </div>
      <Link href={`/libro/${book.publicId}`} aria-label={book.title} className="shrink-0 active:opacity-80">
        <BookCover title={book.title} author={book.author} coverUrl={book.coverUrl} className="w-11" />
      </Link>
    </li>
  );
}

/** Actividad de amigos: la primera página llega del servidor y «Cargar más» pide las siguientes. */
export function ActivityFeed({ initial }: { initial: ActivityPage }) {
  // Lo cargado con «Cargar más», aparte de la primera página: así los datos nuevos que llegan
  // del servidor al refrescar (actividad nueva de un amigo) no quedan ocultos por una copia vieja.
  const [more, setMore] = useState<{ items: ActivityItem[]; cursor: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Si la primera página cambia (llegó actividad nueva o se borró alguna), lo cargado detrás
  // podría solaparse o dejar huecos: se descarta y «Cargar más» vuelve a pedir desde el final.
  const signature = initial.items.map((item) => item.id).join(",");
  const [seen, setSeen] = useState(signature);
  if (seen !== signature) {
    setSeen(signature);
    setMore(null);
  }

  const items = more
    ? [...initial.items, ...more.items.filter((item) => !initial.items.some((first) => first.id === item.id))]
    : initial.items;
  const cursor = more ? more.cursor : initial.nextCursor;

  async function loadMore() {
    if (!cursor || loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/activity?${new URLSearchParams({ cursor })}`);
      if (!response.ok) throw new Error();
      const page = (await response.json()) as ActivityPage;
      setMore((current) => ({
        items: [...(current?.items ?? []), ...page.items.filter((item) => !current?.items.some((c) => c.id === item.id))],
        cursor: page.nextCursor,
      }));
    } catch {
      setError("No hemos podido cargar más actividad.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <ul className="divide-y divide-border">
        {items.map((item) => (
          <Row key={item.id} item={item} />
        ))}
      </ul>
      {error ? (
        <p role="alert" className="pt-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {cursor ? (
        <div className="flex justify-center pt-3">
          <Button variant="outline" size="sm" onClick={loadMore} disabled={loading}>
            {loading ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Cargar más
          </Button>
        </div>
      ) : null}
    </>
  );
}
