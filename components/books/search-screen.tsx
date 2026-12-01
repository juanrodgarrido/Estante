"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { AlertCircle, BookX, Loader2, ScanBarcode, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/empty-state";
import { rememberBookPreviews } from "@/lib/book-preview";
import type { BookSearchItem, BookSearchPage } from "@/types/book";
import { SearchResultRow, SearchResultSkeleton } from "./search-result-row";

// El escáner (y el lector de códigos de barras que carga) solo se descarga al abrirlo.
const IsbnScanner = dynamic(() => import("./isbn-scanner").then((module) => module.IsbnScanner), { ssr: false });

const DEBOUNCE_MS = 350;
const MIN_LENGTH = 2;

type Status = "idle" | "loading" | "done" | "error";

async function fetchPage(query: string, page: number, signal: AbortSignal): Promise<BookSearchPage> {
  const response = await fetch(`/api/books/search?${new URLSearchParams({ q: query, page: String(page) })}`, {
    signal,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "No hemos podido buscar libros.");
  }
  const result = (await response.json()) as BookSearchPage;
  rememberBookPreviews(result.items);
  return result;
}

type Outcome = {
  key: string;
  items: BookSearchItem[];
  hasMore: boolean;
  page: number;
  error?: string;
};

export function SearchScreen() {
  const initialQuery = useSearchParams().get("q") ?? "";
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery.trim());
  const [retry, setRetry] = useState(0);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  // El estado se deriva: sin resultado para la búsqueda actual significa "cargando".
  const key = `${query}|${retry}`;
  const searching = query.length >= MIN_LENGTH;
  const current = outcome?.key === key ? outcome : null;
  const status: Status = !searching ? "idle" : !current ? "loading" : current.error ? "error" : "done";
  const items = current?.items ?? [];
  const hasMore = current?.hasMore ?? false;
  const errorMessage = current?.error ?? "";

  // Debounce del texto escrito
  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input]);

  // Como en las apps nativas: al arrastrar la lista con el teclado abierto, el teclado se cierra.
  // Solo cuenta un arrastre vertical claro (más de 16 px) que no empiece en el campo, para que un
  // toque o un roce no lo cierren.
  useEffect(() => {
    const SCROLL_THRESHOLD = 16;
    let startY: number | null = null;
    const onStart = (event: TouchEvent) => {
      const field = inputRef.current;
      const onField = field && event.target instanceof Node && field.parentElement?.contains(event.target);
      startY = field && document.activeElement === field && !onField && event.touches.length === 1 ? event.touches[0].clientY : null;
    };
    const onMove = (event: TouchEvent) => {
      if (startY === null) return;
      if (Math.abs(event.touches[0].clientY - startY) < SCROLL_THRESHOLD) return;
      startY = null;
      inputRef.current?.blur();
    };
    const onEnd = () => {
      startY = null;
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  // Mantiene ?q= para que "volver" desde la ficha conserve la búsqueda
  useEffect(() => {
    const url = query ? `/buscar?${new URLSearchParams({ q: query })}` : "/buscar";
    window.history.replaceState(window.history.state, "", url);
  }, [query]);

  // Búsqueda nueva (primera página); cancela la anterior
  useEffect(() => {
    if (query.length < MIN_LENGTH) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    fetchPage(query, 0, controller.signal)
      .then((result) => setOutcome({ key, items: result.items, hasMore: result.hasMore, page: 0 }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : "No hemos podido buscar libros.";
        setOutcome({ key, items: [], hasMore: false, page: 0, error: message });
      });
    return () => controller.abort();
  }, [query, key]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (loadingMore || !current || !hasMore || !controller || controller.signal.aborted) return;
    setLoadingMore(true);
    try {
      const result = await fetchPage(query, current.page + 1, controller.signal);
      // Una edición ya mostrada en otra página no se repite (mismo id o mismo grupo de ediciones).
      const known = new Set(current.items.flatMap((item) => [item.id, item.editionKey ?? item.id]));
      setOutcome({
        key,
        items: [...current.items, ...result.items.filter((item) => !known.has(item.id) && !known.has(item.editionKey ?? item.id))],
        hasMore: result.hasMore,
        page: current.page + 1,
      });
    } catch {
      // Se mantiene «Cargar más» para poder reintentar
    } finally {
      setLoadingMore(false);
    }
  }

  // Scroll infinito: al acercarse el final de la lista se carga la siguiente página
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  });

  return (
    <div className="flex flex-1 flex-col">
      <div className="sticky top-[calc(var(--safe-top)+var(--header-h))] z-20 bg-background/85 px-gutter pb-3 backdrop-blur-xl">
        <div className="flex items-center gap-2">
        <form role="search" onSubmit={(event) => { event.preventDefault(); setQuery(input.trim()); }} className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            type="search"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="Título, autor o ISBN"
            aria-label="Buscar libros"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            className={`pl-11 [&::-webkit-search-cancel-button]:hidden ${input ? "pr-11" : "pr-3"}`}
          />
          {input ? (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              onClick={() => setInput("")}
              className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground active:bg-muted"
            >
              <X className="size-5" aria-hidden />
            </button>
          ) : null}
        </form>
        <Button
          type="button"
          variant="outline"
          onClick={() => setScanning(true)}
          aria-label="Escanear código de barras"
          className="h-12 shrink-0 gap-1.5 px-3 text-sm"
        >
          <ScanBarcode className="size-5" aria-hidden />
          Escanear
        </Button>
        </div>
      </div>

      {scanning ? (
        <IsbnScanner
          onClose={() => setScanning(false)}
          onTextSearch={() => {
            setScanning(false);
            inputRef.current?.focus();
          }}
        />
      ) : null}

      {status === "idle" ? (
        <EmptyState
          icon={Search}
          title="Encuentra tu próxima lectura"
          description="Busca por título, autor o ISBN y añade libros a tu estantería."
        />
      ) : null}

      {status === "loading" ? <SearchResultSkeleton /> : null}

      {status === "error" ? (
        <EmptyState
          icon={AlertCircle}
          title="No hemos podido buscar"
          description={errorMessage}
          className="gap-0"
        />
      ) : null}
      {status === "error" ? (
        <div className="flex justify-center">
          <Button onClick={() => setRetry((count) => count + 1)}>Reintentar</Button>
        </div>
      ) : null}

      {status === "done" && items.length === 0 ? (
        <EmptyState
          icon={BookX}
          title="Sin resultados"
          description={`No hemos encontrado nada para «${query}». Prueba con otro título o con el nombre del autor.`}
        />
      ) : null}

      {status === "done" && items.length > 0 ? (
        <>
          <ul aria-live="polite">
            {items.map((book) => (
              <SearchResultRow key={book.id} book={book} />
            ))}
          </ul>
          {hasMore ? (
            <div ref={sentinelRef} className="flex justify-center px-gutter py-6">
              <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {loadingMore ? "Cargando…" : "Cargar más"}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
