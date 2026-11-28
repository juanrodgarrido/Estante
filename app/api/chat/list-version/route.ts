import { NextResponse } from "next/server";
import { conversationListVersion } from "@/lib/chat-list";
import { getOptionalUser } from "@/server/auth";
import { listConversations } from "@/server/chat/repository";

/** Huella de mi lista de conversaciones: el cliente la compara antes de refrescar la pantalla. */
export async function GET() {
  const user = await getOptionalUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión." }, { status: 401 });
  try {
    const version = conversationListVersion(await listConversations(user.id));
    return NextResponse.json({ version }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/chat/list-version", error);
    return NextResponse.json({ error: "No hemos podido leer las conversaciones." }, { status: 500 });
  }
}
