import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getAuth, resetAuth } from "@/lib/auth";
import { resetMongoClient } from "@/lib/db";
import type { CurrentUser } from "@/types/user";

/** ¿El error, o alguna de sus causas, es "Topology is closed" del driver de MongoDB? */
function isTopologyClosed(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    if (current instanceof Error && current.name === "MongoTopologyClosedError") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function readSession(requestHeaders: Headers) {
  try {
    return await getAuth().api.getSession({ headers: requestHeaders });
  } catch (error) {
    if (!isTopologyClosed(error)) throw error;
    // La instancia guardó un cliente de MongoDB ya cerrado: se crea uno nuevo
    // (y con él la instancia de Better Auth que lo usa) y se reintenta una vez.
    console.error("Cliente de MongoDB cerrado: se recrea y se reintenta la sesión", error);
    resetMongoClient();
    resetAuth();
    return await getAuth().api.getSession({ headers: requestHeaders });
  }
}

async function readUser(): Promise<CurrentUser | null> {
  const session = await readSession(await headers());
  if (!session) return null;
  const { user } = session;
  return {
    id: user.id,
    name: user.name,
    username: (user as { username?: string | null }).username ?? "",
    email: user.email,
    image: user.image ?? null,
    bio: (user as { bio?: string | null }).bio ?? "",
  };
}

/**
 * Usuario de la sesión actual o `null`. Una sola lectura por petición.
 * `connection()`: la validación de la sesión lee el reloj (caducidad), así que se hace siempre en
 * la petición y nunca en el App Shell precargado (Next lo trataría como valor inestable).
 */
export const getOptionalUser = cache(async (): Promise<CurrentUser | null> => {
  await connection();
  return readUser();
});

/** Usuario de la sesión actual; sin sesión válida redirige a /login. */
export async function getCurrentUser(): Promise<CurrentUser> {
  const user = await getOptionalUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Como `getCurrentUser`, pero para los cargadores `"use cache: private"` de `server/screens/`:
 * la lectura (y su reloj) queda dentro de la caché privada, que solo vive en el navegador de esta
 * sesión. Una sola lectura por petición aunque la llamen varios cargadores. Las acciones y los
 * Route Handlers siguen usando `getCurrentUser`.
 */
export async function getPrivateSessionUser(): Promise<CurrentUser> {
  "use cache: private";
  const user = await readUser();
  if (!user) redirect("/login");
  return user;
}
