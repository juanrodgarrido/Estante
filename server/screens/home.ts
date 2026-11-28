import "server-only";
import { paceDelta } from "@/lib/goal";
import { getPrivateSessionUser } from "@/server/auth";
import { listFriendActivity } from "@/server/activity/repository";
import { getGoalProgress } from "@/server/goals/repository";
import { countShelf, listShelf } from "@/server/shelf/repository";

// Cargadores de Inicio con `"use cache: private"`: el resultado vive solo en la memoria del
// navegador (por sesión, perfil `default`, 5 min de `stale`), así que entra en el App Shell que
// precarga la barra. Cada uno resuelve el usuario de la sesión: nunca reciben un id de fuera.

const ROW_LIMIT = 12;

export async function loadYearGoal() {
  "use cache: private";
  const user = await getPrivateSessionUser();
  const progress = await getGoalProgress(user.id);
  const now = new Date();
  return {
    year: progress?.year ?? now.getUTCFullYear(),
    goal: progress
      ? { target: progress.target, read: progress.read, delta: paceDelta(progress.read, progress.target, now) }
      : null,
  };
}

export async function loadReadingNow() {
  "use cache: private";
  const user = await getPrivateSessionUser();
  const [counts, reading, want, read] = await Promise.all([
    countShelf(user.id),
    listShelf(user.id, "reading"),
    listShelf(user.id, "want", ROW_LIMIT),
    listShelf(user.id, "read", ROW_LIMIT),
  ]);
  return { counts, reading, want, read };
}

export async function loadFriendActivity() {
  "use cache: private";
  const user = await getPrivateSessionUser();
  return listFriendActivity(user.id);
}
