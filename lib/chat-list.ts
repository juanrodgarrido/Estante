import type { ConversationListItem } from "@/types/chat";

/**
 * Huella corta de la lista de conversaciones (orden, último mensaje y no leído de cada una).
 * Si no cambia, no hace falta pedir la pantalla otra vez (`LiveRefresh`).
 */
export function conversationListVersion(items: ConversationListItem[]): string {
  // FNV-1a de 32 bits: basta para detectar cambios, no es criptográfico.
  let hash = 0x811c9dc5;
  for (const item of items) {
    const part = `${item.id}:${item.lastMessage.createdAt}:${item.unread ? 1 : 0}|`;
    for (let i = 0; i < part.length; i++) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return `${items.length}-${(hash >>> 0).toString(36)}`;
}
