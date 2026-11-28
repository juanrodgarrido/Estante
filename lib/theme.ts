export type ThemePref = "system" | "light" | "dark";

export const THEME_STORAGE_KEY = "estante-tema";
export const THEME_EVENT = "estante:theme";
/** Color de la barra de estado / del navegador en cada tema (los de la Sesión 1). */
export const THEME_COLORS = { light: "#f8f2e4", dark: "#1d140d" } as const;

declare global {
  interface Window {
    __estanteTheme?: {
      get: () => ThemePref;
      set: (pref: ThemePref) => void;
    };
  }
}

/**
 * Script síncrono para el `<head>`: aplica el tema antes del primer pintado, mantiene
 * `<meta name="theme-color">`, sigue al sistema en tiempo real si la preferencia es «system» y
 * expone `window.__estanteTheme` para la interfaz. `data-theme` lleva siempre el tema efectivo.
 */
export const themeScript = `(function(){var K=${JSON.stringify(THEME_STORAGE_KEY)},E=${JSON.stringify(THEME_EVENT)},C=${JSON.stringify(THEME_COLORS)},d=document.documentElement,q=window.matchMedia("(prefers-color-scheme: dark)");
function get(){try{var v=localStorage.getItem(K);return v==="light"||v==="dark"?v:"system"}catch(e){return"system"}}
function apply(){var p=get(),t=p==="system"?(q.matches?"dark":"light"):p;d.setAttribute("data-theme",t);var o=document.querySelectorAll('meta[name="theme-color"]'),i;for(i=0;i<o.length;i++)if(o[i].getAttribute("content")===C[t]&&o.length===1)return;for(i=0;i<o.length;i++)o[i].parentNode.removeChild(o[i]);var m=document.createElement("meta");m.setAttribute("name","theme-color");m.setAttribute("content",C[t]);document.head.appendChild(m)}
function emit(){window.dispatchEvent(new Event(E))}
function set(p){try{if(p==="system")localStorage.removeItem(K);else localStorage.setItem(K,p)}catch(e){}apply();emit()}
window.__estanteTheme={get:get,set:set};
apply();
var f=function(){apply();emit()};
if(q.addEventListener)q.addEventListener("change",f);else if(q.addListener)q.addListener(f);
window.addEventListener("storage",function(e){if(e.key===K||e.key===null)f()});
})();`;
