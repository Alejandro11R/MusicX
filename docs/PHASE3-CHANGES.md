# Cambios de Fase 3 — Usabilidad y Accesibilidad (`feat/phase3-ux`)

Documento de entrega correspondiente a las 11 tareas de la Fase 3 en la rama `feat/phase3-ux` (sin commits ni cambios en `src-tauri/` ni nuevas dependencias).

---

## Resumen por tarea

| # | Tarea | Estado | Archivos tocados |
| --- | --- | --- | --- |
| 1 | Estado vacío accionable ("Espacio de concentración") | hecha | `src/App.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts` |
| 2 | Búsqueda, recarga con resultados previos y reintento/letras | hecha | `src/App.tsx`, `src/components/lyrics/LyricsPanel.tsx` |
| 3 | Quitar `CadenceIsland` y mostrar `liveLyric` en `NowPlaying` | hecha | `src/components/player/CadenceIsland.tsx` (eliminado), `src/App.tsx`, `src/components/ui/CommandPalette.tsx` |
| 4 | Contraste y tipografía (`>= 11 px`, jerarquía y `lyrics.css`) | hecha | `src/App.tsx`, `src/components/focus/FocusStudio.tsx`, `src/components/ui/CommandPalette.tsx`, `src/components/lyrics/LyricsPanel.tsx`, `src/components/player/ImmersivePlayer.tsx`, `src/components/ui/InteractiveTimeline.tsx`, `src/styles/lyrics.css` |
| 5 | Reubicación de `ToastNotification` | hecha | `src/components/ui/ToastNotification.tsx` |
| 6 | Diálogo de confirmación al ocultar en bandeja (`X`) | hecha | `src/App.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts` |
| 7 | `ImmersivePlayer` compacto bajo `768 px` | hecha | `src/components/player/ImmersivePlayer.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts` |
| 8 | Accesibilidad de modales y `Escape` aislado | hecha | `src/components/ui/CommandPalette.tsx`, `src/components/player/ImmersivePlayer.tsx`, `src/components/lyrics/LyricsPanel.tsx` |
| 9 | Chips de atajos en `CommandPalette` | hecha | `src/components/ui/CommandPalette.tsx`, `src/App.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts` |
| 10 | Alineación de `docs/UI.md` con las teclas reales | hecha | `docs/UI.md` |
| 11 | Atributo `title={...}` en filas y vistas con truncado | hecha | `src/App.tsx`, `src/components/focus/FocusStudio.tsx`, `src/components/player/ImmersivePlayer.tsx`, `src/components/lyrics/LyricsPanel.tsx` |

---

## Detalle por tarea y cómo probarla a mano

### 1. Estado vacío accionable
- **Estado:** `hecha`.
- **Qué cambió:** Cuando no hay resultados de búsqueda ni pistas recientes en `src/App.tsx`, se muestra el título `¿Qué quieres escuchar hoy?`, la guía `Escribe un artista o pega un enlace de YouTube y pulsa Enter` y los 4 chips rápidos (`STARTER_CHIPS` en `src/lib/ux.ts`: `Lo-Fi Estudio`, `Éxitos`, `Piano Focus`, `Chill Nocturno`) que rellenan la consulta (`setQuery`) y lanzan `runSearch(chip.query)`. Se acortó el placeholder del buscador a `Buscar canción o pegar enlace…`.
- **Archivos tocados:** `src/App.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts`.
- **Prueba manual:** Abre la app sin recientes ni búsqueda activa (o limpia recientes/resultados), comprueba en `360 px` y `430 px` de ancho que el bloque y los 4 chips no desbordan y que pulsar cualquier chip ejecuta la búsqueda directamente.

### 2. Búsqueda, recarga con resultados previos y mensajes
- **Estado:** `hecha`.
- **Qué cambió:** En `src/App.tsx`, mientras `results.length > 0 && isSearching`, el listado muestra arriba el indicador `"Buscando nuevos resultados…"` y la lista `<ScrollArea>` queda atenuada con `opacity-50 pointer-events-none`. El banner de error incorpora el botón `"Reintentar"` conectado a la última búsqueda fallida (`retrySearchQuery` rastreado mediante `useEffect` sin alterar `runSearch`). En `src/components/lyrics/LyricsPanel.tsx` se reemplazó el texto de `"Consultando sidecars locales y catálogo en tiempo real"` por `"Buscando letras guardadas y en línea…"`.
- **Archivos tocados:** `src/App.tsx`, `src/components/lyrics/LyricsPanel.tsx`.
- **Prueba manual:** Realiza una búsqueda válida, lanza una segunda búsqueda y observa la atenuación + indicador superior mientras carga; provoca un error de red/búsqueda y pulsa `"Reintentar"`; abre el panel de letras durante una carga para ver el nuevo mensaje.

### 3. Eliminación de `CadenceIsland` y letra en vivo en `NowPlaying`
- **Estado:** `hecha`.
- **Qué cambió:** Se eliminó el archivo `src/components/player/CadenceIsland.tsx`, junto con su importación y renderizado en `src/App.tsx`, el estado `isIslandOpen`, el botón `"Island"` en la cabecera, el atajo `Shift+I` en `handleGlobalKeyDown` y su acción en `src/components/ui/CommandPalette.tsx`. En `NowPlaying` (`src/App.tsx`), sin modificar la estructura de 2 filas, se añadió la prop `liveLyric` (`currentHeroLyric`) para renderizar debajo del artista una sola línea truncada (`truncate pl-3 text-[11px] leading-tight text-teal-200/80`), oculta automáticamente cuando `isLyricsOpen` es verdadero.
- **Archivos tocados:** `src/components/player/CadenceIsland.tsx` (eliminado), `src/App.tsx`, `src/components/ui/CommandPalette.tsx`.
- **Prueba manual:** Reproduce una pista con letra sincronizada; verifica que ya no existe el botón `"Island"` ni responde `Shift+I`, que la línea en vivo aparece debajo del artista en `NowPlaying` y que desaparece al abrir el panel de letras (`Y`).

### 4. Contraste y tipografía
- **Estado:** `hecha`.
- **Qué cambió:** Se elevaron textos menores a 11 px (`text-[9px]`, `text-[9.5px]`, `text-[10px]`, `text-[10.5px]`) a `text-[11px]` —dejando únicamente en `text-[10px]` el badge contador de cola en `src/App.tsx`— y se ajustaron opacidades por debajo del mínimo (`text-white/60` terciario, `text-white/70` secundario) en `src/App.tsx`, `src/components/focus/FocusStudio.tsx`, `src/components/ui/CommandPalette.tsx`, `src/components/lyrics/LyricsPanel.tsx`, además de `src/components/player/ImmersivePlayer.tsx` y `src/components/ui/InteractiveTimeline.tsx`. En `src/styles/lyrics.css`, `.lyric-line-future` pasó a `color: rgba(255, 255, 255, 0.7); opacity: 0.42; filter: blur(0.8px);`, junto con `.lyrics-track-artist` (`rgba(255, 255, 255, 0.72)`), `.lyrics-empty-state` (`rgba(255, 255, 255, 0.7)`) y `.lyrics-empty-icon` (`rgba(255, 255, 255, 0.6)`).
- **Archivos tocados:** `src/App.tsx`, `src/components/focus/FocusStudio.tsx`, `src/components/ui/CommandPalette.tsx`, `src/components/lyrics/LyricsPanel.tsx`, `src/components/player/ImmersivePlayer.tsx`, `src/components/ui/InteractiveTimeline.tsx`, `src/styles/lyrics.css`.
- **Prueba manual:** Recorre biblioteca, Focus Studio, paleta de comandos (`Ctrl+K`), panel de letras y reproductor inmersivo en `360 px` y `430 px` comprobando legibilidad de etiquetas secundarias y versos futuros.

### 5. `ToastNotification` arriba y centrado
- **Estado:** `hecha`.
- **Qué cambió:** El contenedor del toast pasó a `fixed top-12 inset-x-3 mx-auto max-w-[360px] z-50` para no tapar `NowPlaying`, y el botón de cierre ajustó su contraste a `text-white/60`.
- **Archivos tocados:** `src/components/ui/ToastNotification.tsx`.
- **Prueba manual:** Dispara un toast (p. ej. añadir/quitar de la cola o deshacer) y comprueba en ventana de `360 px` que aparece arriba centrado sin cubrir la barra inferior de reproducción.

### 6. Diálogo de primer cierre a bandeja (`X`)
- **Estado:** `hecha`.
- **Qué cambió:** Al pulsar el botón `X` de la cabecera mientras `shouldShowTrayHint(window.localStorage)` (`src/lib/ux.ts`) devuelve `true`, en vez de ocultar directamente la ventana, se muestra un `Dialog` de `radix-ui` con el texto `"Cadence seguirá sonando en la bandeja del sistema. Para cerrarla del todo: clic derecho en el icono de la bandeja → Salir de Cadence"` y los botones `"Entendido, ocultar"` (registra `"cadence_tray_hint_seen"` vía `markTrayHintSeen` y llama a `getCurrentWindow().hide()`) y `"Salir ahora"` (invoca `quit()`).
- **Archivos tocados:** `src/App.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts`.
- **Prueba manual:** Con `localStorage.removeItem("cadence_tray_hint_seen")`, pulsa `X` en la ventana Tauri: debe abrirse el diálogo; al pulsar `"Entendido, ocultar"`, la ventana se oculta y en pulsaciones posteriores de `X` ya se oculta directo sin mostrar el diálogo; `"Salir ahora"` cierra la app.

### 7. `ImmersivePlayer` responsivo (`< 768 px` vs `>= 768 px`)
- **Estado:** `hecha`.
- **Qué cambió:** Mediante `resolveImmersivePanels` (`src/lib/ux.ts`), por debajo de `768 px` el modo inmersivo reemplaza las columnas apiladas por pestañas segmentadas `"Portada"` / `"Letras"` y coloca los presets de audio dentro de un chip plegable (`"Audio: ..."`). A partir de `768 px` conserva las 2 columnas simultáneas.
- **Archivos tocados:** `src/components/player/ImmersivePlayer.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts`.
- **Prueba manual:** Abre el modo inmersivo (`I`) en ancho `360–430 px`, alterna entre `"Portada"` y `"Letras"` y despliega el chip `"Audio: ..."`; luego agranda la ventana por encima de `768 px` para comprobar el regreso a 2 columnas.

### 8. Accesibilidad de modales y aislamiento de `Escape`
- **Estado:** `hecha`.
- **Qué cambió:** `CommandPalette` e `ImmersivePlayer` utilizan `Dialog` de `radix-ui` (`role="dialog"`, `aria-modal="true"`, `aria-label`), atrapando el foco mientras están abiertos y restaurándolo al elemento disparador al cerrarse. El buscador manual de letras en `LyricsPanel` también usa `Dialog` de `radix-ui` y en su manejo de `Escape` (`onEscapeKeyDown` / `onKeyDown`) ejecuta `e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopPropagation(); closeSearch()` para cerrar solo ese formulario sin cerrar el panel ni otros listeners en `document`.
- **Archivos tocados:** `src/components/ui/CommandPalette.tsx`, `src/components/player/ImmersivePlayer.tsx`, `src/components/lyrics/LyricsPanel.tsx`.
- **Prueba manual:** Abre `CommandPalette` (`Ctrl+K`) e `ImmersivePlayer` (`I`), navega con `Tab` verificando que el foco no sale del modal y pulsa `Esc` para confirmar que el foco vuelve al control previo; en `LyricsPanel`, abre la búsqueda manual de letras y pulsa `Esc` comprobando que únicamente se cierra el diálogo de búsqueda manual.

### 9. Chips de atajos en `CommandPalette`
- **Estado:** `hecha`.
- **Qué cambió:** Cada fila con atajo en `src/components/ui/CommandPalette.tsx` muestra un chip alineado a la derecha (`Espacio`, `N`, `P`, `Q`, `Y`, `I`, `L`, `M`, `Shift+F`, `/` y `Ctrl+K` / `⌘K` calculado con `formatCommandShortcut(isMac)`). Se pasaron las props `onToggleLyrics`, `isLyricsOpen`, `onFocusSearch` e `isMac` desde `src/App.tsx`.
- **Archivos tocados:** `src/components/ui/CommandPalette.tsx`, `src/App.tsx`, `src/lib/ux.ts`, `src/lib/ux.test.ts`.
- **Prueba manual:** Abre la paleta con `Ctrl+K` (o el botón correspondiente) y comprueba que cada acción lista su atajo en un chip derecho y que alternar letras o enfocar búsqueda funciona desde la paleta.

### 10. Documentación de atajos en `docs/UI.md`
- **Estado:** `hecha`.
- **Qué cambió:** Se actualizaron las secciones de atajos globales, Focus Studio y Modo Inmersivo en `docs/UI.md` para reflejar `Y` (letras), `L` (bucle), `I` (inmersivo), `M` (silenciar), `←/→` (±5 s), `/` (buscar), `Shift+F` (Focus), `F` (iniciar/pausar temporizador), `Ctrl+K`/`Cmd+K` (Command Palette), `Ctrl+Q`/`Cmd+Q` (salir) y `Escape`, eliminando la entrada inexistente de `↑/↓` para volumen y corrigiendo `L -> Y` en Modo Inmersivo.
- **Archivos tocados:** `docs/UI.md`.
- **Prueba manual:** Contrasta la lista de atajos en `docs/UI.md` contra `handleGlobalKeyDown` en `src/App.tsx` y los chips en `CommandPalette`.

### 11. Atributo `title={...}` con títulos completos
- **Estado:** `hecha`.
- **Qué cambió:** Se añadió `title={...}` en filas de resultados (`SearchResultItem`), recientes (`RecentTrackItem`), cola (`QueuePanel`), `AlbumHero` y `NowPlayingMiniDock` en `src/App.tsx`, además de `FocusMusicCard` y `FocusNowPlayingDock` (`src/components/focus/FocusStudio.tsx`), títulos/candidatos en `src/components/player/ImmersivePlayer.tsx` y candidatos en `src/components/lyrics/LyricsPanel.tsx`.
- **Archivos tocados:** `src/App.tsx`, `src/components/focus/FocusStudio.tsx`, `src/components/player/ImmersivePlayer.tsx`, `src/components/lyrics/LyricsPanel.tsx`.
- **Prueba manual:** Pasa el puntero sobre títulos largos truncados en resultados, recientes y cola y verifica que el tooltip nativo muestra el texto completo.

---

## Verificación ejecutada

Comandos corridos desde la raíz `/home/xalejo/Documentos/Proyectos/cadence` después de la última edición de código y documentación de interfaz:

1. **`npx tsc --noEmit -p .`**
   - Resultado: código de salida `0` (sin errores ni salidas de diagnóstico).

2. **`npm test`** (`vitest run`)
   - Resultado: código de salida `0`.
   - Salida resumida: `Test Files 10 passed (10)`, `Tests 117 passed (117)` en `14.49s` (incluye los 6 nuevos tests de `src/lib/ux.test.ts`: `STARTER_CHIPS`, `tray hint storage helpers`, `formatCommandShortcut` y `resolveImmersivePanels`; además de los 7 archivos restantes de `src/lib/` y 2 suites espejo existentes dentro de `.git/gentle-ai/candidate-views/bf382b72-0b8f-4bde-bcea-6a03fe591740/`).

3. **`npm run build`** (`tsc && vite build`)
   - Resultado: código de salida `0`.
   - Salida resumida: `1922 modules transformed`, construido en `18.21s`:
     - `dist/index.html` — `0.47 kB │ gzip: 0.31 kB`
     - `dist/assets/index-Cpk0J_pK.css` — `118.03 kB │ gzip: 19.64 kB`
     - `dist/assets/index-B_pVVPCV.js` — `443.91 kB │ gzip: 130.46 kB`

> **Nota de alcance:** No se ejecutó una sesión interactiva de Tauri/WebView ni pruebas E2E en navegador; las pruebas de comportamiento visual en `360 px` / `430 px`, interacción real con bandeja del sistema y flujo de foco en modales quedan descritas en los pasos de prueba manual.
