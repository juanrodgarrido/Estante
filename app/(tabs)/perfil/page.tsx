import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Library, Settings } from "lucide-react";
import { ScreenHeader } from "@/components/app-shell/screen-header";
import { EmptyState } from "@/components/empty-state";
import { FriendsLink, FriendsLinkFallback } from "@/components/friends/friends-link";
import { GoalSummary, PastGoals } from "@/components/goal/goal-summary";
import { ProfileHeader } from "@/components/profile/profile-header";
import { ProfileStatsGrid } from "@/components/profile/profile-stats";
import { ShelfTabs } from "@/components/shelf/shelf-tabs";
import { FreshnessStamp } from "@/components/app-shell/freshness-stamp";
import { ProfileSkeleton } from "@/components/ui/skeletons";
import { loadProfile } from "@/server/screens/profile";
import type { ShelfEntry, ShelfStatus } from "@/types/shelf";

export const metadata: Metadata = { title: "Perfil" };

const iconLink =
  "flex size-11 items-center justify-center rounded-full transition-colors hover:bg-muted active:scale-95";

const TAB_PARAM: Record<string, ShelfStatus> = { leyendo: "reading", pendientes: "want", leidos: "read" };

type SearchParams = Promise<{ estante?: string | string[] }>;

/** Solo esta parte depende de `?estante=`: el resto del perfil entra en el App Shell precargado. */
async function ShelfTabsFromParams({ entries, searchParams }: { entries: ShelfEntry[]; searchParams: SearchParams }) {
  const { estante } = await searchParams;
  const initialTab = (typeof estante === "string" && TAB_PARAM[estante]) || "reading";
  return <ShelfTabs key={initialTab} entries={entries} initialTab={initialTab} />;
}

async function Profile({ searchParams }: { searchParams: SearchParams }) {
  const { user, entries, stats, goal, pastGoals } = await loadProfile();
  return (
    <>
      <ProfileHeader user={user} />
      <ProfileStatsGrid stats={stats} />
      {goal ? <GoalSummary goal={goal} /> : null}
      {entries.length === 0 ? (
        <EmptyState
          icon={Library}
          title="Tu estantería está vacía"
          description="Aquí verás tus libros leídos, los que estás leyendo y los pendientes."
          action={{ href: "/buscar", label: "Añadir mi primer libro" }}
        />
      ) : (
        <Suspense fallback={<ShelfTabs key="reading" entries={entries} initialTab="reading" />}>
          <ShelfTabsFromParams entries={entries} searchParams={searchParams} />
        </Suspense>
      )}
      <PastGoals goals={pastGoals} />
    </>
  );
}

export default function PerfilPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <FreshnessStamp />
      <ScreenHeader
        title="Perfil"
        action={
          <>
            <Suspense fallback={<FriendsLinkFallback />}>
              <FriendsLink />
            </Suspense>
            <Link href="/ajustes" aria-label="Ajustes" className={iconLink}>
              <Settings className="size-5" aria-hidden />
            </Link>
          </>
        }
      />
      <Suspense fallback={<ProfileSkeleton />}>
        <Profile searchParams={searchParams} />
      </Suspense>
    </>
  );
}
