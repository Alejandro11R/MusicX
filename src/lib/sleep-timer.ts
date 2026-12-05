export type SleepTimerMode = "off" | "countdown" | "end_of_track";

export interface SleepTimerState {
  mode: SleepTimerMode;
  endsAtMs: number | null;
}

export const SLEEP_TIMER_OFF: SleepTimerState = {
  mode: "off",
  endsAtMs: null,
};

export const SLEEP_TIMER_MINUTES = [15, 30, 45, 60] as const;

export function startMinutesSleepTimer(
  minutes: number,
  nowMs = Date.now(),
): SleepTimerState {
  const safeMins = Math.max(1, Math.round(minutes));
  return {
    mode: "countdown",
    endsAtMs: nowMs + safeMins * 60_000,
  };
}

export function startEndOfTrackSleepTimer(): SleepTimerState {
  return {
    mode: "end_of_track",
    endsAtMs: null,
  };
}

export function getRemainingSleepSeconds(
  state: SleepTimerState,
  nowMs = Date.now(),
): number | null {
  if (state.mode !== "countdown" || state.endsAtMs === null) return null;
  return Math.max(0, Math.ceil((state.endsAtMs - nowMs) / 1000));
}

export function formatSleepBadge(
  state: SleepTimerState,
  nowMs = Date.now(),
): string | null {
  if (state.mode === "off") return null;
  if (state.mode === "end_of_track") return "Fin pista";
  const remaining = getRemainingSleepSeconds(state, nowMs);
  if (remaining === null) return null;
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
