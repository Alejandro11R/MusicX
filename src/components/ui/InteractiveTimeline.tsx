"use client";

import { useState, useRef, memo } from "react";
import { Slider } from "@/components/ui/slider";
import { findActiveLineIndex } from "@/lib/lyrics";
import { formatDuration } from "@/lib/playback";
import type { LyricsDoc } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export interface InteractiveTimelineProps {
  position: number;
  duration: number;
  onSeekPreview: (position: number) => void;
  onSeekCommit: (position: number) => void;
  lyricsDoc?: LyricsDoc | null;
  className?: string;
  showLabels?: boolean;
}

export const InteractiveTimeline = memo(function InteractiveTimeline({
  position,
  duration,
  onSeekPreview,
  onSeekCommit,
  lyricsDoc,
  className,
  showLabels = true,
}: InteractiveTimelineProps) {
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const safeDur = Math.max(duration, 1);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current || duration <= 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const ratio = x / rect.width;
    const targetSecs = ratio * duration;
    setContainerWidth(rect.width);
    setHoverX(x);
    setHoverTime(targetSecs);
  };

  const handleMouseLeave = () => {
    setHoverTime(null);
  };

  const hoverLyric = (() => {
    if (hoverTime === null || !lyricsDoc?.synced || !lyricsDoc.lines.length) return null;
    const idx = findActiveLineIndex(lyricsDoc.lines, hoverTime, lyricsDoc.offset_ms ?? 0);
    return idx >= 0 && lyricsDoc.lines[idx]?.text?.trim() ? lyricsDoc.lines[idx].text : null;
  })();

  const clampedLeft = containerWidth > 0 ? Math.max(48, Math.min(hoverX, containerWidth - 48)) : hoverX;

  return (
    <div className={cn("flex items-center gap-2", className)}>
      {showLabels && (
        <span className="w-9 shrink-0 text-right text-[11px] font-mono tabular-nums text-white/70">
          {formatDuration(position)}
        </span>
      )}

      <div
        ref={containerRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className="relative flex-1 flex items-center py-2 cursor-pointer group"
      >
        {/* Lyric-Lens Loupe flotante con timestamp y verso sincronizado */}
        {hoverTime !== null && (
          <div
            className="pointer-events-none absolute -top-7 -translate-x-1/2 z-30 max-w-[240px] px-2.5 py-1 rounded-xl liquid-glass-chrome text-[11px] font-mono font-medium text-[#00f5dc] shadow-xl animate-in fade-in zoom-in-95 duration-100 flex items-center gap-1.5"
            style={{ left: `${clampedLeft}px` }}
          >
            <span className="shrink-0 tabular-nums">{formatDuration(hoverTime)}</span>
            {hoverLyric && (
              <span className="truncate font-sans font-normal text-white/85 border-l border-white/15 pl-1.5">
                {hoverLyric}
              </span>
            )}
          </div>
        )}

        <Slider
          className="w-full cursor-pointer"
          value={[position]}
          max={safeDur}
          step={1}
          variant="glass"
          onValueChange={([val]) => onSeekPreview(val)}
          onValueCommit={([val]) => onSeekCommit(val)}
          aria-label="Línea de tiempo de reproducción"
          aria-valuetext={`${formatDuration(position)} de ${formatDuration(duration)}`}
        />
      </div>

      {showLabels && (
        <span className="w-9 shrink-0 text-[11px] font-mono tabular-nums text-white/70">
          {formatDuration(duration)}
        </span>
      )}
    </div>
  );
});

export default InteractiveTimeline;
