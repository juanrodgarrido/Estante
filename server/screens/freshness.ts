import "server-only";
import type { Collection, Document } from "mongodb";
import { getActivities } from "@/server/activity/repository";
import { getPrivateSessionUser } from "@/server/auth";
import { countPendingIncoming, listFriendIds } from "@/server/friends/repository";
import { getReadingGoals } from "@/server/goals/repository";
import { getUserBooks } from "@/server/shelf/repository";

type Stamp = { count: number; last: number };

/** Cuántos documentos y el más reciente (por `field`). */
async function latest<T extends Document>(
  collection: Collection<T>,
  field: "updatedAt" | "createdAt",
  match: Record<string, unknown>,
): Promise<Stamp> {
  const [row] = await collection
    .aggregate<{ count: number; last: Date | null }>([
      { $match: match },
      { $group: { _id: null, count: { $sum: 1 }, last: { $max: `$${field}` } } },
    ])
    .toArray();
  return { count: row?.count ?? 0, last: row?.last?.getTime() ?? 0 };
}

/**
 * Huella de lo que pueden cambiar otras personas sin que yo haga nada: mis amistades, las
 * solicitudes recibidas y la estantería, reseñas, actividad y retos de mis amigos. Lo que cambio
 * yo no hace falta: mis acciones ya vacían la caché del cliente con `revalidatePath`.
 * No cubre los cambios de nombre, avatar o bio de un amigo (los recoge el refresco de 5 min).
 */
export async function socialVersion(me: string): Promise<string> {
  const friendIds = await listFriendIds(me);
  const inFriends = { userId: { $in: friendIds } };
  const [pending, shelf, activity, goals] = await Promise.all([
    countPendingIncoming(me),
    friendIds.length ? latest(await getUserBooks(), "updatedAt", inFriends) : null,
    friendIds.length ? latest(await getActivities(), "createdAt", inFriends) : null,
    friendIds.length ? latest(await getReadingGoals(), "updatedAt", inFriends) : null,
  ]);
  const friends = friendIds.map((id) => id.toHexString()).sort().join(",");
  const parts = [friends, pending, shelf?.count, shelf?.last, activity?.count, activity?.last, goals?.count, goals?.last];
  // FNV-1a de 32 bits: basta para detectar cambios.
  let hash = 0x811c9dc5;
  for (const char of parts.join("|")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Hora y huella del render, con la misma edad que los datos privados de ese render (para `KeepFresh`). */
export async function loadRenderStamp() {
  "use cache: private";
  const user = await getPrivateSessionUser();
  return { userId: user.id, renderedAt: Date.now(), version: await socialVersion(user.id) };
}
