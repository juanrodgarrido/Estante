import { useSyncExternalStore } from "react";
import type { BookSearchItem } from "@/types/book";

// Lo que ya se sabe de cada libro por los resultados de búsqueda, solo en la memoria
// del navegador: la ficha lo enseña mientras llegan sus datos.
const previews = new Map<string, BookSearchItem>();

export function rememberBookPreviews(items: BookSearchItem[]): void {
  for (const item of items) previews.set(item.id, item);
}

// Se guardan antes de poder tocar el resultado, así que no hace falta avisar de cambios.
const subscribe = () => () => {};

export function useBookPreview(id: string): BookSearchItem | undefined {
  return useSyncExternalStore(
    subscribe,
    () => previews.get(id),
    () => undefined,
  );
}
