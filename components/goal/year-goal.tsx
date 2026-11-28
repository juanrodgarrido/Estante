import { loadYearGoal } from "@/server/screens/home";
import { GoalCard } from "./goal-card";

/** Inicio: tarjeta del reto anual (o invitación a fijarlo). */
export async function YearGoal() {
  const { year, goal } = await loadYearGoal();
  return <GoalCard year={year} goal={goal} />;
}

export function YearGoalSkeleton() {
  return (
    <div aria-hidden className="animate-pulse px-gutter pb-6">
      <div className="h-24 rounded-xl bg-muted" />
    </div>
  );
}
