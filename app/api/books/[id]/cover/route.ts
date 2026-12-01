import { NextResponse, type NextRequest } from "next/server";
import { bookIdSchema } from "@/lib/validation/books";
import { allowRequest } from "@/lib/rate-limit";
import { getOptionalUser } from "@/server/auth";
import { getStoredCoverUrl } from "@/server/books/repository";

/** Portada guardada de un libro: la ficha la consulta mientras se busca por detrás. Solo lee `books`. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getOptionalUser();
  if (!user) {
    return NextResponse.json({ error: "Inicia sesión para ver el libro." }, { status: 401 });
  }

  if (!(await allowRequest(`book-cover:${user.id}`, 60, 60))) {
    return NextResponse.json({ error: "Demasiadas peticiones. Espera un momento." }, { status: 429 });
  }

  const parsed = bookIdSchema.safeParse((await params).id);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Libro no válido" }, { status: 400 });
  }

  try {
    return NextResponse.json({ coverUrl: await getStoredCoverUrl(parsed.data) });
  } catch (error) {
    console.error("Portada: no se ha podido leer", error);
    return NextResponse.json({ error: "No hemos podido leer la portada." }, { status: 502 });
  }
}
