import { z } from "zod";
import { checkIsbn, ISBN_MESSAGES } from "@/lib/isbn";

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2, "Escribe al menos 2 caracteres").max(200, "Búsqueda demasiado larga"),
  page: z.coerce.number().int().min(0).max(19).default(0),
});

/** ISBN-10 o ISBN-13 (con o sin guiones) → `{ isbn13, isbn10? }` validado. */
export const isbnSchema = z.string().max(30, ISBN_MESSAGES.format).transform((value, context) => {
  const result = checkIsbn(value);
  if (!result.ok) {
    context.addIssue({ code: "custom", message: ISBN_MESSAGES[result.problem] });
    return z.NEVER;
  }
  return result.value;
});

export const bookIdSchema = z
  .string()
  .regex(/^(g-[\w-]{4,40}|ol-OL\d+W|[a-f0-9]{24})$/, "Identificador de libro no válido");
