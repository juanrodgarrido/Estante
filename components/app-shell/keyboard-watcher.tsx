"use client";

import { useEffect } from "react";

/** Mismo umbral que el chat (`use-visual-viewport.ts`): por debajo no es un teclado. */
const KEYBOARD_MIN_HEIGHT = 150;

function isTextField(element: Element | null) {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element instanceof HTMLTextAreaElement) return true;
  if (!(element instanceof HTMLInputElement)) return false;
  return !["button", "checkbox", "radio", "range", "file", "submit", "reset", "image", "color"].includes(element.type);
}

/**
 * Marca `data-keyboard-open` en `<html>` mientras el teclado en pantalla está abierto: el
 * viewport visual es bastante más bajo que la ventana **y** hay un campo de texto enfocado
 * (así un viewport encogido por otra causa no oculta la barra). El CSS esconde la barra
 * inferior con ese atributo. No pinta nada.
 */
export function KeyboardWatcher() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;

    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const open = window.innerHeight - viewport.height > KEYBOARD_MIN_HEIGHT && isTextField(document.activeElement);
        if (open) root.setAttribute("data-keyboard-open", "");
        else root.removeAttribute("data-keyboard-open");
      });
    };

    update();
    viewport.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      root.removeAttribute("data-keyboard-open");
    };
  }, []);

  return null;
}
