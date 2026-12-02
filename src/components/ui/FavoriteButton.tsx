import React from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";

interface FavoriteButtonProps {
  isFavorite: boolean;
  title: string;
  onToggle: (e: React.MouseEvent) => void;
  /** "row": botón cuadrado de fila (aparece al pasar el ratón si no es favorito). "pill": botón redondo del héroe. */
  variant?: "row" | "pill";
}

export const FavoriteButton = React.memo(function FavoriteButton({
  isFavorite,
  title,
  onToggle,
  variant = "row",
}: FavoriteButtonProps) {
  const label = isFavorite ? `Quitar ${title} de favoritos` : `Añadir ${title} a favoritos`;
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isFavorite}
      title={isFavorite ? "Quitar de favoritos" : "Añadir a favoritos"}
      onClick={onToggle}
      className={cn(
        "flex shrink-0 items-center justify-center transition-all cursor-pointer",
        variant === "row"
          ? cn(
              "size-7 rounded-md",
              isFavorite
                ? "text-rose-400 hover:bg-rose-400/15"
                : "bg-white/10 text-white/75 opacity-60 hover:bg-rose-400/20 hover:text-rose-300 hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100",
            )
          : cn(
              "p-1.5 rounded-full border text-xs",
              isFavorite
                ? "bg-rose-400/20 text-rose-300 border-rose-400/40 shadow-sm"
                : "border-white/10 text-white/70 hover:text-white hover:bg-white/10",
            ),
      )}
    >
      <Heart className={cn("size-3.5", isFavorite && "fill-current")} />
    </button>
  );
});
