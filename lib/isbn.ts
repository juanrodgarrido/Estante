/** Utilidades de ISBN sin dependencias; las usan el escáner (cliente) y la API (servidor). */

export type ParsedIsbn = { isbn13: string; isbn10?: string };

export type IsbnProblem = "format" | "checksum";

/** Quita guiones y espacios y pone la X final en mayúscula. */
export function cleanIsbn(raw: string): string {
  return raw.replace(/[\s-]/g, "").toUpperCase();
}

export function isValidIsbn10(code: string): boolean {
  if (!/^\d{9}[\dX]$/.test(code)) return false;
  const sum = [...code].reduce((total, char, index) => total + (char === "X" ? 10 : Number(char)) * (10 - index), 0);
  return sum % 11 === 0;
}

export function isValidIsbn13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  const sum = [...code].reduce((total, char, index) => total + Number(char) * (index % 2 === 0 ? 1 : 3), 0);
  return sum % 10 === 0;
}

function isbn13CheckDigit(first12: string): string {
  const sum = [...first12].reduce((total, char, index) => total + Number(char) * (index % 2 === 0 ? 1 : 3), 0);
  return String((10 - (sum % 10)) % 10);
}

function isbn10CheckDigit(first9: string): string {
  const sum = [...first9].reduce((total, char, index) => total + Number(char) * (10 - index), 0);
  const digit = (11 - (sum % 11)) % 11;
  return digit === 10 ? "X" : String(digit);
}

/** ISBN-13 de un ISBN-10 ya validado. */
function toIsbn13(isbn10: string): string {
  const base = `978${isbn10.slice(0, 9)}`;
  return base + isbn13CheckDigit(base);
}

/** ISBN-10 de un ISBN-13 que empieza por 978 (el 979 no tiene equivalente). */
function toIsbn10(isbn13: string): string | undefined {
  if (!isbn13.startsWith("978")) return undefined;
  const base = isbn13.slice(3, 12);
  return base + isbn10CheckDigit(base);
}

/** Valida un ISBN-10 o ISBN-13 escrito por una persona. */
export function checkIsbn(raw: string): { ok: true; value: ParsedIsbn } | { ok: false; problem: IsbnProblem } {
  const code = cleanIsbn(raw);
  if (/^\d{13}$/.test(code)) {
    if (!isValidIsbn13(code) || !/^97[89]/.test(code)) return { ok: false, problem: "checksum" };
    return { ok: true, value: { isbn13: code, isbn10: toIsbn10(code) } };
  }
  if (/^\d{9}[\dX]$/.test(code)) {
    if (!isValidIsbn10(code)) return { ok: false, problem: "checksum" };
    return { ok: true, value: { isbn13: toIsbn13(code), isbn10: code } };
  }
  return { ok: false, problem: "format" };
}

export function parseIsbn(raw: string): ParsedIsbn | null {
  const result = checkIsbn(raw);
  return result.ok ? result.value : null;
}

export const ISBN_MESSAGES: Record<IsbnProblem, string> = {
  format: "Un ISBN tiene 10 o 13 dígitos.",
  checksum: "Revisa el ISBN: el dígito de control no cuadra.",
};

/** EAN-13 de un libro: ISBN-13 (978 o 979) con el dígito de control correcto. */
export function isBookEan(code: string): boolean {
  return /^97[89]\d{10}$/.test(code) && isValidIsbn13(code);
}
