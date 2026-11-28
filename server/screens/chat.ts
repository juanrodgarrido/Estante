import "server-only";
import { conversationListVersion } from "@/lib/chat-list";
import { getPrivateSessionUser } from "@/server/auth";
import { listConversations } from "@/server/chat/repository";

/**
 * Lista de conversaciones (privada, en memoria del navegador; ver `server/screens/home.ts`).
 * `now` sale de aquí para que la hora de la lista no lea el reloj fuera de la caché: eso sacaría
 * la lista del App Shell precargado.
 */
export async function loadConversations() {
  "use cache: private";
  const me = await getPrivateSessionUser();
  const items = await listConversations(me.id);
  return { me: me.id, items, version: conversationListVersion(items), now: Date.now() };
}
