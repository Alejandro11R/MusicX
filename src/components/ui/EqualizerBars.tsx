import { cn } from "@/lib/utils";

export function EqualizerBars({ className }: { className?: string }) {
  return (
    <div className={cn("cadence-eq-bars", className)} aria-label="Reproduciendo">
      <span className="cadence-eq-bar" />
      <span className="cadence-eq-bar" />
      <span className="cadence-eq-bar" />
    </div>
  );
}
