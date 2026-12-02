import { useCallback, useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { Download, Loader2, X } from "lucide-react";
import {
  UPDATE_FIRST_CHECK_MS,
  UPDATE_RECHECK_MS,
  canAutoUpdate,
  downloadPercent,
} from "@/lib/updater";

type Phase =
  | { kind: "idle" }
  | { kind: "available"; update: Update }
  | { kind: "downloading"; update: Update; percent: number | null }
  | { kind: "error"; update: Update; message: string };

/**
 * Aviso discreto de nueva versión. Busca en segundo plano y nunca instala sin
 * que el usuario pulse "Actualizar". En Windows el instalador (modo pasivo)
 * cierra y vuelve a abrir Cadence.
 */
export function UpdateNotice() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const dismissedVersion = useRef<string | null>(null);
  const busy = useRef(false);

  const runCheck = useCallback(async () => {
    if (busy.current) return;
    try {
      const update = await check();
      if (!update || update.version === dismissedVersion.current) return;
      setPhase((prev) => (prev.kind === "idle" ? { kind: "available", update } : prev));
    } catch (err) {
      // Sin red o sin release publicada: se reintenta en el próximo ciclo.
      console.warn("No se pudo buscar actualizaciones:", err);
    }
  }, []);

  useEffect(() => {
    if (!canAutoUpdate()) return;
    const first = window.setTimeout(runCheck, UPDATE_FIRST_CHECK_MS);
    const every = window.setInterval(runCheck, UPDATE_RECHECK_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [runCheck]);

  async function install(update: Update) {
    busy.current = true;
    let total: number | undefined;
    let downloaded = 0;
    setPhase({ kind: "downloading", update, percent: null });
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          setPhase({ kind: "downloading", update, percent: downloadPercent(downloaded, total) });
        }
      });
      await relaunch();
    } catch (err) {
      busy.current = false;
      setPhase({ kind: "error", update, message: String(err) });
    }
  }

  if (phase.kind === "idle") return null;

  const { update } = phase;
  const dismiss = () => {
    dismissedVersion.current = update.version;
    setPhase({ kind: "idle" });
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-12 inset-x-3 mx-auto max-w-[360px] z-40 flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-neutral-900/95 border border-teal-400/30 text-white shadow-2xl backdrop-blur-2xl animate-in fade-in slide-in-from-top-2 duration-150"
    >
      {phase.kind === "downloading" ? (
        <Loader2 className="size-4 text-teal-300 shrink-0 animate-spin" />
      ) : (
        <Download className="size-4 text-teal-300 shrink-0" />
      )}
      <span className="text-xs font-medium flex-1 min-w-0">
        {phase.kind === "available" && <>Cadence {update.version} está disponible</>}
        {phase.kind === "downloading" &&
          (phase.percent === null ? "Descargando actualización…" : `Descargando… ${phase.percent}%`)}
        {phase.kind === "error" && (
          <span title={phase.message}>No se pudo actualizar. Inténtalo más tarde.</span>
        )}
      </span>

      {phase.kind !== "downloading" && (
        <>
          <button
            type="button"
            onClick={() => install(update)}
            className="px-2.5 py-1 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 text-teal-200 border border-teal-400/30 text-[11px] font-semibold transition-all cursor-pointer shrink-0 active:scale-95"
          >
            {phase.kind === "error" ? "Reintentar" : "Actualizar"}
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="p-1 rounded-full text-white/60 hover:text-white transition-colors"
            aria-label="Recordármelo más tarde"
            title="Más tarde"
          >
            <X className="size-3.5" />
          </button>
        </>
      )}
    </div>
  );
}

export default UpdateNotice;
