import { Suspense } from "react";
import { loadRenderStamp } from "@/server/screens/freshness";
import { KeepFresh } from "./keep-fresh";

async function Stamp() {
  const { userId, renderedAt, version } = await loadRenderStamp();
  return <KeepFresh userId={userId} renderedAt={renderedAt} version={version} />;
}

/**
 * Pone al día por detrás la pantalla si algún amigo cambia algo: al instante mientras se ve
 * (aviso de Pusher) y al volver a ella (staleTimes + <Activity> la enseñan tal como se dejó).
 * Va en toda página con datos de servidor.
 */
export function FreshnessStamp() {
  return (
    <Suspense fallback={null}>
      <Stamp />
    </Suspense>
  );
}
