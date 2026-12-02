// Auto-actualización desde GitHub Releases (plugin updater de Tauri).
//
// Solo en la app instalada: en desarrollo (`vite`/`tauri dev`) o en el navegador
// no hay manifiesto que consultar.

export const UPDATE_FIRST_CHECK_MS = 8_000;
export const UPDATE_RECHECK_MS = 6 * 60 * 60 * 1000;

export function canAutoUpdate(): boolean {
  return (
    import.meta.env.PROD &&
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

/** Porcentaje entero 0-100, o null si el servidor no informa el tamaño. */
export function downloadPercent(downloaded: number, total: number | undefined): number | null {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.floor((downloaded / total) * 100)));
}
