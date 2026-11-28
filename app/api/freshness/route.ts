import { NextResponse } from "next/server";
import { getOptionalUser } from "@/server/auth";
import { socialVersion } from "@/server/screens/freshness";

/** Huella de lo que cambian mis amigos: `KeepFresh` la compara antes de refrescar la pantalla. */
export async function GET() {
  const user = await getOptionalUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión." }, { status: 401 });
  try {
    return NextResponse.json({ version: await socialVersion(user.id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/freshness", error);
    return NextResponse.json({ error: "No hemos podido comprobar los cambios." }, { status: 500 });
  }
}
