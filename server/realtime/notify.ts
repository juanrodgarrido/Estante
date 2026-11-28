import "server-only";
import { after } from "next/server";
import { listFriendIds } from "@/server/friends/repository";
import { publish, userChannel } from "./pusher";

/** Evento sin datos: quien lo recibe refresca su pantalla (`KeepFresh`). Mismo nombre que en `lib/pusher-client.ts`. */
export const SOCIAL_CHANGED = "social-changed";

/** Pusher acepta hasta 10 eventos por lote. */
const BATCH = 10;

async function notifyUsers(userIds: string[]) {
  for (let i = 0; i < userIds.length; i += BATCH) {
    await publish(userIds.slice(i, i + BATCH).map((id) => ({ channel: userChannel(id), event: SOCIAL_CHANGED, data: {} })));
  }
}

/**
 * Tras responder a la acción, avisa por Pusher a `userIds` (y, con `friendsOf`, a todos los
 * amigos de esa persona) de que algo suyo ha cambiado. Nunca falla la acción.
 */
export function notifySocialChange({ userIds = [], friendsOf }: { userIds?: string[]; friendsOf?: string }) {
  after(async () => {
    try {
      const friends = friendsOf ? (await listFriendIds(friendsOf)).map((id) => id.toHexString()) : [];
      await notifyUsers([...new Set([...userIds, ...friends])]);
    } catch (error) {
      console.error("notifySocialChange", error);
    }
  });
}
