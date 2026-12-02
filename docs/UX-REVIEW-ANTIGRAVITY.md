# Auditoría UX y Diseño de Producto — Cadence Desktop (Windows 10/11)

> **Alcance:** Revisión de solo lectura del frontend desktop (`src/`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `docs/UI.md`) frente a sus apps hermanas (`cadence-ios` y `cadence-android`), enfocada en usuarios no técnicos en Windows 10/11 con ventana compacta (`430×660`, mín. `360×440`).

---

## Resumen ejecutivo (5 líneas)

1. **Ventana rota en Windows:** `tauri.conf.json` mantiene `transparent: true` sin `decorations: false`, generando **doble barra de título**, marcos con margen transparente (`p-2.5`) y falso vidrio que en WebView2 no difumina el escritorio; debe migrarse a `decorations: false` con barra propia de `36px`, fondo oscuro opaco por defecto (`#090C14`) y Mica opcional solo en Windows 11.
2. **Controles críticos invisibles en 360–430 px:** el volumen y silencio desaparecen por usar `hidden sm:flex` (`≥ 640px`), el botón de bucle nunca se muestra porque `xs:` no existe en `@theme`, y el `<header>` desborda en `360px` dejando casi sin área arrastrable.
3. **Primer uso frío y atajos ocultos:** el estado vacío no guía qué hacer ni ofrece búsquedas de un clic (como iOS), exige pulsar `Enter` sin indicarlo, oculta los atajos hasta que ya existen resultados y muestra `⌘K` de macOS a usuarios de Windows.
4. **Legibilidad y accesibilidad por debajo de WCAG AA:** abundan textos de `9–10px` en `text-white/30`–`text-white/45` (`< 3.7:1`), objetivos clicables de `18–28px`, botones `+` invisibles sin hover anidados inválidamente dentro de `<button>`, ausencia de `:focus-visible` y animaciones Tailwind sin `prefers-reduced-motion`.
5. **Paridad selectiva con iOS/Android:** conviene traer de móvil la paleta de 2 capas con acento legible garantizado, el modo *Reducir transparencias / Modo ligero*, los chips de inicio rápido y el *Live Lyric Ticker* en la barra inferior; en cambio, deben descartarse gestos táctiles, `TabView` y `CadenceIsland` flotando dentro de la misma ventana.

---

## Tabla de hallazgos (14)

| # | Prioridad | Pantalla / Componente | Archivo:Línea | Problema | Propuesta concreta |
|---|---|---|---|---|---|
| 1 | **Alta** | Ventana principal / Header | `src-tauri/tauri.conf.json:14-22`, `src/App.tsx:2047-2063, 2120-2136`, `src-tauri/src/lib.rs:249-254` | `transparent: true` sin `decorations: false` produce doble barra de título en Windows 10/11; el margen `p-2.5` + `rounded-[24px]` expone bordes transparentes sin blur real de escritorio en WebView2; pulsar `X` oculta la app al tray silenciosamente. | Configurar `decorations: false`, `transparent: false`, eliminar `p-2.5` exterior, usar fondo `#090C14` + `MeshBackground` (Mica progresivo solo en Win11) y mostrar un toast la primera vez que se minimiza a la bandeja. *(Ver Propuesta #1)* |
| 2 | **Alta** | `NowPlaying` | `src/App.tsx:693-700, 763, 811, 883-910` | En `430×660`, el control de volumen/silencio tiene `hidden sm:flex` (`≥ 640px`) y desaparece por completo; el botón `Repeat` usa `hidden xs:flex` pero `xs` no existe en `src/index.css:15-44`, quedando siempre oculto; la fila superior comprime el título a ~70–115 px. | Reestructurar `NowPlaying` en 2 filas limpias para `360–430px` con botón de volumen + popover siempre visible, `Repeat` sin `xs:` y ancho completo para título/artista. *(Ver Propuesta #2)* |
| 3 | **Alta** | Estado vacío / Buscador / Diagnóstico | `src/App.tsx:1880-1887, 2181, 2233-2245, 2430-2442`, `src/lib/playback.ts:67-75` | Quien abre la app por primera vez ve un texto pasivo sin sugerencias clicables ni aviso de que debe pulsar `Enter`; el placeholder se trunca en `430px`; `formatHealthDiagnostic` expone jerga técnica (`mpv`, `yt-dlp`, `PATH`). | Añadir chips de inicio rápido clicables (ej. *Lo-Fi Estudio*, *Éxitos*, *Concentración*), acortar el placeholder a `"Buscar canción o pegar enlace…"`, ofrecer búsqueda con botón explícito/debounce y reescribir diagnósticos en lenguaje humano con botón *Reintentar*. *(Ver Propuesta #3)* |
| 4 | **Alta** | Descubrimiento de atajos / `CommandPalette` | `src/App.tsx:1671-1720, 2093, 2319-2356`, `src/components/ui/CommandPalette.tsx:151-243`, `docs/UI.md:148-151, 298` | El header muestra `⌘K` (macOS) en Windows; la barra de atajos solo aparece si `results.length > 0`; `CommandPalette` no muestra el atajo al lado de cada acción; `docs/UI.md` dice `L` = Letras y `↑↓` = volumen, pero el código usa `Y` = Letras, `L` = Loop y no implementa `↑↓` para volumen. | Detectar plataforma para mostrar `Ctrl+K` en Windows, añadir chips de atajo (`Espacio`, `Y`, `I`, `Q`, `Shift+F`) en cada fila de `CommandPalette`, mostrar una pista fija de 3 atajos en el estado vacío y alinear `docs/UI.md` con las teclas reales. |
| 5 | **Alta** | Contraste global y tipografía | `src/index.css:47-66`, `src/App.tsx:338, 344, 432, 438, 514, 747, 1086-1090, 2184`, `src/components/focus/FocusStudio.tsx:355, 408, 508, 611, 616, 648`, `src/components/ui/CommandPalette.tsx:383, 452, 478`, `src/styles/lyrics.css:278-303` | Textos de `9–11px` en `text-white/30`–`text-white/45` caen por debajo de WCAG AA (`~3.2–3.7:1`, peor sobre transparencia); los versos futuros (`opacity: 0.16` + `blur(2.5px)`) bajan de `1.5:1`. | Establecer piso tipográfico en `11px` (`12px` para metadatos), elevar texto secundario a `text-slate-300/80` (`≥ 7:1` sobre `#0E141F`) y terciario a `text-slate-300/65` (`≥ 4.6:1`), y subir `.lyric-line-future` a `opacity: 0.42` + `blur(0.8px)`. *(Ver Propuesta #3)* |
| 6 | **Alta** | Header en `360–430px` | `src/App.tsx:2060-2137`, `src/components/focus/FocusStudio.tsx:780-874` | En `360px` (`308px` útiles tras paddings), la marca `CADENCE`, badge `Loop`, botón `Comandos ⌘K`, `FocusWidget` (`~112px`) y 3 botones de ventana (`~96px`) suman `> 330px`, saturando la barra y eliminando espacio de arrastre (`data-tauri-drag-region`). | Simplificar la barra de título a 3 zonas estrictas: marca compacta + `FocusWidget` condensado (solo icono + `25:00` en `< 400px`) + controles de ventana (`─ □ ×`), moviendo `Comandos (Ctrl+K)` junto al buscador. *(Ver Propuesta #1)* |
| 7 | **Alta** | Foco de teclado, semántica y modales | `src/App.tsx:164, 206-263, 291-365, 387-459, 696, 1049`, `src/components/lyrics/LyricsPanel.tsx:192-230, 243, 293, 379, 400, 420`, `src/components/player/ImmersivePlayer.tsx:195, 481, 612`, `src/components/ui/CommandPalette.tsx:365, 383, 425`, `src/components/ui/slider.tsx:62-66` | Múltiples `focus:outline-none` sin reemplazo; `<div role="button">` anidado dentro de `<button>` en resultados/recientes (HTML inválido); `<div>`/`<span>` clicables sin `tabIndex`/`onKeyDown` (carátulas, versos, candidatos); `Slider variant="glass"` pierde `focus-visible:ring-3`; modales sin *focus trap* ni `role="dialog"` en `CommandPalette`. | Definir `:focus-visible` global con `outline: 2px solid #2dd4bf; outline-offset: 2px`, convertir filas en contenedor `<div>` con `<button>` principal + `<button>` hermano `+`, convertir versos/carátulas en `<button>` reales y añadir *focus trap* + restauración de foco en modales. *(Ver Propuesta #3)* |
| 8 | **Media** | Objetivos clicables y botón `+` oculto | `src/components/ui/liquid-glass.tsx:77-81`, `src/App.tsx:351, 445, 573, 2211`, `src/components/focus/FocusStudio.tsx:655, 845` | `GlassButton size="sm"` mide `28×28px`, botones en `QueuePanel` y `FocusStudio` miden `24×24px` y limpiar búsqueda mide `18×18px`; el botón `+` (encolar) usa `opacity-0 group-hover:opacity-100`, volviéndose invisible sin hover (touchpad/táctil). | Subir botones de acción frecuentes a `size-8` (`32×32px` mínimo, acorde a Fluent Design Windows) y mostrar el botón `+` siempre visible con `opacity-65 hover:opacity-100 focus-visible:opacity-100` (o `size-7` con hit area `32px`). |
| 9 | **Media** | `ImmersivePlayer` en ventana compacta | `src/components/player/ImmersivePlayer.tsx:196, 285-290, 434-475` | Al abrir Modo Inmersivo en la ventana predeterminada (`430×660`), `grid-cols-1` apila portada + controles + 6 presets encima de `h-[55vh]` de letras dentro de `overflow-hidden`, recortando las letras y parte de los controles. | En `< 768px`, mostrar tabs segmentados *Portada / Letras* (igual que `cadence-ios/Views/PlayerView.swift:93-125`) en lugar de apilar ambos bloques, o auto-habilitar `overflow-y-auto` y ocultar presets bajo un chip colapsable. |
| 10 | **Media** | Truncado de títulos largos | `src/App.tsx:186-191, 335, 429, 558, 742-749`, `src/components/lyrics/LyricsPanel.tsx:173-178` | Todos los títulos de YouTube se cortan con `truncate` a 1 línea sin atributo `title` para ver el texto completo; en `AlbumHero` se desperdicia espacio vertical por no usar 2 líneas. | Añadir `title={track.title}` en todas las filas y en `NowPlaying`, usar `line-clamp-2` en `AlbumHero` (`src/App.tsx:186`) y limpiar sufijos ruidosos solo visualmente o priorizar el ancho del título en `NowPlaying`. |
| 11 | **Media** | Estados de carga y error en red / letras | `src/App.tsx:1794-1796, 2233-2245, 2272-2292, 2415-2427`, `src/components/lyrics/LyricsPanel.tsx:265-267` | Al re-buscar con resultados previos visibles, el skeleton (`isSearching && results.length === 0`) no aparece y la lista vieja parece congelada; los errores de búsqueda muestran `String(err)` crudo sin botón *Reintentar*; `LyricsPanel` dice `"sidecars locales"`. | Atenuar resultados previos (`opacity-50 pointer-events-none`) con barra/spinner superior durante nuevas búsquedas, añadir botón *Reintentar* en el banner de error (como `cadence-ios/Views/SearchView.swift:80-94`) y cambiar `"sidecars locales"` por `"Buscando letras guardadas y en línea…"`. |
| 12 | **Media** | Consistencia móvil: paleta, modo ligero y `CadenceIsland` | `src/lib/palette.ts:9-13, 85-89`, `src/components/player/CadenceIsland.tsx:41-56`, `src/App.tsx:2096-2109`, `src/components/player/ImmersivePlayer.tsx:234-282` | `palette.ts` no garantiza contraste mínimo en el color acento (a diferencia de `cadence-ios/DesignSystem/AmbientMesh.swift:138-158`); falta toggle *Modo ligero / Reducir transparencias* (presente en iOS y Android); `CadenceIsland` flota dentro de la misma ventana de `430px` tapando `NowPlaying`; `ImmersivePlayer` omite el calibrador de offset que sí tiene `LyricsPanel`. | Adoptar paleta HSB de 2 capas con `accent` acotado en brillo (`0.82–0.98`), respetar `prefers-reduced-transparency` + toggle *Modo ligero*, eliminar `CadenceIsland` superpuesta en favor de un *Live Lyric Ticker* en `NowPlaying` y añadir calibrador de offset en `ImmersivePlayer`. |
| 13 | **Media** | `prefers-reduced-motion` y gasto GPU en segundo plano | `src/App.tsx:200, 739, 1078, 1216-1230, 1595-1605, 2052, 2070`, `src/components/player/ImmersivePlayer.tsx:212, 678`, `src/components/player/CadenceIsland.tsx:54, 73-75`, `src/components/focus/FocusStudio.tsx:332, 513, 641, 816, 932`, `src/components/ui/liquid-glass.tsx:33-45` | Las utilidades `animate-pulse`, `animate-bounce`, `animate-[spin_12s_linear_infinite]` y `animation: "pulse 2s infinite"` ignoran `prefers-reduced-motion`; `ImmersivePlayer:212` anima `blur-[100px]`; existen 2 listeners duplicados de `pointermove`; `updateHiddenState` solo chequea `document.hidden` (no pausa al perder foco en Windows). | Añadir regla global `@media (prefers-reduced-motion: reduce)` en `src/index.css` que desactive animaciones/transiciones decorativas, quitar el `pointermove` duplicado de `App.tsx:1216-1230`, quitar `animate-pulse` del blob `blur-[100px]` y pausar blobs cuando `!document.hasFocus()` además de `document.hidden`. |
| 14 | **Baja** | Tooltips, confirmación de borrado y solapamiento de `Toast` | `src/App.tsx:492, 1458-1464, 1754-1761, 2130-2135`, `src/components/ui/ToastNotification.tsx:23` | Solo se usan atributos `title` nativos (lentos e inaccesibles por teclado) y faltan en *Minimizar*/*Ocultar*; `Limpiar` cola y `Limpiar` recientes borran sin *Deshacer*; `ToastNotification` (`bottom-20 right-6`) se solapa sobre `NowPlaying` cuando Audio FX está abierto en `430px`. | Unificar tooltips ligeros (Radix Tooltip con `delayDuration={350}`), añadir *Deshacer* en `Limpiar cola`/`Limpiar recientes` (snapshot previo de 5s) y posicionar `ToastNotification` centrado arriba (`top-12 inset-x-3 mx-auto`) para no chocar jamás con `NowPlaying`. |

---

## Evaluación por eje

### 1. Primer uso (Onboarding y descubribilidad)
- **Qué ve un usuario no técnico al abrir Cadence por primera vez:** la barra de búsqueda con texto cortado (`src/App.tsx:2181`) y un hueco vacío con `"Espacio de concentración"` (`src/App.tsx:2430-2442`). Si escribe `"coldplay"` y espera resultados automáticos (como en Spotify, YouTube Music o `cadence-ios/Views/SearchView.swift:255-260`), **no pasa nada** hasta que descubre que debe pulsar `Enter` o el icono de lupa (`src/App.tsx:1880-1887`).
- **Atajos ocultos y desalineados:** el pie con atajos (`src/App.tsx:2319-2356`) solo existe cuando ya hay resultados; el botón del header dice `⌘K` (`src/App.tsx:2093`), símbolo desconocido para la mayoría de usuarios de Windows 10/11; y `CommandPalette.tsx:151-243` lista acciones sin mostrar sus atajos.
- **Errores iniciales con jerga:** si falla el bundle de binarios en Windows, `src/lib/playback.ts:67-75` habla de `mpv`, `yt-dlp` y `PATH` en vez de guiar a reinstalar o reintentar.

### 2. Ventana en Windows 10 vs Windows 11 (Recomendación arquitectónica)
- **Cómo se ve hoy:** `src-tauri/tauri.conf.json:14-22` tiene `transparent: true` y omite `decorations: false`. En **Windows 10 y Windows 11**, el resultado es:
  1. Barra de título nativa del SO arriba (`Cadence`, `─`, `□`, `×`) + segunda barra custom abajo (`src/App.tsx:2060-2137`) con otros `Maximize2`, `Minus`, `X`.
  2. Un borde transparente exterior de `10px` (`p-2.5` en `src/App.tsx:2047`) alrededor de la tarjeta `rounded-[24px]`, donde en Windows 10 se ven artefactos/borde rectangular del frame nativo y en ambos sistemas el escritorio detrás queda visible sin desenfoque real porque `backdrop-filter` de WebView2 **no muestrea ventanas del sistema operativo**.
  3. Al pulsar `X` (`src/App.tsx:2133` o cierre nativo `src-tauri/src/lib.rs:250-253`), la ventana se oculta a la bandeja sin explicación.
- **Evaluación de alternativas en Windows:**
  - *`transparent: true` + barra nativa (actual):* **Descartado** — doble chrome, blur falso y baja legibilidad sobre ventanas blancas detrás.
  - *Efecto Acrylic (`windowEffects` de Tauri):* **Descartado como base** — en Windows 10 provoca tirones severos al mover/redimensionar la ventana (bug conocido de `SetWindowCompositionAttribute` en DWM) y consume más GPU en equipos modestos.
  - **Recomendación ganadora: `decorations: false` + barra personalizada de `36px` (`data-tauri-drag-region`) + fondo oscuro opaco por defecto (`#090C14` con `MeshBackground` interno) + Mica progresivo opcional solo en Windows 11 (build ≥ 22621).**
    - *Justificación:* garantiza estética **Liquid Glass idéntica y predecible** en Windows 10 y Windows 11 (el vidrio ocurre entre las capas internas `GlassPanel` / `NowPlaying` y el `MeshBackground` dinámico del álbum, exactamente como resolvió `cadence-android/designsystem/LiquidGlass.kt:43-58`), elimina el lag de arrastre, asegura contraste WCAG AA sobre cualquier fondo de escritorio y aprovecha las esquinas redondeadas + sombra nativas de DWM en Windows 11 sin márgenes transparentes falsos.

### 3. Jerarquía y legibilidad en 360–430 px
- **Pérdida de controles esenciales:** a `430px` (`< 640px`), `hidden sm:flex` oculta el volumen/mute (`src/App.tsx:883`), `Stop` (`src/App.tsx:811`) e `Island` (`src/App.tsx:2100`); `hidden xs:flex` (`src/App.tsx:763`) oculta `Repeat` permanentemente porque `xs` no existe en Tailwind v4 sin definir `--breakpoint-xs`.
- **Contraste y tamaño:** `9–10px` con `text-white/35`–`text-white/45` en `FocusStudio.tsx`, `App.tsx`, `CommandPalette.tsx` y `opacity: 0.16` en `lyrics.css:300` no cumplen WCAG AA (`4.5:1`).
- **Desbordamiento y truncado:** `ImmersivePlayer.tsx:285, 462` se recorta al abrirse en `430×660`; `ToastNotification.tsx:23` tapa `NowPlaying`; y los títulos largos no tienen `title` al hacer hover.

### 4. Consistencia con `cadence-ios` y `cadence-android`
- **Patrones móviles que SÍ deben llegar a PC:**
  1. **Paleta de 2 capas con acento legible garantizado** (`cadence-ios/DesignSystem/AmbientMesh.swift:9-158`, `cadence-android/designsystem/Theme.kt:12-24`) para que el color extraído del álbum nunca rompa contraste.
  2. **Modo ligero / Reducir transparencias** (`cadence-ios/DesignSystem/LiquidGlass.swift:8,21`, `cadence-android/designsystem/LiquidGlass.kt:50-58`) ligado a `@media (prefers-reduced-transparency: reduce)` + preferencia persistente.
  3. **Estado vacío editorial mínimo con chips de búsqueda rápida + distinción error de red vs sin resultados con botón *Reintentar*** (`cadence-ios/Views/SearchView.swift:29-36, 68-94`).
  4. **Live Lyric Ticker** dentro de la barra de reproducción (`cadence-ios/Views/MainTabView.swift:120-131`, `cadence-android/ui/MiniPlayerBar.kt:78-79`) y **calibrador de sincronía (`-250ms / 0 / +250ms`)** disponible también en `ImmersivePlayer`.
- **Patrones móviles que NO tienen sentido en PC:**
  - Gestos de swipe vertical/horizontal para cerrar reproductor o saltar pistas (`PlayerView.swift:181-201`, `MainTabView.swift:79-86`).
  - Háptica (`UIImpactFeedbackGenerator` / `HapticFeedbackConstants`).
  - Navegación por `TabView` inferior (`MainTabView.swift:24-40`) — en escritorio de `430px` roba altura vertical; el enfoque de launcher único con `FocusStudio` y `LyricsPanel` integrados es superior.
  - `CadenceIsland` (`src/components/player/CadenceIsland.tsx:41-42`) como cápsula flotante dentro de la misma ventana compacta: compite con `NowPlaying` en `bottom-6`; solo tendría sentido como una ventana secundaria *always-on-top* opcional, nunca superpuesta dentro de la principal.

### 5. Microinteracciones y accesibilidad
- **Teclado y foco:** varios `<div>` clicables, `focus:outline-none` sin reemplazo, botón `+` anidado ilegalmente dentro de `<button>` (`src/App.tsx:291, 348`), `Slider variant="glass"` sin anillo de foco (`src/components/ui/slider.tsx:62-66`) y modales sin *focus trap*.
- **Movimiento reducido y rendimiento:** `animate-pulse`/`animate-bounce`/`spin` sin `motion-safe:`, animación de `blur-[100px]` en `ImmersivePlayer.tsx:212`, doble listener `pointermove` (`App.tsx:1216` + `liquid-glass.tsx:33`) y pausa en segundo plano incompleta en Windows (`App.tsx:1596`).
- **Retroalimentación:** dependencia exclusiva de `title` nativo, falta de *Deshacer* al limpiar cola/recientes y toast mal ubicado en `360–430px`.

---

## Las 3 propuestas de mayor impacto (especificación lista para implementar)

### Propuesta #1: Ventana nativa limpia en Windows 10/11 + Barra de título unificada (`36px`)

#### Mockup ASCII (`430px` y `360px`)
```text
┌─────────────────────────────────────────────┐ ← Sin barra nativa ni margen p-2.5
│ ● Cadence  [◉ 25:00 | ▶]        [─] [□] [×] │ ← 36px · data-tauri-drag-region
├─────────────────────────────────────────────┤   (doble clic maximiza; zona media libre)
│ [ 🔍 Buscar canción o pegar enlace… ] [⌘/C] │ ← Botón Comandos (Ctrl+K) junto al buscador
│                                             │
│   Contenido principal (sin doble marco)     │
└─────────────────────────────────────────────┘
```

#### Cambios exactos de configuración, layout y estilos
1. **`src-tauri/tauri.conf.json` (líneas 14–22):** cambiar la definición de ventana a sin decoraciones y sin transparencia WebView2 (usando `decorations: false` + `transparent: false` + `shadow: true`):
   ```json
   {
     "title": "Cadence",
     "width": 430,
     "height": 660,
     "minWidth": 360,
     "minHeight": 440,
     "center": true,
     "decorations": false,
     "transparent": false,
     "shadow": true
   }
   ```
   *(Opcional Windows 11 en Rust: aplicar `window.set_effects(EffectsBuilder::new().effect(Effect::Mica).build())` solo si `windows_version >= 22621` y `transparent` está habilitado por flag; para Windows 10 mantener siempre fondo opaco `#090C14`.)*
2. **`src/index.css` (líneas 47 y 73–83):** cambiar `--background: #090c14;` y en `html, body` usar `background: #090c14;` (en vez de `transparent !important`) para evitar flashes blancos al iniciar WebView2 en Windows.
3. **`src/App.tsx` (líneas 2047–2137):**
   - Reemplazar `<main className="flex h-screen w-screen p-2.5">` y `<GlassPanel ... rounded-[24px] p-4>` por un contenedor a sangre completa (sin marco doble):
     ```tsx
     <main className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#090c14] border border-white/10">
       <MeshBackground playing={isPlaying} palette={albumPalette} />
       <GlassPanel
         pressed={false}
         className="relative flex h-full w-full flex-col gap-2.5 rounded-none border-0 p-3 pt-2 overflow-hidden"
       >
     ```
   - Barra de título de `36px` (`h-9`) con `data-tauri-drag-region`, `onDoubleClick={handleToggleMaximize}`, controles estilo Windows (`size-8` = `32×32px`, `X` con hover destructivo `hover:bg-rose-500/80 hover:text-white` y `title="Ocultar en la bandeja del sistema"`):
     ```tsx
     <header
       data-tauri-drag-region
       onDoubleClick={handleToggleMaximize}
       className="flex h-9 shrink-0 items-center justify-between gap-2 select-none"
     >
       <div className="flex min-w-0 items-center gap-2" data-tauri-drag-region>
         <span className={cn("size-2 shrink-0 rounded-full", isPlaying ? "bg-teal-400 shadow-[0_0_8px_#2dd4bf] motion-safe:animate-pulse" : "bg-white/30")} />
         <span className="text-xs font-semibold tracking-wider uppercase text-white/90">Cadence</span>
         {isLooping && (
           <span className="liquid-pill px-1.5 py-0.5 text-[10px] font-medium text-teal-300">Bucle</span>
         )}
       </div>

       <div className="flex items-center gap-1.5">
         <FocusWidget ... />
       </div>

       <div className="flex items-center gap-0.5 shrink-0">
         <GlassButton variant="ghost" size="sm" className="size-8 rounded-lg" onClick={() => getCurrentWindow().minimize()} aria-label="Minimizar" title="Minimizar">
           <Minus className="size-3.5" />
         </GlassButton>
         <GlassButton variant="ghost" size="sm" className="size-8 rounded-lg" onClick={handleToggleMaximize} aria-label={isMaximized ? "Restaurar ventana" : "Maximizar"} title={isMaximized ? "Restaurar" : "Maximizar"}>
           <Maximize2 className="size-3.5" />
         </GlassButton>
         <GlassButton variant="ghost" size="sm" className="size-8 rounded-lg hover:bg-rose-500/80 hover:border-rose-400/50 hover:text-white" onClick={handleHideToTray} aria-label="Ocultar en la bandeja" title="Ocultar en la bandeja (sigue sonando)">
           <X className="size-3.5" />
         </GlassButton>
       </div>
     </header>
     ```
   - En `FocusWidget` (`src/components/focus/FocusStudio.tsx:822-833`), añadir `hidden min-[400px]:inline` al texto `label` (`Focus` / `Descanso`) para que a `360px` muestre `[⏱ 25:00 | ▶]` (~`82px`) y nunca aplaste el área arrastrable.
   - Mover el botón de `CommandPalette` junto al buscador mostrando `Ctrl+K` en Windows (`navigator.platform` / `navigator.userAgentData` → `isMac ? "⌘K" : "Ctrl+K"`).

---

### Propuesta #2: Rediseño de `NowPlaying` en 360–430 px (Volumen y Repetir siempre accesibles)

#### Mockup ASCII (`360–430px`)
```text
┌─────────────────────────────────────────────┐
│ [ART] Título largo con hover...    [🔊] [☰] │ ← Fila 1: Info (flex-1) + Volumen (popover) + Cola(3)
│       Artista · ♪ verso en vivo...          │   (Live Lyric Ticker cuando hay letra)
│ 1:24 ━━━━━━━━●─────────────────────── 3:42  │ ← Fila 2: Timeline interactiva (hit area 24px)
│ [🔁]   [⏮]    [ ⏯ ]    [⏭]   [🎤] [🎚] [✦] │ ← Fila 3: Transporte + utilidades (todos >= 32px)
└─────────────────────────────────────────────┘
```
*(En ventanas anchas `sm:≥ 640px`, puede volver automáticamente a la disposición horizontal de 2 filas con slider de volumen inline.)*

#### Cambios exactos de layout y estilos (`src/App.tsx:677-925`)
1. **Eliminar la clase rota `hidden xs:flex`** en el botón `Repeat` (`src/App.tsx:763`) y **reemplazar `hidden sm:flex` del volumen** (`src/App.tsx:883`) por un botón de volumen **siempre visible** con popover compacto en `< 640px` (y slider inline en `sm:flex`):
   ```tsx
   {/* En Fila 1 (< sm) o bloque derecho (>= sm): Volumen siempre accesible */}
   <div className="relative flex items-center gap-1">
     <GlassButton
       variant="ghost"
       size="sm"
       className="size-8 rounded-lg"
       onClick={() => (isWide ? onToggleMute() : setShowVolumePopover((v) => !v))}
       aria-label={volume === 0 ? "Activar sonido (M)" : `Volumen ${volume}% (M)`}
       title={volume === 0 ? "Activar sonido (M)" : `Volumen ${volume}% (M)`}
     >
       {volume === 0 ? <VolumeX className="size-3.5 text-rose-300" /> : <Volume2 className="size-3.5" />}
     </GlassButton>

     {showVolumePopover && !isWide && (
       <div
         role="dialog"
         aria-label="Control de volumen"
         className="absolute bottom-10 right-0 z-40 flex w-40 items-center gap-2 rounded-xl border border-white/15 bg-[#0e141f]/95 p-2.5 shadow-2xl backdrop-blur-xl"
       >
         <button
           type="button"
           onClick={onToggleMute}
           className="flex size-7 shrink-0 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white"
           aria-label={volume === 0 ? "Activar sonido" : "Silenciar"}
         >
           {volume === 0 ? <VolumeX className="size-3.5 text-rose-300" /> : <Volume2 className="size-3.5" />}
         </button>
         <Slider
           className="flex-1 cursor-pointer"
           value={[volume]}
           max={100}
           step={1}
           variant="glass"
           onValueChange={([level]) => onVolumePreview(level)}
           onValueCommit={([level]) => onVolumeCommit(level)}
           aria-label="Volumen"
           aria-valuetext={`${volume}%`}
         />
         <span className="w-7 text-right font-mono text-[11px] tabular-nums text-white/75">{volume}%</span>
       </div>
     )}
   </div>
   ```
2. **Estructura de `NowPlaying` en 3 filas compactas en `< 640px` (`src/App.tsx:693-922`):**
   - **Fila 1 (`flex items-center gap-2.5`):** carátula `<button type="button">` (`size-10 shrink-0 rounded-xl`) + bloque texto `min-w-0 flex-1` (ya NO `max-w-[42%]`, recuperando > `200px` de lectura) con `title={current.title}` + `Live Lyric Ticker` opcional debajo + botón `Volumen` (`size-8`) + botón `Cola` (`size-8`) con badge legible (`size-4 text-[10px]`).
   - **Fila 2 (`px-0.5`):** `<InteractiveTimeline ... />` con tiempos en `text-[11px] text-white/70`.
   - **Fila 3 (`flex items-center justify-between pt-0.5`):** izquierda `Repeat` (`size-8`); centro `SkipBack` (`size-8`), `Play/Pause` (`size-10`), `SkipForward` (`size-8`); derecha `Lyrics` (`size-8`), `Audio FX` (`size-8`), `Immersive` (`size-8`). Total horizontal: `7 botones` con aire suficiente incluso en `360px` (`6 × 32 + 40 + gaps = 256px < 316px`).
3. **Posición de `ToastNotification` (`src/components/ui/ToastNotification.tsx:23`):** mover de `fixed bottom-20 right-6` a `fixed top-12 inset-x-3 mx-auto max-w-[360px] z-50` para que jamás colisione con `NowPlaying` ni con el panel desplegable de `Audio FX`.

---

### Propuesta #3: Estado vacío accionable + Sistema de contraste WCAG AA y accesibilidad

#### Mockup ASCII del primer uso (`430×660`)
```text
┌─────────────────────────────────────────────┐
│ ● Cadence  [⏱ Focus 25:00 | ▶]  [─] [□] [×] │
├─────────────────────────────────────────────┤
│ [🔍 Buscar canción o pegar enlace…] [Buscar]│
│                                             │
│                 ╭───────╮                   │
│                 │  🎧   │                   │
│                 ╰───────╯                   │
│         ¿Qué quieres escuchar hoy?          │
│    Escribe un título y pulsa Enter o        │
│    elige una mezcla para empezar ya:        │
│                                             │
│   [ ☕ Lo-Fi Estudio ]  [ 🎵 Éxitos Hoy ]   │
│   [ 🎹 Piano Focus   ]  [ 🌙 Chill Noct. ]  │
│                                             │
│   Tip: también puedes arrastrar un .mp3     │
├─────────────────────────────────────────────┤
│  [Ctrl+K] Comandos  ·  [Espacio] Play/Pausa │
└─────────────────────────────────────────────┘
```

#### Cambios exactos de layout y CSS
1. **Estado vacío accionable (`src/App.tsx:2430-2442`):** añadir 4 chips de inicio rápido que llamen a `setQuery(chip.query); runSearch(chip.query);`:
   ```tsx
   const STARTER_CHIPS = [
     { label: "Lo-Fi Estudio", query: "lofi hip hop study beats" },
     { label: "Éxitos Globales", query: "top hits 2026" },
     { label: "Piano Focus", query: "peaceful piano focus" },
     { label: "Chill Nocturno", query: "chill late night music" },
   ] as const;
   ```
   ```tsx
   <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 text-center">
     <div className="flex size-12 items-center justify-center rounded-2xl border border-teal-400/25 bg-teal-400/10 text-teal-300">
       <Headphones className="size-6" />
     </div>
     <div className="space-y-1">
       <h1 className="text-sm font-semibold text-white">¿Qué quieres escuchar hoy?</h1>
       <p className="max-w-[260px] text-xs leading-relaxed text-slate-300/80">
         Escribe un artista o pega un enlace de YouTube y pulsa <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white">Enter</kbd>.
       </p>
     </div>
     <div className="flex max-w-[300px] flex-wrap items-center justify-center gap-2">
       {STARTER_CHIPS.map((chip) => (
         <button
           key={chip.label}
           type="button"
           onClick={() => { setQuery(chip.query); runSearch(chip.query); }}
           className="min-h-8 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/90 transition-colors hover:border-teal-400/40 hover:bg-teal-400/15 hover:text-teal-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300 cursor-pointer"
         >
           {chip.label}
         </button>
       ))}
     </div>
     <p className="text-[11px] text-slate-300/70">
       También puedes arrastrar archivos <span className="font-mono">.mp3</span> o <span className="font-mono">.flac</span> aquí.
     </p>
   </div>
   ```
2. **Tokens de contraste WCAG AA y accesibilidad global (`src/index.css`):**
   - Añadir tokens semánticos legibles sobre `#0E141F` (`L = 0.007`):
     ```css
     :root {
       --text-primary: #f8fafc;               /* 17.9:1 sobre #0e141f */
       --text-secondary: rgba(226, 232, 240, 0.80); /* ~11.2:1 — reemplaza text-white/50-60 */
       --text-muted: rgba(203, 213, 225, 0.68);     /* ~7.4:1  — reemplaza text-white/35-45 */
     }

     /* Foco visible universal para navegación con teclado */
     :where(button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])):focus-visible {
       outline: 2px solid #2dd4bf;
       outline-offset: 2px;
     }

     /* Reducción global de movimiento (cubre utilidades Tailwind animate-pulse/bounce/spin) */
     @media (prefers-reduced-motion: reduce) {
       *, *::before, *::after {
         animation-duration: 0.01ms !important;
         animation-iteration-count: 1 !important;
         transition-duration: 0.01ms !important;
         scroll-behavior: auto !important;
       }
     }

     /* Reducción de transparencias (Windows Settings -> Efectos de transparencia OFF) */
     @media (prefers-reduced-transparency: reduce) {
       .glass-panel, .liquid-card, .liquid-pill, .lyrics-container {
         backdrop-filter: none !important;
         -webkit-backdrop-filter: none !important;
         background: #141a26 !important;
       }
       .mesh-blob, .lyrics-aura-background {
         display: none !important;
       }
     }
     ```
3. **Semántica de filas sin botones anidados (`src/App.tsx:290-366` y `386-460`):**
   - Cambiar `<button>` contenedor + `<div role="button">` interno por:
     ```tsx
     <li className={cn("group flex items-center gap-2 rounded-xl p-1.5 border transition-colors", isPlaying ? "bg-teal-500/12 border-teal-400/35" : "bg-white/[0.03] border-transparent hover:bg-white/[0.08] hover:border-white/12")}>
       <button type="button" onClick={onClick} disabled={isLoading} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-0.5 text-left">
         {/* carátula + título (title={track.title}) + artista (text-xs text-slate-300/80) + duración (text-[11px] text-slate-300/70) */}
       </button>
       {onAddToQueue && (
         <button
           type="button"
           onClick={onAddToQueue}
           aria-label={`Añadir ${track.title} a la cola`}
           title="Añadir a la cola"
           className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-white/75 opacity-75 transition-colors hover:bg-teal-400/20 hover:text-teal-200 hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
         >
           <Plus className="size-4" />
         </button>
       )}
     </li>
     ```
4. **`Slider` accesible en variante `glass` (`src/components/ui/slider.tsx:62-67`):** añadir `after:absolute after:-inset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-300` también cuando `variant === "glass"`.
5. **Pausa real en segundo plano (`src/App.tsx:1595-1605`):** cambiar `const isHidden = document.hidden;` por `const isHidden = document.hidden || !document.hasFocus();` para congelar `mesh-blob` y `focus-aura` apenas el usuario cambie a otra ventana en Windows.
