export interface StarterChip {
  id: string;
  label: string;
  query: string;
}

export const STARTER_CHIPS: readonly StarterChip[] = [
  { id: "lofi", label: "Lo-Fi Estudio", query: "lofi hip hop study beats" },
  { id: "hits", label: "Éxitos", query: "top hits musica" },
  { id: "piano", label: "Piano Focus", query: "piano instrumental focus" },
  { id: "chill", label: "Chill Nocturno", query: "chill late night music" },
];

export const TRAY_HINT_STORAGE_KEY = "cadence_tray_hint_seen";

/** Devuelve `true` si aún no se mostró el aviso de ocultar en bandeja. */
export function shouldShowTrayHint(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  if (!storage) return false;
  try {
    return !storage.getItem(TRAY_HINT_STORAGE_KEY);
  } catch {
    return false;
  }
}

/** Registra que la persona usuaria ya vio el diálogo de la bandeja. */
export function markTrayHintSeen(
  storage?: Pick<Storage, "setItem"> | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(TRAY_HINT_STORAGE_KEY, "1");
  } catch {
    // Ignorar errores de cuota o almacenamiento privado.
  }
}

/** Etiqueta visible del atajo principal según el sistema operativo. */
export function formatCommandShortcut(isMac: boolean): string {
  return isMac ? "⌘K" : "Ctrl+K";
}

export type ImmersiveCompactTab = "cover" | "lyrics";

/** Determina qué paneles se muestran en el modo inmersivo según el ancho. */
export function resolveImmersivePanels(
  viewportWidth: number,
  activeTab: ImmersiveCompactTab,
): { isCompact: boolean; showCover: boolean; showLyrics: boolean } {
  const isCompact = viewportWidth < 768;
  if (!isCompact) {
    return { isCompact: false, showCover: true, showLyrics: true };
  }
  return {
    isCompact: true,
    showCover: activeTab === "cover",
    showLyrics: activeTab === "lyrics",
  };
}

export const LOW_POWER_STORAGE_KEY = "cadence_low_power";

/** Lee la preferencia de modo ligero visual desde almacenamiento local. */
export function readLowPowerMode(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(LOW_POWER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Persiste el estado del modo ligero visual. */
export function saveLowPowerMode(
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(LOW_POWER_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignorar errores de almacenamiento.
  }
}
