import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { addToQueue, type SearchResult } from "@/lib/tauri";

export function useDesktopWindow(handlePlay: (track: SearchResult) => void) {
  const [isWide, setIsWide] = useState(
    typeof window !== "undefined" ? window.innerWidth >= 768 : false
  );
  const [isMaximized, setIsMaximized] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const handlePlayRef = useRef(handlePlay);
  useLayoutEffect(() => {
    handlePlayRef.current = handlePlay;
  }, [handlePlay]);

  useEffect(() => {
    const handleResize = () => {
      setIsWide(window.innerWidth >= 768);
    };
    window.addEventListener("resize", handleResize);

    getCurrentWindow().isMaximized().then(setIsMaximized).catch(() => {});
    const unlistenPromise = getCurrentWindow().onResized(() => {
      getCurrentWindow().isMaximized().then(setIsMaximized).catch(() => {});
      setIsWide(window.innerWidth >= 768);
    });

    return () => {
      window.removeEventListener("resize", handleResize);
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    try {
      const max = await getCurrentWindow().isMaximized();
      if (max) {
        await getCurrentWindow().unmaximize();
        setIsMaximized(false);
      } else {
        await getCurrentWindow().maximize();
        setIsMaximized(true);
      }
    } catch (err) {
      console.error("Error toggle maximize:", err);
    }
  }, []);

  // Pausar animaciones en segundo plano para mínimo consumo de CPU/GPU
  useEffect(() => {
    const updateHiddenState = () => {
      const isHidden = document.hidden;
      document.documentElement.setAttribute(
        "data-window-hidden",
        isHidden ? "true" : "false",
      );
    };
    updateHiddenState();
    document.addEventListener("visibilitychange", updateHiddenState);
    window.addEventListener("blur", updateHiddenState);
    window.addEventListener("focus", updateHiddenState);
    return () => {
      document.removeEventListener("visibilitychange", updateHiddenState);
      window.removeEventListener("blur", updateHiddenState);
      window.removeEventListener("focus", updateHiddenState);
    };
  }, []);

  // Menú contextual del navegador (Recargar, Inspeccionar…) fuera de campos de
  // texto: no aplica en la app. En desarrollo se deja para poder inspeccionar.
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const onContextMenu = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA"].includes(t.tagName))) return;
      e.preventDefault();
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Soporte Drag & Drop para reproducir canciones locales instantáneamente
  useEffect(() => {
    let isMounted = true;
    const unlistenPromise = getCurrentWindow()
      .onDragDropEvent((event) => {
        if (!isMounted) return;

        if (event.payload.type === "over") {
          setIsDragOver(true);
        } else if (event.payload.type === "drop") {
          setIsDragOver(false);
          const paths = event.payload.paths;
          const audioExts = [".mp3", ".flac", ".wav", ".m4a", ".opus", ".ogg", ".aac"];
          const audioPaths = paths.filter((p) =>
            audioExts.some((ext) => p.toLowerCase().endsWith(ext)),
          );
          if (audioPaths.length > 0) {
            const first = audioPaths[0];
            const name =
              first.split("/").pop()?.split("\\").pop()?.replace(/\.[^/.]+$/, "") ??
              "Pista Local";
            const firstTrack: SearchResult = {
              id: first,
              title: name,
              artist: "Archivo Local",
              duration_seconds: 0,
              thumbnail_url: "",
            };
            handlePlayRef.current(firstTrack);

            for (let i = 1; i < audioPaths.length; i++) {
              const path = audioPaths[i];
              const trackName =
                path.split("/").pop()?.split("\\").pop()?.replace(/\.[^/.]+$/, "") ??
                "Pista Local";
              const trackItem: SearchResult = {
                id: path,
                title: trackName,
                artist: "Archivo Local",
                duration_seconds: 0,
                thumbnail_url: "",
              };
              addToQueue(trackItem);
            }
          }
        } else {
          setIsDragOver(false);
        }
      });

    unlistenPromise.catch((err) => {
      console.warn("DragDropEvent no soportado o falló:", err);
    });

    return () => {
      isMounted = false;
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  return { isWide, isMaximized, handleToggleMaximize, isDragOver };
}
