/** Mínimo de campos de KeyboardEvent que necesitamos (facilita los tests). */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * Atajos del motor web (WebView2 en Windows, WebKitGTK en Linux) que no deben
 * llegar al navegador embebido: recargar reinicia la interfaz mientras mpv
 * sigue sonando, y imprimir/buscar/guardar/navegar no aplican en la app.
 */
export function isBrowserAccelerator(e: KeyLike): boolean {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const primary = e.ctrlKey || e.metaKey;

  // Recargar, imprimir, buscar, guardar, ver código, siguiente coincidencia.
  if (primary && !e.altKey && ["r", "p", "f", "s", "u", "g"].includes(key)) return true;
  // F5 recargar, F3 buscar siguiente, F7 navegación con cursor.
  if (["F5", "F3", "F7"].includes(key)) return true;
  // Alt+←/→ y las teclas Atrás/Adelante navegan el historial.
  if (e.altKey && (key === "ArrowLeft" || key === "ArrowRight")) return true;
  if (key === "BrowserBack" || key === "BrowserForward" || key === "BrowserRefresh") return true;
  return false;
}
