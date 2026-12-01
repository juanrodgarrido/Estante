/** Palabras gramaticales del español (artículos, preposiciones, conjunciones…). */
export const SPANISH_STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "y", "e", "o", "en", "con",
  "por", "para", "que", "al", "se", "su", "sus", "mi", "no", "es", "lo", "sobre", "entre", "sin",
  "hacia", "desde", "como",
]);

const ENGLISH_STOPWORDS = new Set([
  "the", "and", "of", "to", "is", "was", "with", "for", "that", "his", "her", "he", "she", "they",
  "from", "who", "which", "their", "this", "are", "has", "have", "an", "by", "it", "as",
]);

/**
 * Idioma de un texto, solo entre español e inglés: cuenta palabras gramaticales de
 * cada uno y exige que una gane con claridad. `undefined` si no está claro o es otro
 * idioma.
 */
export function guessTextLanguage(text: string): "es" | "en" | undefined {
  const words = text.toLowerCase().split(/[^a-záéíóúüñ]+/).filter(Boolean);
  let es = 0;
  let en = 0;
  for (const word of words) {
    if (SPANISH_STOPWORDS.has(word) && !ENGLISH_STOPWORDS.has(word)) es++;
    else if (ENGLISH_STOPWORDS.has(word) && !SPANISH_STOPWORDS.has(word)) en++;
  }
  if (es + en < 3) return undefined;
  if (es >= en * 2) return "es";
  if (en >= es * 2) return "en";
  return undefined;
}

/** Heurística barata: ñ, tildes, signos ¿¡ o palabras gramaticales del español. */
export function isSpanishQuery(query: string): boolean {
  if (/[ñáéíóúü¿¡]/i.test(query)) return true;
  const words = query.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.some((word) => SPANISH_STOPWORDS.has(word));
}
