import { useState, useEffect, useRef } from "react";

interface LyricClockProps {
  isPlaying: boolean;
  basePosition: number;
  speed?: number;
}

/**
 * Reloj ultra-eficiente a 60 fps basado en requestAnimationFrame para sincronización suave.
 *
 * Características:
 * - Se congela automáticamente al pausar o si la ventana se oculta (document.hidden) para 0% consumo de CPU.
 * - Compensa dinámicamente la velocidad de reproducción (Slowed 0.88x, Nightcore 1.05x, etc.).
 * - Se auto-corrige cada vez que llega un tick oficial desde el backend (2 Hz).
 */
export function useLyricClock({ isPlaying, basePosition, speed = 1.0 }: LyricClockProps): number {
  const [position, setPosition] = useState(basePosition);
  // Nueva posición base del backend: se adopta durante el render (patrón de
  // React para ajustar estado al cambiar una prop). Hacerlo con setPosition en
  // un efecto costaba un segundo render completo en cada tick de 2 Hz.
  const [adoptedBase, setAdoptedBase] = useState(basePosition);
  let current = position;
  if (adoptedBase !== basePosition) {
    setAdoptedBase(basePosition);
    setPosition(basePosition);
    current = basePosition;
  }
  const basePosRef = useRef(basePosition);
  const baseTimeRef = useRef(performance.now());
  const lastPosRef = useRef(basePosition);
  const rafIdRef = useRef<number | null>(null);

  // Cada vez que llega una posición base desde el backend, sincronizamos el ancla
  // del reloj (solo refs: el valor devuelto ya se ajustó durante el render).
  useEffect(() => {
    basePosRef.current = basePosition;
    baseTimeRef.current = performance.now();
    lastPosRef.current = basePosition;
  }, [basePosition]);

  useEffect(() => {
    if (!isPlaying) {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      return;
    }

    // Re-anclar al reanudar o cambiar de velocidad: el ancla anterior es de
    // antes de la pausa, y medir desde ahí contaría el tiempo pausado como
    // reproducido (la letra saltaba adelante hasta el siguiente tick real).
    basePosRef.current = lastPosRef.current;
    baseTimeRef.current = performance.now();

    let isDocumentVisible = !document.hidden;

    const handleVisibilityChange = () => {
      isDocumentVisible = !document.hidden;
      if (isDocumentVisible) {
        // Al regresar de estar oculto, reiniciamos ancla para no saltar tiempo
        basePosRef.current = lastPosRef.current;
        baseTimeRef.current = performance.now();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    const tick = () => {
      if (isDocumentVisible) {
        const now = performance.now();
        const elapsedSecs = ((now - baseTimeRef.current) / 1000) * speed;
        const currentPos = basePosRef.current + elapsedSecs;

        // Throttling adaptativo a 10 Hz (100ms): precisión total sin sobrecargar React con 60 re-renders/s
        if (Math.abs(currentPos - lastPosRef.current) >= 0.1) {
          lastPosRef.current = currentPos;
          setPosition(currentPos);
        }
      }
      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [isPlaying, speed]);

  return current;
}
