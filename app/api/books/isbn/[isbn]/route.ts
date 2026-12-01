import { NextResponse, type NextRequest } from "next/server";
import { isbnSchema } from "@/lib/validation/books";
import { allowRequest } from "@/lib/rate-limit";
import { getOptionalUser } from "@/server/auth";
import { lookupIsbn } from "@/server/books/isbn";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: NextRequest, { params }: RouteContext<"/api/books/isbn/[isbn]">) {
  const user = await getOptionalUser();
  if (!user) {
    return NextResponse.json({ error: "Inicia sesión para buscar libros." }, { status: 401, headers: NO_STORE });
  }

  if (!(await allowRequest(`book-isbn:${user.id}`, 20, 60))) {
    return NextResponse.json({ error: "Demasiadas búsquedas. Espera un momento." }, { status: 429, headers: NO_STORE });
  }

  const parsed = isbnSchema.safeParse((await params).isbn);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "ISBN no válido" },
      { status: 400, headers: NO_STORE },
    );
  }

  const result = await lookupIsbn(parsed.data);
  if (result.status === "found") {
    return NextResponse.json({ publicId: result.publicId }, { headers: NO_STORE });
  }
  if (result.status === "not-found") {
    return NextResponse.json({ error: "No hemos encontrado este ISBN" }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json(
    { error: "No hemos podido buscar el libro ahora mismo. Inténtalo de nuevo en un momento." },
    { status: 502, headers: NO_STORE },
  );
}
