import { describe, expect, it } from "vitest";
import {
  formatSleepBadge,
  getRemainingSleepSeconds,
  SLEEP_TIMER_OFF,
  startEndOfTrackSleepTimer,
  startMinutesSleepTimer,
} from "./sleep-timer";

describe("sleep timer helpers", () => {
  it("computes remaining seconds and formats badge cleanly", () => {
    expect(formatSleepBadge(SLEEP_TIMER_OFF, 1000)).toBeNull();
    expect(formatSleepBadge(startEndOfTrackSleepTimer(), 1000)).toBe("Fin pista");

    const timer = startMinutesSleepTimer(15, 1_000_000);
    expect(getRemainingSleepSeconds(timer, 1_000_000)).toBe(900);
    expect(formatSleepBadge(timer, 1_000_000)).toBe("15:00");
    expect(formatSleepBadge(timer, 1_000_000 + 65_000)).toBe("13:55");
    expect(getRemainingSleepSeconds(timer, 1_000_000 + 950_000)).toBe(0);
  });
});
