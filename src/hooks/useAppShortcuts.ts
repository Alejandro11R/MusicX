import { useEffect, useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { isBrowserAccelerator } from "@/lib/keyboard";
import type { FocusState } from "@/lib/tauri";

interface AppShortcutsOptions {
  searchInputRef: RefObject<HTMLInputElement | null>;
  focusState: FocusState | null;
  isFocusView: boolean;
  isLyricsOpen: boolean;
  isImmersiveOpen: boolean;
  isCommandPaletteOpen: boolean;
  setIsFocusView: Dispatch<SetStateAction<boolean>>;
  setIsLyricsOpen: Dispatch<SetStateAction<boolean>>;
  setIsImmersiveOpen: Dispatch<SetStateAction<boolean>>;
  setIsCommandPaletteOpen: Dispatch<SetStateAction<boolean>>;
  setIsQueueOpen: Dispatch<SetStateAction<boolean>>;
  handleNext: () => void;
  handlePauseFocus: () => void;
  handlePrevious: () => void;
  handleSeekBy: (deltaSeconds: number) => void;
  handleStartFocus: () => void;
  handleToggleLoop: () => void;
  handleToggleMute: () => void;
  handleTogglePlayback: () => void;
  handleToggleLyrics: () => void;
  quit: () => void;
}

export function useAppShortcuts(options: AppShortcutsOptions) {
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  }, [options]);

  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      const {
        searchInputRef,
        focusState,
        isFocusView,
        isLyricsOpen,
        isImmersiveOpen,
        isCommandPaletteOpen,
        setIsFocusView,
        setIsLyricsOpen,
        setIsImmersiveOpen,
        setIsCommandPaletteOpen,
        setIsQueueOpen,
        handleNext,
        handlePauseFocus,
        handlePrevious,
        handleSeekBy,
        handleStartFocus,
        handleToggleLoop,
        handleToggleMute,
        handleTogglePlayback,
        handleToggleLyrics,
        quit,
      } = optionsRef.current;

      const target = e.target as HTMLElement | null;
      const isEditableTarget =
        target &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

      const isSearchFocused = document.activeElement === searchInputRef.current;

      // Atajos del navegador (WebView2 en Windows): recargar la página reiniciaría
      // la interfaz mientras la música sigue; imprimir/buscar/guardar/navegar no
      // tienen sentido en la app. Se bloquean siempre, incluso dentro de inputs.
      if (isBrowserAccelerator(e)) {
        e.preventDefault();
        return;
      }

      // Composición IME en curso o tecla ya gestionada por un control (p. ej. el
      // slider de volumen con flechas): no reinterpretarla como atajo global.
      if (e.isComposing || e.defaultPrevented) return;

      // Los atajos de una sola tecla no deben dispararse con modificadores
      // (Ctrl+P = imprimir, no "pista anterior").
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;

      // Con un botón/slider/enlace enfocado, Espacio/Enter/flechas son suyos.
      const isInteractiveTarget =
        target instanceof HTMLElement &&
        !!target.closest(
          'button, a[href], [role="button"], [role="slider"], [role="menuitem"], [role="option"], [role="tab"], summary',
        );
      if (
        isInteractiveTarget &&
        (e.key === " " || e.code === "Space" || e.key === "Enter" || e.key.startsWith("Arrow"))
      ) {
        return;
      }

      // Al buscar desde Focus, volvemos a la biblioteca sin tocar el temporizador.
      const focusSearch = (select = false) => {
        if (isFocusView) setIsFocusView(false);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          if (select) searchInputRef.current?.select();
        }, 0);
      };

      if (e.key === "Escape") {
        if (isCommandPaletteOpen) {
          e.preventDefault();
          setIsCommandPaletteOpen(false);
          return;
        }
        if (isImmersiveOpen) {
          e.preventDefault();
          setIsImmersiveOpen(false);
          return;
        }
        if (isLyricsOpen) {
          e.preventDefault();
          setIsLyricsOpen(false);
          return;
        }
        if (isFocusView) {
          e.preventDefault();
          setIsFocusView(false);
          return;
        }
      }

      // Si el usuario presiona Cmd+K o Ctrl+K, abrir la Command Palette inteligente
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      // Si el foco está en un elemento editable (como el buscador de letras o cualquier input),
      // no interceptar teclas de escritura (Espacio, N, P, Q, I, F, M, L, etc.)
      if (isEditableTarget) {
        return;
      } else if (hasModifier && !((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "q")) {
        return;
      } else if (!isSearchFocused && e.shiftKey && (e.key === "F" || e.key === "f")) {
        e.preventDefault();
        setIsFocusView((prev) => !prev);
      } else if (!isSearchFocused && !e.shiftKey && (e.key === "i" || e.key === "I")) {
        e.preventDefault();
        setIsImmersiveOpen((prev) => !prev);
      } else if (e.key === "/" && !isSearchFocused) {
        e.preventDefault();
        focusSearch();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "q") {
        e.preventDefault();
        quit();
      } else if (!isSearchFocused && (e.code === "Space" || e.key === " ")) {
        e.preventDefault();
        handleTogglePlayback();
      } else if (!isSearchFocused && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        handleNext();
      } else if (!isSearchFocused && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        handlePrevious();
      } else if (!isSearchFocused && (e.key === "q" || e.key === "Q")) {
        e.preventDefault();
        setIsQueueOpen((prev) => !prev);
      } else if (!isSearchFocused && (e.key === "y" || e.key === "Y")) {
        e.preventDefault();
        handleToggleLyrics();
      } else if (!isSearchFocused && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        if (focusState?.is_running) {
          handlePauseFocus();
        } else {
          handleStartFocus();
        }
      } else if (!isSearchFocused && e.key.toLowerCase() === "m") {
        e.preventDefault();
        handleToggleMute();
      } else if (!isSearchFocused && e.key.toLowerCase() === "l") {
        e.preventDefault();
        handleToggleLoop();
      } else if (!isSearchFocused && e.key === "ArrowLeft") {
        e.preventDefault();
        handleSeekBy(-5);
      } else if (!isSearchFocused && e.key === "ArrowRight") {
        e.preventDefault();
        handleSeekBy(5);
      }
    }
    document.addEventListener("keydown", handleGlobalKeyDown);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);
}
