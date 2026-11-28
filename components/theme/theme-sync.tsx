"use client";

import { useLayoutEffect } from "react";

/**
 * En desarrollo, Strict Mode reinicia los atributos de `<html>` y borra `data-theme`; esto lo
 * vuelve a aplicar antes del pintado. En producción no hace nada visible.
 */
export function ThemeSync() {
  useLayoutEffect(() => {
    const theme = window.__estanteTheme;
    theme?.set(theme.get());
  }, []);
  return null;
}
