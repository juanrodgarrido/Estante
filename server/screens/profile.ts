import "server-only";
import { getPrivateSessionUser } from "@/server/auth";
import { countPendingIncoming } from "@/server/friends/repository";
import { getGoalProgress, listPastGoals } from "@/server/goals/repository";
import { getProfileStats } from "@/server/profile/repository";
import { listShelf } from "@/server/shelf/repository";

// Cargadores de Perfil, privados como los de `server/screens/home.ts`.

export async function loadProfile() {
  "use cache: private";
  const user = await getPrivateSessionUser();
  const [entries, stats, goal, pastGoals] = await Promise.all([
    listShelf(user.id),
    getProfileStats(user.id),
    getGoalProgress(user.id),
    listPastGoals(user.id),
  ]);
  return { user, entries, stats, goal, pastGoals };
}

export async function loadPendingRequests() {
  "use cache: private";
  const user = await getPrivateSessionUser();
  return countPendingIncoming(user.id);
}