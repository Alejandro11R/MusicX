use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{broadcast, watch, Mutex, RwLock};
use tokio::time::{sleep, Instant};

use crate::errors::CadenceError;
use crate::models::player_state::{AudioPreset, PlaybackStatus, PlayerState};
use crate::models::search_result::SearchResult;
use crate::services::mpv_event::{MpvEvent, MpvPlayer, MpvStatus};
use crate::services::session::{LastSession, SessionSnapshot, SessionStore};
use crate::services::yt_dlp::{is_youtube_video_id, YtDlpService};

/// Cuántas veces intentamos resolver de nuevo la URL de un track cuando
/// mpv falla al abrirlo (típicamente un 403 por URL firmada expirada).
const MAX_URL_RETRIES: u32 = 2;
const URL_RETRY_DELAY: Duration = Duration::from_millis(350);
const RADIO_BATCH: usize = 10;
const RADIO_HISTORY: usize = 50;
const SESSION_DEBOUNCE: Duration = Duration::from_secs(2);
const SESSION_PROGRESS: Duration = Duration::from_secs(10);

/// Controlador de playback rápido (pause, resume, seek, volume, loop).
/// No hace operaciones pesadas (yt-dlp).
#[derive(Clone)]
pub struct PlaybackController {
    mpv: Arc<MpvPlayer>,
}

impl PlaybackController {
    pub fn new(mpv: Arc<MpvPlayer>) -> Self {
        Self { mpv }
    }

    pub async fn pause(&self) -> Result<(), CadenceError> {
        self.mpv.pause().await
    }

    pub async fn resume(&self) -> Result<(), CadenceError> {
        self.mpv.resume().await
    }

    pub async fn stop(&self) -> Result<(), CadenceError> {
        self.mpv.stop().await
    }

    pub async fn set_volume(&self, level: f64) -> Result<(), CadenceError> {
        self.mpv.set_volume(level).await
    }

    pub async fn seek(&self, position_seconds: f64) -> Result<(), CadenceError> {
        self.mpv.seek(position_seconds).await
    }

    pub async fn set_loop(&self, enabled: bool) -> Result<(), CadenceError> {
        self.mpv.set_loop(enabled).await
    }

    pub async fn set_audio_filter(&self, filter: &str) -> Result<(), CadenceError> {
        self.mpv.set_audio_filter(filter).await
    }

    pub async fn set_speed(&self, speed: f64) -> Result<(), CadenceError> {
        self.mpv.set_speed(speed).await
    }

    pub async fn set_media_title(&self, title: &str) -> Result<(), CadenceError> {
        self.mpv.set_media_title(title).await
    }

    /// Obtiene estado instantáneo (sin IPC).
    pub fn status(&self) -> MpvStatus {
        self.mpv.status()
    }

    /// Suscribe a eventos de mpv.
    pub fn subscribe_events(&self) -> broadcast::Receiver<MpvEvent> {
        self.mpv.subscribe_events()
    }

    /// Suscribe a cambios de estado (watch channel).
    pub fn subscribe_status(&self) -> watch::Receiver<MpvStatus> {
        self.mpv.subscribe_status()
    }
}

/// Resolvedor de tracks con yt-dlp (operaciones pesadas).
#[derive(Clone)]
pub struct TrackResolver {
    yt_dlp: Arc<YtDlpService>,
    #[cfg(test)]
    gate: Option<Arc<ResolutionGate>>,
    #[cfg(test)]
    radio_fixture: Option<Arc<RadioFixture>>,
}

#[cfg(test)]
struct RadioFixture {
    results: Vec<SearchResult>,
    failure: bool,
    gate: Option<ResolutionGate>,
    calls: AtomicU32,
    completed: tokio::sync::Notify,
}

#[cfg(test)]
struct ResolutionGate {
    entered: tokio::sync::Notify,
    release: tokio::sync::Semaphore,
}

impl TrackResolver {
    pub fn new(yt_dlp: Arc<YtDlpService>) -> Self {
        Self {
            yt_dlp,
            #[cfg(test)]
            gate: None,
            #[cfg(test)]
            radio_fixture: None,
        }
    }

    pub async fn resolve_audio(&self, video_id: &str) -> Result<String, CadenceError> {
        #[cfg(test)]
        if self.radio_fixture.is_some() && is_youtube_video_id(video_id) {
            return Ok(format!("https://audio.test/{video_id}"));
        }
        #[cfg(test)]
        if video_id == "local:/blocked.wav" {
            if let Some(gate) = &self.gate {
                gate.entered.notify_one();
                if let Ok(permit) = gate.release.acquire().await {
                    permit.forget();
                }
            }
        }
        #[cfg(test)]
        if video_id == "local:/resolution-error.wav" {
            return Err(CadenceError::QueueError {
                message: "test resolution failure".into(),
            });
        }
        if video_id.starts_with("local:") {
            let path = video_id.trim_start_matches("local:");
            return Ok(path.to_string());
        }
        if video_id.starts_with("file://") {
            let path = video_id.trim_start_matches("file://");
            return Ok(path.to_string());
        }
        if std::path::Path::new(video_id).is_file() {
            return Ok(video_id.to_string());
        }
        self.yt_dlp.resolve_audio(video_id).await
    }

    pub async fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchResult>, CadenceError> {
        self.yt_dlp.search(query, limit).await
    }

    async fn radio(&self, seed: &str, limit: u32) -> Result<Vec<SearchResult>, CadenceError> {
        #[cfg(test)]
        if let Some(fixture) = &self.radio_fixture {
            fixture.calls.fetch_add(1, Ordering::SeqCst);
            if let Some(gate) = &fixture.gate {
                gate.entered.notify_one();
                if let Ok(permit) = gate.release.acquire().await {
                    permit.forget();
                }
            }
            return if fixture.failure {
                Err(CadenceError::YtDlpTimeout)
            } else {
                Ok(fixture.results.clone())
            };
        }
        self.yt_dlp.radio(seed, limit).await
    }

    /// Descarta la URL cacheada de un video para forzar una resolución nueva.
    pub fn invalidate(&self, video_id: &str) {
        self.yt_dlp.invalidate(video_id);
    }
}

/// Estado de la máquina de estados del reproductor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub enum PlayerMode {
    Stopped,
    Loading,
    Playing,
    Paused,
}

/// Elemento dentro de la cola de reproducción.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq)]
pub struct QueueItem {
    pub id: String,
    pub track: SearchResult,
}

/// Eventos internos del orquestador.
///
/// Se serializan como `{ "type": "...", "data": ... }` para que el frontend
/// pueda hacer un switch discriminado sin mirar el nombre del variant.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", content = "data")]
pub enum OrchestratorEvent {
    TrackStarted(SearchResult),
    TrackEnded {
        reason: String,
    },
    PlaybackError(String),
    StateChanged(PlayerMode),
    ConnectionChanged {
        connected: bool,
    },
    QueueUpdated(Vec<QueueItem>),
    RadioChanged(bool),
    ShuffleChanged(bool),
    AudioPresetChanged(crate::models::player_state::AudioPreset),
    SpeedChanged(f64),
    /// Tick periódico para mover la barra de progreso sin polling desde el
    /// frontend (2 Hz).
    Progress {
        position_seconds: f64,
        duration_seconds: f64,
    },
}

fn store_f64(atomic: &AtomicU64, value: f64) {
    atomic.store(value.to_bits(), Ordering::SeqCst);
}

fn load_f64(atomic: &AtomicU64) -> f64 {
    f64::from_bits(atomic.load(Ordering::SeqCst))
}

/// `loadfile` y `stop` abortan el archivo anterior y mpv emite `end-file` con
/// reason `"stop"`; actuar sobre ese evento borraría el track que acabamos de
/// cargar. `"quit"` llega al apagar mpv y tampoco es un final real.
fn is_abort_reason(reason: &str) -> bool {
    matches!(reason, "stop" | "quit")
}

struct RadioRequest {
    intent: u64,
    // EOF can take over a request that was started to prefill the queue.
    autoplay: Arc<AtomicBool>,
}

struct SessionSeek {
    intent: u64,
    load_id: u64,
    last: LastSession,
    file_loaded: bool,
    duration: Option<f64>,
}

/// Orquestador principal: coordina controller, resolver, estado y eventos.
pub struct PlayerOrchestrator {
    controller: PlaybackController,
    resolver: TrackResolver,
    current_track: RwLock<Option<SearchResult>>,
    mode: RwLock<PlayerMode>,
    event_tx: broadcast::Sender<OrchestratorEvent>,
    /// Volumen deseado por el usuario (se re-aplica en cada load/reconexión).
    desired_volume: AtomicU64,
    /// Loop deseado por el usuario (no dependemos del estado de mpv).
    desired_loop: AtomicBool,
    /// Si el usuario pausó; se usa para restaurar tras una reconexión.
    desired_paused: AtomicBool,
    /// Última posición conocida, para reanudar tras reconectar.
    last_position: AtomicU64,
    /// Evita recuperaciones/reconexiones concurrentes.
    recovering: Mutex<()>,
    recovery_attempts: AtomicU32,
    load_id: AtomicU64,
    /// `subscribe_events` es idempotente.
    events_subscribed: AtomicBool,
    queue: RwLock<Vec<QueueItem>>,
    current_queue_index: RwLock<Option<usize>>,
    /// Navigation follows the latest selected entry while its URL resolves.
    pending_queue_entry: RwLock<Option<(u64, String)>>,
    /// A removed active entry leaves a gap immediately before its successor.
    queue_gap: AtomicBool,
    intent: AtomicU64,
    loaded_intent: AtomicU64,
    effects: Mutex<()>,
    queue_id_counter: AtomicU64,
    radio_enabled: AtomicBool,
    shuffle_enabled: AtomicBool,
    radio_request: Mutex<Option<RadioRequest>>,
    recent_video_ids: Mutex<VecDeque<String>>,
    session: Option<SessionStore>,
    session_seek: Mutex<Option<SessionSeek>>,
    // Desired settings are retained for restoration even if an IPC command fails.
    desired_audio_preset: RwLock<AudioPreset>,
    desired_speed: AtomicU64,
    applied_audio_preset: RwLock<AudioPreset>,
    applied_speed: AtomicU64,
    mpv_events: Mutex<broadcast::Receiver<MpvEvent>>,
    _mpv_status_rx: watch::Receiver<MpvStatus>,
    lyrics: Option<Arc<crate::services::lyrics::LyricsService>>,
}

impl PlayerOrchestrator {
    pub fn new(
        controller: PlaybackController,
        resolver: TrackResolver,
        mpv_events: broadcast::Receiver<MpvEvent>,
        mpv_status_rx: watch::Receiver<MpvStatus>,
        lyrics: Option<Arc<crate::services::lyrics::LyricsService>>,
    ) -> Self {
        let (event_tx, _) = broadcast::channel(64);
        let initial_status = controller.status();
        Self {
            controller,
            resolver,
            current_track: RwLock::new(None),
            mode: RwLock::new(PlayerMode::Stopped),
            event_tx,
            desired_volume: AtomicU64::new(
                (if initial_status.volume > 0.0 {
                    initial_status.volume
                } else {
                    100.0
                })
                .to_bits(),
            ),
            desired_loop: AtomicBool::new(initial_status.looping),
            desired_paused: AtomicBool::new(false),
            last_position: AtomicU64::new(0.0f64.to_bits()),
            recovering: Mutex::new(()),
            recovery_attempts: AtomicU32::new(0),
            load_id: AtomicU64::new(0),
            events_subscribed: AtomicBool::new(false),
            queue: RwLock::new(Vec::new()),
            current_queue_index: RwLock::new(None),
            pending_queue_entry: RwLock::new(None),
            queue_gap: AtomicBool::new(false),
            intent: AtomicU64::new(0),
            loaded_intent: AtomicU64::new(0),
            effects: Mutex::new(()),
            queue_id_counter: AtomicU64::new(1),
            radio_enabled: AtomicBool::new(true),
            shuffle_enabled: AtomicBool::new(false),
            radio_request: Mutex::new(None),
            recent_video_ids: Mutex::new(VecDeque::with_capacity(RADIO_HISTORY)),
            session: None,
            session_seek: Mutex::new(None),
            desired_audio_preset: RwLock::new(AudioPreset::Normal),
            desired_speed: AtomicU64::new(1.0f64.to_bits()),
            applied_audio_preset: RwLock::new(AudioPreset::Normal),
            applied_speed: AtomicU64::new(1.0f64.to_bits()),
            mpv_events: Mutex::new(mpv_events),
            _mpv_status_rx: mpv_status_rx,
            lyrics,
        }
    }

    /// Inicia el loop de eventos de mpv -> orquestador.
    pub fn spawn_event_loop(self: Arc<Self>) {
        tokio::spawn(self.run_event_loop());
    }

    /// Emite `Progress` a 2 Hz mientras hay un track cargado. Así la barra de
    /// progreso es fluida sin que el frontend haga polling de `state()`.
    pub fn spawn_progress_ticker(self: Arc<Self>) {
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(500));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                ticker.tick().await;
                if self.current_track.read().await.is_none() {
                    continue;
                }
                let state = self.get_state().await;
                let _ = self.event_tx.send(OrchestratorEvent::Progress {
                    position_seconds: state.position_seconds,
                    duration_seconds: state.duration_seconds,
                });
            }
        });
    }

    async fn with_restored_session(mut self, path: PathBuf) -> Self {
        let read_path = path.clone();
        let snapshot = tokio::task::spawn_blocking(move || SessionSnapshot::load(&read_path)).await;
        let mut last = None;
        if let Ok(Some(snapshot)) = snapshot {
            let queue = snapshot
                .queue
                .into_iter()
                .map(|track| self.new_queue_item(track))
                .collect();
            *self.queue.get_mut() = queue;
            let volume = snapshot.volume.clamp(0.0, 100.0);
            store_f64(&self.desired_volume, volume);
            self.radio_enabled
                .store(snapshot.radio_enabled, Ordering::SeqCst);
            self.shuffle_enabled
                .store(snapshot.shuffle_enabled, Ordering::SeqCst);
            last = snapshot.last_track.map(|track| LastSession {
                track,
                position_seconds: snapshot.last_position_seconds.max(0.0),
            });
            if self.is_connected() {
                if let Err(err) = self.controller.set_volume(volume).await {
                    tracing::warn!(error = %err, "could not restore session volume");
                }
            }
        }
        self.session = Some(SessionStore::new(path, last));
        self
    }

    async fn run_session_saves(self: Arc<Self>) {
        let Some(session) = &self.session else { return };
        let mut progress =
            tokio::time::interval_at(Instant::now() + SESSION_PROGRESS, SESSION_PROGRESS);
        progress.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let debounce = sleep(SESSION_DEBOUNCE);
        tokio::pin!(debounce);
        let mut dirty = false;
        while !session.closed.load(Ordering::SeqCst) {
            tokio::select! {
                _ = session.changed.notified() => {
                    dirty = true;
                    debounce.as_mut().reset(Instant::now() + SESSION_DEBOUNCE);
                }
                _ = &mut debounce, if dirty => {
                    dirty = false;
                    self.save_session(false).await;
                }
                _ = progress.tick() => {
                    let playing = *self.mode.read().await == PlayerMode::Playing;
                    if playing {
                        self.save_session(false).await;
                    }
                }
            }
        }
    }

    fn session_changed(&self) {
        if let Some(session) = &self.session {
            session.changed.notify_one();
        }
    }

    async fn save_session(&self, final_save: bool) {
        let Some(session) = &self.session else { return };
        if final_save {
            session.closed.store(true, Ordering::SeqCst);
            session.changed.notify_one();
        }
        let _saving = session.saving.lock().await;
        if final_save || !session.closed.load(Ordering::SeqCst) {
            let queue = self
                .queue
                .read()
                .await
                .iter()
                .map(|item| item.track.clone())
                .collect();
            let last = session.last.read().await.clone();
            let snapshot = SessionSnapshot::new(
                queue,
                load_f64(&self.desired_volume),
                last,
                self.radio_enabled.load(Ordering::SeqCst),
                self.shuffle_enabled.load(Ordering::SeqCst),
            );
            session.write(snapshot).await;
        }
    }

    async fn remember_position(&self, position: f64) {
        if let Some(session) = &self.session {
            let current = self.current_track.read().await;
            if let Some(last) = session.last.write().await.as_mut() {
                if current.as_ref() == Some(&last.track) {
                    last.position_seconds = position;
                }
            }
        }
    }

    pub async fn get_last_session(&self) -> Option<LastSession> {
        let last = self.session.as_ref()?.last.read().await.clone()?;
        last.is_available().then_some(last)
    }

    pub async fn resume_session(self: &Arc<Self>) -> Result<(), CadenceError> {
        let expected = self.intent.load(Ordering::SeqCst);
        let Some(last) = self.get_last_session().await else {
            return Ok(());
        };
        let Some(intent) = self.begin_intent(Some(expected)) else {
            return Ok(());
        };
        self.play_with_intent(last.track.clone(), None, intent, Some(last))
            .await
    }

    // Only seek after mpv loads the intended file. A newer play or Stop owns
    // playback even if its URL is still resolving.
    async fn apply_session_seek(&self, load_id: u64, file_loaded: bool, duration: Option<f64>) {
        let mut pending = self.session_seek.lock().await;
        let Some(seek) = pending.as_mut() else { return };
        if !self.owns(seek.intent) || seek.load_id != load_id {
            *pending = None;
            return;
        }
        seek.file_loaded |= file_loaded;
        if let Some(duration) = duration.filter(|duration| duration.is_finite() && *duration > 0.0)
        {
            seek.duration = Some(duration);
        }
        if !seek.file_loaded {
            return;
        }
        let Some(duration) = seek.duration else {
            return;
        };
        let target = seek.last.seek_position(duration);
        let intent = seek.intent;
        *pending = None;
        if let Some(position) = target.filter(|_| self.owns(intent)) {
            match self.controller.seek(position).await {
                Ok(()) => {
                    store_f64(&self.last_position, position);
                    self.remember_position(position).await;
                    self.session_changed();
                }
                Err(err) => {
                    tracing::warn!(error = %err, "could not seek to saved session position")
                }
            }
        }
    }

    async fn run_event_loop(self: Arc<Self>) {
        // Keep events arriving during startup, including a lenient reconnect.
        let mut events = self.mpv_events.lock().await;
        loop {
            match events.recv().await {
                Ok(event) => self.handle_mpv_event(event).await,
                Err(broadcast::error::RecvError::Closed) => break,
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    tracing::warn!("Orchestrator event loop lagged, catching up");
                    continue;
                }
            }
        }
    }

    async fn handle_mpv_event(self: &Arc<Self>, event: MpvEvent) {
        use MpvEvent::*;
        match event {
            PositionChanged {
                position_seconds,
                load_id,
            } => {
                if position_seconds.is_finite()
                    && position_seconds >= 0.0
                    && load_id.is_none_or(|id| id == self.load_id.load(Ordering::SeqCst))
                {
                    store_f64(&self.last_position, position_seconds);
                    if self.session.is_some() {
                        let _effects = self.effects.lock().await;
                        if load_id == Some(self.load_id.load(Ordering::SeqCst)) {
                            self.remember_position(position_seconds).await;
                        }
                    }
                }
            }
            DurationChanged {
                duration_seconds,
                load_id,
            } if self.session.is_some() => {
                let _effects = self.effects.lock().await;
                if let Some(load_id) =
                    load_id.filter(|id| *id == self.load_id.load(Ordering::SeqCst))
                {
                    self.apply_session_seek(load_id, false, Some(duration_seconds))
                        .await;
                }
            }
            PauseChanged { paused } => {
                let mut mode = self.mode.write().await;
                if matches!(*mode, PlayerMode::Playing | PlayerMode::Paused) {
                    let new_mode = if paused {
                        PlayerMode::Paused
                    } else {
                        PlayerMode::Playing
                    };
                    if *mode != new_mode {
                        *mode = new_mode;
                        let _ = self
                            .event_tx
                            .send(OrchestratorEvent::StateChanged(new_mode));
                    }
                }
            }
            FileLoaded { load_id } => {
                let _effects = self.effects.lock().await;
                let intent = self.intent.load(Ordering::SeqCst);
                if self.owns(self.loaded_intent.load(Ordering::SeqCst))
                    && self.load_id.load(Ordering::SeqCst) == load_id
                {
                    self.recovery_attempts.store(0, Ordering::SeqCst);
                    if self.session.is_some() {
                        self.apply_session_seek(load_id, true, None).await;
                    }
                    if self
                        .next_queue_item(&self.queue.read().await)
                        .await
                        .is_none()
                    {
                        if let Some(seed) = self
                            .current_track
                            .read()
                            .await
                            .clone()
                            .filter(|track| self.can_start_radio(&track.id))
                        {
                            self.start_radio_refill(seed.id, intent, false).await;
                        }
                    }
                }
            }
            EndFile {
                reason,
                position_seconds,
                error,
                load_id,
            } => {
                self.handle_end_file(reason, error, load_id, position_seconds)
                    .await;
            }
            Disconnected => {
                // The supervisor replaces mpv after losing the connection.
                let _effects = self.effects.lock().await;
                *self.applied_audio_preset.write().await = AudioPreset::Normal;
                store_f64(&self.applied_speed, 1.0);
                let _ = self
                    .event_tx
                    .send(OrchestratorEvent::ConnectionChanged { connected: false });
                tracing::warn!("mpv disconnected");
            }
            Reconnected => {
                let _ = self
                    .event_tx
                    .send(OrchestratorEvent::ConnectionChanged { connected: true });
                tracing::info!("mpv reconnected; restoring playback state");
                let this = self.clone();
                tokio::spawn(async move {
                    this.restore_after_reconnect().await;
                });
            }
            // position/volume/loop se leen del watch channel; no hay nada que
            // propagar por el bus de eventos del orquestador.
            _ => {}
        }
    }

    async fn handle_end_file(
        self: &Arc<Self>,
        reason: String,
        error: Option<String>,
        load_id: Option<u64>,
        position_seconds: Option<f64>,
    ) {
        if is_abort_reason(&reason) {
            tracing::debug!(reason = %reason, "ignoring aborted file (loadfile/stop)");
            return;
        }

        let (intent, track) = {
            let _effects = self.effects.lock().await;
            let intent = self.intent.load(Ordering::SeqCst);
            if self.loaded_intent.load(Ordering::SeqCst) != intent
                || load_id.is_some_and(|id| id != self.load_id.load(Ordering::SeqCst))
            {
                return;
            }
            if let Some(position) = position_seconds.filter(|p| p.is_finite() && *p >= 0.0) {
                store_f64(&self.last_position, position);
                self.remember_position(position).await;
            }
            (intent, self.current_track.read().await.clone())
        };
        let failed = reason == "error" || error.is_some();

        if failed {
            tracing::warn!(reason = %reason, error = ?error, "mpv failed to play current track");
            if let Some(track) = track {
                let position = load_f64(&self.last_position);
                self.recover_track(track, position, intent).await;
                return;
            }
        }

        tracing::info!(reason = %reason, "Track ended");
        if track.is_some() {
            let _ = self.event_tx.send(OrchestratorEvent::TrackEnded {
                reason: reason.clone(),
            });
        }

        // Si el tema terminó normalmente y no estamos en bucle, intentamos auto-avanzar la cola.
        if reason == "eof" && !self.desired_loop.load(Ordering::SeqCst) {
            let _effects = self.effects.lock().await;
            if !self.owns(intent) {
                return;
            }
            let next = self.next_queue_item(&self.queue.read().await).await;
            if let Some(item) = next {
                drop(_effects);
                let _ = self
                    .play_entry_owned(item.track, Some(item.id), Some(intent))
                    .await;
                return;
            }
            if let Some(seed) = track.filter(|track| self.can_start_radio(&track.id)) {
                self.clear_finished_track().await;
                self.start_radio_refill(seed.id, intent, true).await;
                return;
            }
            drop(_effects);
            let _ = self.stop_owned(Some(intent)).await;
            return;
        }

        let _effects = self.effects.lock().await;
        if !self.owns(intent) {
            return;
        }
        self.clear_finished_track().await;
    }

    async fn clear_finished_track(&self) {
        *self.current_track.write().await = None;
        if self.session.is_some() {
            *self.session_seek.lock().await = None;
        }
        self.desired_paused.store(false, Ordering::SeqCst);
        store_f64(&self.last_position, 0.0);
        self.set_mode(PlayerMode::Stopped).await;
        self.session_changed();
    }

    /// Una URL firmada caducó o el stream falló: invalidamos caché, resolvemos
    /// de nuevo y reanudamos desde la última posición conocida.
    async fn recover_track(&self, track: SearchResult, position: f64, intent: u64) {
        let Ok(_recovery) = self.recovering.try_lock() else {
            return;
        };
        self.retry_playback(track, position, intent, false).await;
    }

    /// mpv se reinició: re-aplicamos volumen/loop y, si había un track,
    /// volvemos a cargarlo en la posición donde estaba.
    async fn restore_after_reconnect(&self) {
        let intent = self.intent.load(Ordering::SeqCst);
        let _recovery = self.recovering.lock().await;
        if !self.owns(intent) || self.loaded_intent.load(Ordering::SeqCst) != intent {
            return;
        }

        let track = self.current_track.read().await.clone();
        if let Some(track) = track {
            let position = load_f64(&self.last_position);
            self.retry_playback(track, position, intent, true).await;
        } else {
            let _effects = self.effects.lock().await;
            if self.owns(intent) {
                let _ = self.apply_desired_output().await;
            }
        }
    }

    async fn retry_playback(
        &self,
        track: SearchResult,
        position: f64,
        intent: u64,
        reconnecting: bool,
    ) {
        loop {
            let attempt = {
                let _effects = self.effects.lock().await;
                if !self.owns(intent)
                    || self.loaded_intent.load(Ordering::SeqCst) != intent
                    || self.current_track.read().await.is_none()
                {
                    return;
                }
                let attempt = self.recovery_attempts.load(Ordering::SeqCst);
                if attempt >= MAX_URL_RETRIES {
                    self.clear_finished_track().await;
                    let _ = self.event_tx.send(OrchestratorEvent::PlaybackError(
                        "Couldn't restore playback. Try playing the track again.".into(),
                    ));
                    return;
                }
                self.recovery_attempts.store(attempt + 1, Ordering::SeqCst);
                attempt
            };
            if attempt > 0 {
                sleep(URL_RETRY_DELAY * attempt).await;
            }
            if !self.owns(intent) {
                return;
            }
            if !reconnecting || attempt > 0 {
                self.resolver.invalidate(&track.id);
            }
            let resolved = self.resolver.resolve_audio(&track.id).await;
            let _effects = self.effects.lock().await;
            if !self.owns(intent) {
                return;
            }
            let restored = async {
                self.load_track(&resolved?).await?;
                if !self.owns(intent) {
                    return Ok(false);
                }
                if let Err(err) = self.apply_desired_output().await {
                    tracing::warn!(error = %err, "could not restore audio settings");
                }
                if position > 1.0 {
                    if let Err(err) = self.controller.seek(position).await {
                        tracing::warn!(error = %err, "could not restore position");
                    }
                }
                self.apply_desired_pause().await
            }
            .await;
            if !self.owns(intent) {
                return;
            }
            match restored {
                Ok(paused) => {
                    self.publish_pause_mode(paused).await;
                    if !reconnecting {
                        let _ = self.event_tx.send(OrchestratorEvent::TrackStarted(track));
                    }
                    return;
                }
                Err(err) => {
                    tracing::warn!(video_id = %track.id, attempt, reconnecting, error = %err,
                        "could not restore playback");
                }
            }
        }
    }

    async fn load_track(&self, url: &str) -> Result<(), CadenceError> {
        let id = self.load_id.fetch_add(1, Ordering::SeqCst) + 1;
        self.controller.mpv.load_with_id(url, Some(id)).await
    }

    async fn apply_desired_pause(&self) -> Result<bool, CadenceError> {
        let paused = self.desired_paused.load(Ordering::SeqCst);
        if paused {
            self.controller.pause().await?;
        } else {
            self.controller.resume().await?;
        }
        Ok(paused)
    }

    async fn publish_pause_mode(&self, acknowledged_pause: bool) {
        let mut mode = self.mode.write().await;
        let status = self.controller.status();
        let paused = if status.connected {
            status.paused
        } else {
            acknowledged_pause
        };
        let new_mode = if paused {
            PlayerMode::Paused
        } else {
            PlayerMode::Playing
        };
        if *mode != new_mode {
            *mode = new_mode;
            let _ = self
                .event_tx
                .send(OrchestratorEvent::StateChanged(new_mode));
        }
    }

    async fn apply_desired_output(&self) -> Result<(), CadenceError> {
        self.controller
            .set_volume(load_f64(&self.desired_volume))
            .await?;
        self.controller
            .set_loop(self.desired_loop.load(Ordering::SeqCst))
            .await?;
        let preset = *self.desired_audio_preset.read().await;
        if self.apply_preset_filter(preset).await.is_ok() && preset != self.get_audio_preset().await
        {
            self.publish_audio_preset(preset).await;
        }
        let speed = load_f64(&self.desired_speed);
        let applied_speed = self.get_speed();
        if speed.is_finite()
            && (speed != 1.0 || applied_speed != 1.0)
            && self.controller.set_speed(speed).await.is_ok()
            && speed != applied_speed
        {
            self.publish_speed(speed);
        }
        Ok(())
    }

    async fn set_mode(&self, new_mode: PlayerMode) {
        let mut mode = self.mode.write().await;
        if *mode != new_mode {
            *mode = new_mode;
            let _ = self
                .event_tx
                .send(OrchestratorEvent::StateChanged(new_mode));
        }
    }

    /// Carga y reproduce un track.
    pub async fn play(self: &Arc<Self>, track: SearchResult) -> Result<(), CadenceError> {
        self.play_entry(track, None).await
    }

    /// Reemplaza la cola por una lista de pistas y comienza por `start_index`.
    pub async fn play_tracks(
        self: &Arc<Self>,
        tracks: Vec<SearchResult>,
        start_index: usize,
    ) -> Result<(), CadenceError> {
        if tracks.is_empty() {
            return Ok(());
        }
        let idx = start_index.min(tracks.len() - 1);
        let selected = {
            let _effects = self.effects.lock().await;
            *self.radio_request.lock().await = None;
            let mut queue = self.queue.write().await;
            *queue = tracks
                .into_iter()
                .map(|track| self.new_queue_item(track))
                .collect();
            *self.current_queue_index.write().await = None;
            self.queue_gap.store(false, Ordering::SeqCst);
            self.queue_changed(&queue);
            queue[idx].clone()
        };
        self.play_entry(selected.track, Some(selected.id)).await
    }

    async fn play_entry(
        self: &Arc<Self>,
        track: SearchResult,
        entry_id: Option<String>,
    ) -> Result<(), CadenceError> {
        self.play_entry_owned(track, entry_id, None).await
    }

    async fn play_entry_owned(
        self: &Arc<Self>,
        track: SearchResult,
        entry_id: Option<String>,
        expected: Option<u64>,
    ) -> Result<(), CadenceError> {
        let Some(intent) = self.begin_intent(expected) else {
            return Ok(());
        };
        self.play_with_intent(track, entry_id, intent, None).await
    }

    async fn play_with_intent(
        &self,
        track: SearchResult,
        entry_id: Option<String>,
        intent: u64,
        session_resume: Option<LastSession>,
    ) -> Result<(), CadenceError> {
        {
            let mut pending = self.pending_queue_entry.write().await;
            if !self.owns(intent) {
                return Ok(());
            }
            *pending = entry_id.clone().map(|id| (intent, id));
        }
        {
            let _effects = self.effects.lock().await;
            if !self.owns(intent) {
                return Ok(());
            }
            self.set_mode(PlayerMode::Loading).await;
        }

        let audio_url = match self.resolver.resolve_audio(&track.id).await {
            Ok(url) => url,
            Err(err) => {
                let _effects = self.effects.lock().await;
                if !self.owns(intent) {
                    return Ok(());
                }
                *self.pending_queue_entry.write().await = None;
                self.restore_loaded_mode(intent).await;
                return Err(err);
            }
        };

        let _effects = self.effects.lock().await;
        if !self.owns(intent) {
            return Ok(());
        }
        // Mantener sincronizada la cola de reproducción
        let selected = {
            let queue = self.queue.read().await;
            queue
                .iter()
                .find(|item| match &entry_id {
                    Some(id) => item.id == *id,
                    None => item.track.id == track.id,
                })
                .cloned()
        };
        let selected = match selected {
            Some(item) => item,
            None if entry_id.is_none() => self.add_to_queue(track.clone()).await,
            None => {
                *self.pending_queue_entry.write().await = None;
                self.restore_loaded_mode(intent).await;
                return Ok(());
            }
        };
        *self.pending_queue_entry.write().await = None;
        {
            let queue = self.queue.read().await;
            *self.current_queue_index.write().await =
                queue.iter().position(|i| i.id == selected.id);
            self.queue_gap.store(false, Ordering::SeqCst);
        }

        *self.current_track.write().await = Some(track.clone());
        store_f64(&self.last_position, 0.0);
        self.desired_paused.store(false, Ordering::SeqCst);

        // `loadfile` reemplaza el archivo actual; no hace falta stop previo
        // (un stop extra generaría end-file y podría disparar una recuperación).
        self.loaded_intent.store(intent, Ordering::SeqCst);
        self.recovery_attempts.store(0, Ordering::SeqCst);
        let loaded = self.load_track(&audio_url).await;
        if !self.owns(intent) {
            return Ok(());
        }
        let paused = match loaded {
            Ok(()) => self.apply_desired_pause().await,
            Err(err) => Err(err),
        };
        if !self.owns(intent) {
            return Ok(());
        }
        let paused = match paused {
            Ok(paused) => paused,
            Err(err) => {
                *self.current_track.write().await = None;
                self.set_mode(PlayerMode::Stopped).await;
                self.session_changed();
                return Err(err);
            }
        };

        if let Err(err) = self.apply_desired_output().await {
            tracing::warn!(error = %err, "failed to apply volume/loop on play");
        }

        if !self.owns(intent) {
            return Ok(());
        }
        // Formatear título limpio en mpv (para MPRIS, controles de medios en Windows y lockscreens)
        let display_title = if let Some(ref artist) = track.artist {
            format!("{} - {}", artist, track.title)
        } else {
            track.title.clone()
        };
        let _ = self.controller.set_media_title(&display_title).await;

        if !self.owns(intent) {
            return Ok(());
        }
        if let Some(session) = &self.session {
            let position_seconds = session_resume
                .as_ref()
                .map_or(0.0, |last| last.position_seconds);
            *session.last.write().await = Some(LastSession {
                track: track.clone(),
                position_seconds,
            });
            *self.session_seek.lock().await = session_resume
                .filter(|last| last.position_seconds > 5.0)
                .map(|last| SessionSeek {
                    intent,
                    load_id: self.load_id.load(Ordering::SeqCst),
                    last,
                    file_loaded: false,
                    duration: None,
                });
            self.session_changed();
        }
        if is_youtube_video_id(&track.id) && !Path::new(&track.id).is_file() {
            let mut history = self.recent_video_ids.lock().await;
            history.retain(|id| id != &track.id);
            if history.len() == RADIO_HISTORY {
                history.pop_front();
            }
            history.push_back(track.id.clone());
        }
        self.publish_pause_mode(paused).await;
        let _ = self
            .event_tx
            .send(OrchestratorEvent::TrackStarted(track.clone()));

        // Auto-fetch de letras en segundo plano (fire-and-forget, nunca bloquea el playback)
        if let Some(ref lyrics) = self.lyrics {
            let req = crate::models::lyrics::LyricsRequest::from_track(&track);
            lyrics.request(req);
        }

        // Queue Prefetch: Resolver el audio del siguiente tema en segundo plano
        self.prefetch_next_track().await;

        Ok(())
    }

    /// Cancel a selection without touching the audio that is already loaded.
    /// The caller holds `effects` and owns this intent.
    async fn restore_loaded_mode(&self, intent: u64) {
        self.loaded_intent.store(intent, Ordering::SeqCst);
        let mode = if self.current_track.read().await.is_none() {
            PlayerMode::Stopped
        } else if self.desired_paused.load(Ordering::SeqCst) {
            PlayerMode::Paused
        } else {
            PlayerMode::Playing
        };
        self.set_mode(mode).await;
    }

    fn begin_intent(&self, expected: Option<u64>) -> Option<u64> {
        match expected {
            Some(old) => self
                .intent
                .compare_exchange(old, old + 1, Ordering::SeqCst, Ordering::SeqCst)
                .ok()
                .map(|v| v + 1),
            None => Some(self.intent.fetch_add(1, Ordering::SeqCst) + 1),
        }
    }

    fn owns(&self, intent: u64) -> bool {
        self.intent.load(Ordering::SeqCst) == intent
    }

    /// Pausa la reproducción.
    pub async fn pause(&self) -> Result<(), CadenceError> {
        self.desired_paused.store(true, Ordering::SeqCst);
        self.controller.pause().await
    }

    /// Reanuda la reproducción.
    pub async fn resume(&self) -> Result<(), CadenceError> {
        self.desired_paused.store(false, Ordering::SeqCst);
        self.controller.resume().await
    }

    /// Detiene la reproducción.
    pub async fn stop(&self) -> Result<(), CadenceError> {
        self.stop_owned(None).await
    }

    async fn stop_owned(&self, expected: Option<u64>) -> Result<(), CadenceError> {
        let Some(intent) = self.begin_intent(expected) else {
            return Ok(());
        };
        let _effects = self.effects.lock().await;
        if !self.owns(intent) {
            return Ok(());
        }
        *self.pending_queue_entry.write().await = None;
        self.desired_paused.store(false, Ordering::SeqCst);
        store_f64(&self.last_position, 0.0);
        *self.current_track.write().await = None;
        self.session_changed();
        self.controller.stop().await?;
        self.set_mode(PlayerMode::Stopped).await;
        Ok(())
    }

    pub async fn set_volume(&self, level: f64) -> Result<(), CadenceError> {
        let level = if level.is_nan() {
            load_f64(&self.desired_volume)
        } else {
            level.clamp(0.0, 100.0)
        };
        store_f64(&self.desired_volume, level);
        self.session_changed();
        self.controller.set_volume(level).await
    }

    pub async fn seek(&self, position_seconds: f64) -> Result<(), CadenceError> {
        let intent = self.intent.load(Ordering::SeqCst);
        if self.session.is_some() {
            *self.session_seek.lock().await = None;
        }
        let position = position_seconds.max(0.0);
        store_f64(&self.last_position, position);
        match self.controller.seek(position).await {
            Ok(()) => Ok(()),
            Err(err) => {
                // Si mpv perdió el stream (URL expirada), intentamos recuperar
                // la pista en la posición solicitada antes de rendirnos.
                let track = self.current_track.read().await.clone();
                if let Some(track) = track {
                    self.recover_track(track, position, intent).await;
                    if self.current_track.read().await.is_some() {
                        return Ok(());
                    }
                }
                Err(err)
            }
        }
    }

    pub async fn set_loop(&self, enabled: bool) -> Result<(), CadenceError> {
        self.desired_loop.store(enabled, Ordering::SeqCst);
        self.controller.set_loop(enabled).await
    }

    pub async fn set_radio(self: &Arc<Self>, enabled: bool) {
        let _effects = self.effects.lock().await;
        if self.radio_enabled.swap(enabled, Ordering::SeqCst) == enabled {
            return;
        }
        *self.radio_request.lock().await = None;
        let _ = self.event_tx.send(OrchestratorEvent::RadioChanged(enabled));
        self.session_changed();

        let intent = self.intent.load(Ordering::SeqCst);
        if enabled
            && self.loaded_intent.load(Ordering::SeqCst) == intent
            && *self.mode.read().await == PlayerMode::Playing
            && self
                .next_queue_item(&self.queue.read().await)
                .await
                .is_none()
        {
            let seed = self.current_track.read().await.clone();
            if let Some(seed) = seed.filter(|track| self.can_start_radio(&track.id)) {
                self.start_radio_refill(seed.id, intent, false).await;
            }
        }
    }

    pub async fn set_shuffle(self: &Arc<Self>, enabled: bool) {
        let _effects = self.effects.lock().await;
        let changed = self.shuffle_enabled.swap(enabled, Ordering::SeqCst) != enabled;
        if changed {
            let _ = self
                .event_tx
                .send(OrchestratorEvent::ShuffleChanged(enabled));
            self.session_changed();
        }
        if !enabled {
            return;
        }
        let mut queue = self.queue.write().await;
        let start = match *self.current_queue_index.read().await {
            Some(idx) if self.queue_gap.load(Ordering::SeqCst) => idx.min(queue.len()),
            Some(idx) => (idx + 1).min(queue.len()),
            None => 0,
        };
        let tail_len = queue.len().saturating_sub(start);
        if tail_len <= 1 {
            return;
        }
        let mut seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos() as u64
            ^ ((queue.len() as u64) << 17)
            ^ self.queue_id_counter.load(Ordering::Relaxed);
        if seed == 0 {
            seed = 0x9e37_79b9_7f4a_7c15;
        }
        let original_first_id = queue[start].id.clone();
        for i in (start + 1..queue.len()).rev() {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let range = i - start + 1;
            let j = start + (seed as usize % range);
            queue.swap(i, j);
        }
        if tail_len == 2 && queue[start].id == original_first_id {
            queue.swap(start, start + 1);
        }
        self.queue_changed(&queue);
        drop(queue);
        drop(_effects);
        self.prefetch_next_track().await;
    }

    fn can_start_radio(&self, seed: &str) -> bool {
        self.radio_enabled.load(Ordering::SeqCst)
            && !self.desired_loop.load(Ordering::SeqCst)
            && is_youtube_video_id(seed)
            && !Path::new(seed).is_file()
    }

    // The caller holds effects. Replace obsolete requests without waiting for yt-dlp.
    async fn start_radio_refill(self: &Arc<Self>, seed: String, intent: u64, autoplay: bool) {
        let mut request = self.radio_request.lock().await;
        if let Some(request) = request.as_ref().filter(|request| request.intent == intent) {
            if autoplay {
                request.autoplay.store(true, Ordering::SeqCst);
            }
            return;
        }
        let autoplay = Arc::new(AtomicBool::new(autoplay));
        *request = Some(RadioRequest {
            intent,
            autoplay: autoplay.clone(),
        });

        let player = self.clone();
        tokio::spawn(async move {
            let history_len = player.recent_video_ids.lock().await.len();
            let fetch_limit =
                (history_len + RADIO_BATCH + 4).min(RADIO_HISTORY + RADIO_BATCH) as u32;
            let results = player.resolver.radio(&seed, fetch_limit).await;
            player
                .finish_radio_refill(&seed, intent, autoplay, results)
                .await;
            #[cfg(test)]
            if let Some(fixture) = &player.resolver.radio_fixture {
                fixture.completed.notify_one();
            }
        });
    }

    async fn finish_radio_refill(
        &self,
        seed: &str,
        intent: u64,
        autoplay: Arc<AtomicBool>,
        results: Result<Vec<SearchResult>, CadenceError>,
    ) {
        let _effects = self.effects.lock().await;
        let mut queue = self.queue.write().await;
        {
            let mut request = self.radio_request.lock().await;
            if !request
                .as_ref()
                .is_some_and(|request| Arc::ptr_eq(&request.autoplay, &autoplay))
            {
                return;
            }
            *request = None;
        }
        let autoplay = autoplay.load(Ordering::SeqCst);
        if !self.owns(intent)
            || !self.can_start_radio(seed)
            || self.next_queue_item(&queue).await.is_some()
        {
            return;
        }

        let tracks = match results {
            Ok(tracks) => tracks,
            Err(err) => {
                tracing::warn!(error = %err, "could not fetch radio tracks");
                self.report_radio_error(intent);
                return;
            }
        };
        let mut seen: HashSet<String> =
            self.recent_video_ids.lock().await.iter().cloned().collect();
        seen.insert(seed.to_owned());
        let additions: Vec<_> = tracks
            .into_iter()
            .filter(|track| seen.insert(track.id.clone()))
            .take(RADIO_BATCH)
            .map(|track| self.new_queue_item(track))
            .collect();
        let Some(first) = additions.first().cloned() else {
            self.report_radio_error(intent);
            return;
        };
        let play_intent = if autoplay {
            let Some(intent) = self.begin_intent(Some(intent)) else {
                return;
            };
            Some(intent)
        } else {
            if !self.owns(intent) {
                return;
            }
            None
        };
        queue.extend(additions);
        self.queue_changed(&queue);
        drop(queue);
        drop(_effects);

        if let Some(intent) = play_intent {
            if let Err(err) = self
                .play_with_intent(first.track, Some(first.id), intent, None)
                .await
            {
                tracing::warn!(error = %err, "could not play first radio track");
                self.report_radio_error(intent);
            }
        } else {
            self.prefetch_next_track().await;
        }
    }

    fn report_radio_error(&self, intent: u64) {
        if self.owns(intent) {
            let _ = self.event_tx.send(OrchestratorEvent::PlaybackError(
                "No se pudo continuar la radio.".into(),
            ));
        }
    }

    /// Salta al siguiente tema en la cola o continúa con la radio si está activa.
    pub async fn next(self: &Arc<Self>) -> Result<(), CadenceError> {
        self.next_owned(None).await
    }

    async fn next_owned(self: &Arc<Self>, expected: Option<u64>) -> Result<(), CadenceError> {
        let next_track = self.next_queue_item(&self.queue.read().await).await;
        if let Some(item) = next_track {
            return self
                .play_entry_owned(item.track, Some(item.id), expected)
                .await;
        }
        {
            let _effects = self.effects.lock().await;
            let current_intent = self.intent.load(Ordering::SeqCst);
            if expected.is_none_or(|e| e == current_intent)
                && self.loaded_intent.load(Ordering::SeqCst) == current_intent
            {
                if let Some(seed) = self
                    .current_track
                    .read()
                    .await
                    .clone()
                    .filter(|track| self.can_start_radio(&track.id))
                {
                    self.start_radio_refill(seed.id, current_intent, true).await;
                    return Ok(());
                }
            }
        }
        self.stop_owned(expected).await
    }

    async fn next_queue_item(&self, queue: &[QueueItem]) -> Option<QueueItem> {
        if queue.is_empty() {
            return None;
        }
        let current_idx = self.current_queue_index.read().await;
        let pending = self.pending_queue_entry.read().await;
        let pending_idx = pending
            .as_ref()
            .and_then(|(_, id)| queue.iter().position(|item| item.id == *id));
        let next_idx = match pending_idx.or(*current_idx) {
            Some(idx) if pending_idx.is_none() && self.queue_gap.load(Ordering::SeqCst) => idx,
            Some(idx) => idx + 1,
            None => 0,
        };
        queue
            .get(next_idx)
            .or_else(|| {
                if self.desired_loop.load(Ordering::SeqCst) {
                    queue.first()
                } else {
                    None
                }
            })
            .cloned()
    }

    /// Retrocede al tema anterior en la cola o reinicia si lleva más de 3 segundos.
    pub async fn previous(self: &Arc<Self>) -> Result<(), CadenceError> {
        let position = load_f64(&self.last_position);
        if position > 3.0 {
            return self.seek(0.0).await;
        }

        let prev_track = {
            let queue = self.queue.read().await;
            if queue.is_empty() {
                None
            } else {
                let current_idx = self.current_queue_index.read().await;
                let pending = self.pending_queue_entry.read().await;
                let pending_idx = pending
                    .as_ref()
                    .and_then(|(_, id)| queue.iter().position(|item| item.id == *id));
                let prev_idx = match pending_idx.or(*current_idx) {
                    Some(idx) if idx > 0 => idx - 1,
                    Some(_) | None => 0,
                };
                Some(queue[prev_idx].clone())
            }
        };

        if let Some(item) = prev_track {
            self.play_entry(item.track, Some(item.id)).await
        } else {
            self.seek(0.0).await
        }
    }

    pub async fn get_queue(&self) -> Vec<QueueItem> {
        self.queue.read().await.clone()
    }

    fn new_queue_item(&self, track: SearchResult) -> QueueItem {
        let counter = self.queue_id_counter.fetch_add(1, Ordering::SeqCst);
        let id = format!(
            "q_{}_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            counter
        );
        QueueItem { id, track }
    }

    fn queue_changed(&self, queue: &[QueueItem]) {
        let _ = self
            .event_tx
            .send(OrchestratorEvent::QueueUpdated(queue.to_vec()));
        self.session_changed();
    }

    pub async fn add_to_queue(&self, track: SearchResult) -> QueueItem {
        let mut queue = self.queue.write().await;
        let item = self.new_queue_item(track);
        queue.push(item.clone());
        self.queue_changed(&queue);
        drop(queue);
        self.prefetch_next_track().await;
        item
    }

    pub async fn add_to_queue_next(&self, track: SearchResult) -> QueueItem {
        let mut queue = self.queue.write().await;
        let item = self.new_queue_item(track);
        let insert_idx = match *self.current_queue_index.read().await {
            Some(idx) if self.queue_gap.load(Ordering::SeqCst) => idx.min(queue.len()),
            Some(idx) => (idx + 1).min(queue.len()),
            None => queue.len(),
        };
        queue.insert(insert_idx, item.clone());
        self.queue_changed(&queue);
        drop(queue);
        self.prefetch_next_track().await;
        item
    }

    /// Precarga la URL del siguiente tema en segundo plano si existe en la cola.
    pub async fn prefetch_next_track(&self) {
        let (next_track_id, next_track) = {
            let queue = self.queue.read().await;
            let current_idx = *self.current_queue_index.read().await;
            if let Some(idx) = current_idx {
                let next = if self.queue_gap.load(Ordering::SeqCst) {
                    idx
                } else {
                    idx + 1
                };
                if next < queue.len() {
                    let t = queue[next].track.clone();
                    (Some(t.id.clone()), Some(t))
                } else if self.desired_loop.load(Ordering::SeqCst) && !queue.is_empty() {
                    let t = queue[0].track.clone();
                    (Some(t.id.clone()), Some(t))
                } else {
                    (None, None)
                }
            } else {
                (None, None)
            }
        };

        if let Some(next_id) = next_track_id {
            if !(next_id.starts_with("local:")
                || next_id.starts_with("file://")
                || std::path::Path::new(&next_id).is_file())
            {
                let resolver = self.resolver.clone();
                tauri::async_runtime::spawn(async move {
                    tracing::debug!(next_id = %next_id, "[prefetch] pre-resolving next track audio stream");
                    let _ = resolver.resolve_audio(&next_id).await;
                });
            }
        }

        if let (Some(next_track), Some(lyrics)) = (next_track, &self.lyrics) {
            let req = crate::models::lyrics::LyricsRequest::from_track(&next_track);
            lyrics.prefetch(req);
        }
    }

    pub async fn remove_from_queue(&self, item_id: &str) -> bool {
        let _effects = self.effects.lock().await;
        let mut queue = self.queue.write().await;
        if let Some(pos) = queue.iter().position(|i| i.id == item_id) {
            queue.remove(pos);
            let pending = self.pending_queue_entry.read().await.clone();
            if let Some((pending_intent, id)) = pending {
                if id == item_id {
                    *self.pending_queue_entry.write().await = None;
                    if let Some(intent) = self.begin_intent(Some(pending_intent)) {
                        self.restore_loaded_mode(intent).await;
                    }
                }
            }
            let mut current_idx = self.current_queue_index.write().await;
            if let Some(idx) = *current_idx {
                if pos < idx {
                    *current_idx = Some(idx.saturating_sub(1));
                } else if pos == idx {
                    self.queue_gap.store(true, Ordering::SeqCst);
                }
            }
            self.queue_changed(&queue);
            true
        } else {
            false
        }
    }

    pub async fn clear_queue(&self) {
        let mut queue = self.queue.write().await;
        *self.radio_request.lock().await = None;
        queue.clear();
        *self.current_queue_index.write().await = None;
        self.queue_gap.store(false, Ordering::SeqCst);
        self.queue_changed(&queue);
    }

    pub async fn play_queue_index(self: &Arc<Self>, index: usize) -> Result<(), CadenceError> {
        let track = {
            let queue = self.queue.read().await;
            if index >= queue.len() {
                return Err(CadenceError::QueueError {
                    message: format!("Queue index {} out of bounds", index),
                });
            }
            queue[index].clone()
        };
        self.play_entry(track.track, Some(track.id)).await
    }

    pub async fn play_queue_item(self: &Arc<Self>, id: &str) -> Result<(), CadenceError> {
        let item = {
            let queue = self.queue.read().await;
            queue.iter().find(|item| item.id == id).cloned()
        }
        .ok_or_else(|| CadenceError::QueueError {
            message: "This queue item is no longer in the queue.".into(),
        })?;
        self.play_entry(item.track, Some(item.id)).await
    }

    pub async fn move_queue_item(&self, from_index: usize, to_index: usize) -> bool {
        let _effects = self.effects.lock().await;
        let mut queue = self.queue.write().await;
        if from_index >= queue.len() || to_index >= queue.len() || from_index == to_index {
            return false;
        }
        let current_id = {
            let current_idx = *self.current_queue_index.read().await;
            current_idx.and_then(|idx| queue.get(idx).map(|item| item.id.clone()))
        };
        let item = queue.remove(from_index);
        queue.insert(to_index, item);
        if let Some(active_id) = current_id {
            *self.current_queue_index.write().await =
                queue.iter().position(|entry| entry.id == active_id);
        }
        self.queue_changed(&queue);
        drop(queue);
        drop(_effects);
        self.prefetch_next_track().await;
        true
    }

    /// Obtiene estado completo para el frontend.
    pub async fn get_state(&self) -> PlayerState {
        let mpv_status = self.controller.status();
        let current = self.current_track.read().await.clone();

        let status = match (&current, mpv_status.paused) {
            (None, _) => PlaybackStatus::Stopped,
            (Some(_), true) => PlaybackStatus::Paused,
            (Some(_), false) => PlaybackStatus::Playing,
        };

        let position_seconds = if current.is_some() {
            mpv_status
                .position_seconds
                .filter(|position| position.is_finite() && *position >= 0.0)
                .unwrap_or_else(|| load_f64(&self.last_position))
        } else {
            0.0
        };

        let duration_seconds = mpv_status
            .duration_seconds
            .filter(|duration| duration.is_finite() && *duration > 0.0)
            .unwrap_or(0.0);

        PlayerState {
            status,
            current,
            position_seconds,
            duration_seconds,
            volume: load_f64(&self.desired_volume),
            looping: self.desired_loop.load(Ordering::SeqCst),
            radio_enabled: self.radio_enabled.load(Ordering::SeqCst),
            shuffle_enabled: self.shuffle_enabled.load(Ordering::SeqCst),
            connected: mpv_status.connected,
            audio_preset: self.get_audio_preset().await,
            speed: self.get_speed(),
        }
    }

    pub async fn set_audio_preset(&self, preset: AudioPreset) -> Result<(), CadenceError> {
        let _effects = self.effects.lock().await;
        *self.desired_audio_preset.write().await = preset;
        self.apply_preset_filter(preset).await?;
        self.publish_audio_preset(preset).await;
        Ok(())
    }

    async fn publish_audio_preset(&self, preset: AudioPreset) {
        *self.applied_audio_preset.write().await = preset;
        let _ = self
            .event_tx
            .send(OrchestratorEvent::AudioPresetChanged(preset));
    }

    pub async fn set_speed(&self, speed: f64) -> Result<(), CadenceError> {
        let speed = speed.clamp(0.5, 2.0);
        let _effects = self.effects.lock().await;
        store_f64(&self.desired_speed, speed);
        self.controller.set_speed(speed).await?;
        self.publish_speed(speed);
        Ok(())
    }

    fn publish_speed(&self, speed: f64) {
        store_f64(&self.applied_speed, speed);
        let _ = self.event_tx.send(OrchestratorEvent::SpeedChanged(speed));
    }

    pub async fn get_audio_preset(&self) -> AudioPreset {
        *self.applied_audio_preset.read().await
    }

    pub fn get_speed(&self) -> f64 {
        load_f64(&self.applied_speed)
    }

    async fn apply_preset_filter(&self, preset: AudioPreset) -> Result<(), CadenceError> {
        let filter = match preset {
            AudioPreset::Normal => "",
            AudioPreset::Lofi => "lavfi=[highpass=f=200,lowpass=f=4000]",
            AudioPreset::BassBoost => "lavfi=[equalizer=f=60:width_type=h:width=50:g=10]",
            AudioPreset::Loudnorm => "lavfi=[loudnorm=I=-16:TP=-1.5:LRA=11]",
            AudioPreset::SlowedReverb => "lavfi=[aecho=0.8:0.88:60:0.4]",
            AudioPreset::Nightcore => "lavfi=[asetrate=48000*1.2,atempo=1.05]",
        };
        self.controller.set_audio_filter(filter).await
    }

    /// Suscribe a eventos del orquestador.
    pub fn subscribe_events(&self) -> broadcast::Receiver<OrchestratorEvent> {
        self.event_tx.subscribe()
    }

    /// Suscripción idempotente: solo el primer llamador recibe el receiver.
    /// Evita registrar N tareas emisoras si el frontend re-monta.
    pub fn take_events_subscription(&self) -> Option<broadcast::Receiver<OrchestratorEvent>> {
        if self.events_subscribed.swap(true, Ordering::SeqCst) {
            None
        } else {
            Some(self.event_tx.subscribe())
        }
    }

    pub fn is_connected(&self) -> bool {
        self.controller.status().connected
    }

    /// Estado crudo de mpv (diagnóstico y tests).
    pub fn mpv_status(&self) -> MpvStatus {
        self.controller.status()
    }

    /// Busca tracks (delegado al resolver).
    pub async fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchResult>, CadenceError> {
        self.resolver.search(query, limit).await
    }

    /// Apaga el orquestador y mpv.
    pub async fn shutdown(&self) {
        self.begin_intent(None);
        tokio::join!(self.save_session(true), self.controller.mpv.shutdown());
    }
}

/// Builder para crear el orquestador con todas sus dependencias.
pub struct PlayerOrchestratorBuilder {
    mpv_socket_path: std::path::PathBuf,
    lyrics: Option<Arc<crate::services::lyrics::LyricsService>>,
    lenient_start: bool,
    session_file: Option<PathBuf>,
}

impl PlayerOrchestratorBuilder {
    pub fn new(socket_path: std::path::PathBuf) -> Self {
        Self {
            mpv_socket_path: socket_path,
            lyrics: None,
            lenient_start: false,
            session_file: None,
        }
    }

    /// No fallar si mpv no arranca: el orquestador se crea desconectado y el
    /// supervisor sigue reintentando (ver `MpvPlayer::connect_lenient`).
    pub fn lenient_start(mut self) -> Self {
        self.lenient_start = true;
        self
    }

    pub fn with_lyrics(mut self, lyrics: Arc<crate::services::lyrics::LyricsService>) -> Self {
        self.lyrics = Some(lyrics);
        self
    }

    pub fn with_session_file(mut self, path: PathBuf) -> Self {
        self.session_file = Some(path);
        self
    }

    pub async fn build(self) -> Result<Arc<PlayerOrchestrator>, CadenceError> {
        let mpv = if self.lenient_start {
            MpvPlayer::connect_lenient(self.mpv_socket_path).await
        } else {
            MpvPlayer::connect(self.mpv_socket_path).await?
        };
        let mpv = Arc::new(mpv);
        let yt_dlp = Arc::new(YtDlpService::new());

        let controller = PlaybackController::new(mpv.clone());
        let resolver = TrackResolver::new(yt_dlp);

        let mpv_events = mpv.subscribe_events();
        let mpv_status = mpv.subscribe_status();

        let mut orchestrator =
            PlayerOrchestrator::new(controller, resolver, mpv_events, mpv_status, self.lyrics);
        if let Some(path) = self.session_file {
            orchestrator = orchestrator.with_restored_session(path).await;
        }
        let orchestrator = Arc::new(orchestrator);

        orchestrator.clone().spawn_event_loop();
        orchestrator.clone().spawn_progress_ticker();
        if orchestrator.session.is_some() {
            tokio::spawn(orchestrator.clone().run_session_saves());
        }

        Ok(orchestrator)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn next_from_paused_waits_for_unpause_ack_before_publishing_playing() {
        let (mpv, mut commands) = MpvPlayer::controlled_fake();
        let mpv = Arc::new(mpv);
        let player = Arc::new(PlayerOrchestrator::new(
            PlaybackController::new(mpv.clone()),
            TrackResolver::new(Arc::new(YtDlpService::new())),
            mpv.subscribe_events(),
            mpv.subscribe_status(),
            None,
        ));
        let starting = player.play(track("playing"));
        let acknowledge_start = async {
            loop {
                let (name, reply) = commands.recv().await.unwrap();
                reply.send(Ok(())).unwrap();
                if name == "force-media-title" {
                    break;
                }
            }
        };
        let (result, ()) = tokio::join!(starting, acknowledge_start);
        result.unwrap();
        let acknowledge_pause = async {
            let (name, reply) = commands.recv().await.unwrap();
            assert_eq!(name, "pause");
            reply.send(Ok(())).unwrap();
        };
        let (result, ()) = tokio::join!(player.pause(), acknowledge_pause);
        result.unwrap();
        player.set_mode(PlayerMode::Paused).await;
        player.add_to_queue(track("successor")).await;
        let mut events = player.subscribe_events();

        let next = player.next();
        let acknowledge_next = async {
            let (name, reply) = commands.recv().await.unwrap();
            assert_eq!(name, "load:/fake.wav");
            reply.send(Ok(())).unwrap();
            let (name, reply) = commands.recv().await.unwrap();
            assert_eq!(name, "resume");
            assert_eq!(last_mode(&mut events), Some(PlayerMode::Loading));
            reply.send(Ok(())).unwrap();
            loop {
                let (name, reply) = commands.recv().await.unwrap();
                reply.send(Ok(())).unwrap();
                if name == "force-media-title" {
                    break;
                }
            }
        };
        let (result, ()) = tokio::join!(next, acknowledge_next);
        result.unwrap();
        assert!(!player.desired_paused.load(Ordering::SeqCst));
        assert_eq!(last_mode(&mut events), Some(PlayerMode::Playing));
    }

    #[tokio::test]
    async fn shutdown_bypasses_in_flight_playback_effects() {
        let player = fixture();
        let _effects = player.effects.lock().await;
        tokio::time::timeout(Duration::from_secs(1), player.shutdown())
            .await
            .unwrap();
        assert!(matches!(
            player.controller.pause().await,
            Err(CadenceError::MpvConnectionClosed)
        ));
    }

    async fn report_rejected_stream(player: &Arc<PlayerOrchestrator>, load_id: u64) {
        player
            .handle_mpv_event(MpvEvent::EndFile {
                reason: "error".into(),
                position_seconds: None,
                error: Some("signed stream rejected".into()),
                load_id: Some(load_id),
            })
            .await;
    }

    #[tokio::test]
    async fn rejected_stream_exhausts_retry_budget_despite_load_acknowledgements() {
        let player = fixture();
        player.play(track("broken")).await.unwrap();
        let mut events = player.subscribe_events();
        for _ in 0..MAX_URL_RETRIES {
            let current = player.load_id.load(Ordering::SeqCst);
            report_rejected_stream(&player, current).await;
            assert_eq!(player.load_id.load(Ordering::SeqCst), current + 1);
            assert!(player.get_state().await.current.is_some());
        }
        let current = player.load_id.load(Ordering::SeqCst);
        report_rejected_stream(&player, current).await;
        assert_eq!(player.load_id.load(Ordering::SeqCst), current);
        assert_eq!(player.get_state().await.status, PlaybackStatus::Stopped);
        assert_eq!(*player.mode.read().await, PlayerMode::Stopped);
        let errors = std::iter::from_fn(|| events.try_recv().ok())
            .filter(|event| matches!(event, OrchestratorEvent::PlaybackError(_)))
            .count();
        assert_eq!(errors, 1);
    }

    #[tokio::test]
    async fn only_matching_file_loaded_replenishes_the_retry_budget() {
        let player = fixture();
        player.play(track("recoverable")).await.unwrap();
        let first_load = player.load_id.load(Ordering::SeqCst);
        report_rejected_stream(&player, first_load).await;
        let second_load = player.load_id.load(Ordering::SeqCst);

        player
            .handle_mpv_event(MpvEvent::FileLoaded {
                load_id: first_load,
            })
            .await;
        report_rejected_stream(&player, first_load).await;
        assert_eq!(player.recovery_attempts.load(Ordering::SeqCst), 1);
        assert_eq!(player.load_id.load(Ordering::SeqCst), second_load);

        player
            .handle_mpv_event(MpvEvent::FileLoaded {
                load_id: second_load,
            })
            .await;
        assert_eq!(player.recovery_attempts.load(Ordering::SeqCst), 0);
        report_rejected_stream(&player, second_load).await;
        assert_eq!(player.recovery_attempts.load(Ordering::SeqCst), 1);
        assert_eq!(player.load_id.load(Ordering::SeqCst), second_load + 1);
    }

    #[tokio::test]
    async fn reconnect_resolution_failure_retries_then_stops_with_playback_error() {
        let player = fixture();
        player.play(track("playing")).await.unwrap();
        player.current_track.write().await.as_mut().unwrap().id =
            "local:/resolution-error.wav".into();
        let mut events = player.subscribe_events();
        player.restore_after_reconnect().await;
        assert_eq!(
            player.recovery_attempts.load(Ordering::SeqCst),
            MAX_URL_RETRIES
        );
        assert_eq!(player.get_state().await.status, PlaybackStatus::Stopped);
        assert!(matches!(
            events.try_recv().unwrap(),
            OrchestratorEvent::StateChanged(PlayerMode::Stopped)
        ));
        assert!(
            matches!(events.try_recv().unwrap(), OrchestratorEvent::PlaybackError(message)
            if message == "Couldn't restore playback. Try playing the track again.")
        );
    }

    #[tokio::test]
    async fn duplicate_gap_and_rejection_boundaries() {
        let player = fixture();
        let first = player.add_to_queue(track("first")).await;
        let active = player.add_to_queue(track("active")).await;
        player.add_to_queue(track("successor")).await;
        player.play_queue_index(1).await.unwrap();

        let before = player.get_queue().await;
        let error = player.play_queue_index(3).await.unwrap_err();
        assert!(matches!(error, CadenceError::QueueError { message }
            if message == "Queue index 3 out of bounds"));
        assert_eq!(player.get_queue().await, before);
        assert_eq!(player.get_state().await.current.unwrap().title, "active");

        assert!(player.remove_from_queue(&active.id).await);
        assert!(player.remove_from_queue(&first.id).await);
        assert_eq!(player.get_state().await.current.unwrap().title, "active");
        player.next().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "successor");

        let last = player.get_queue().await[0].id.clone();
        assert!(player.remove_from_queue(&last).await);
        assert_eq!(player.get_state().await.current.unwrap().title, "successor");
        player.next().await.unwrap();
        assert!(player.get_state().await.current.is_none());
        assert!(player.get_queue().await.is_empty());
    }

    fn fixture() -> Arc<PlayerOrchestrator> {
        fixture_with_mpv(MpvPlayer::fake())
    }

    fn fixture_with_mpv(mpv: MpvPlayer) -> Arc<PlayerOrchestrator> {
        let mpv = Arc::new(mpv);
        Arc::new(PlayerOrchestrator::new(
            PlaybackController::new(mpv.clone()),
            TrackResolver::new(Arc::new(YtDlpService::new())),
            mpv.subscribe_events(),
            mpv.subscribe_status(),
            None,
        ))
    }

    fn track(title: &str) -> SearchResult {
        SearchResult {
            id: "local:/fake.wav".into(),
            title: title.into(),
            artist: None,
            duration_seconds: 10,
            thumbnail_url: String::new(),
        }
    }

    fn youtube(id: &str) -> SearchResult {
        SearchResult {
            id: id.into(),
            ..track(id)
        }
    }

    fn radio_fixture(
        results: Vec<SearchResult>,
        gated: bool,
        failure: bool,
    ) -> (Arc<PlayerOrchestrator>, Arc<RadioFixture>) {
        let mut player = fixture();
        let fixture = Arc::new(RadioFixture {
            results,
            failure,
            gate: gated.then(|| ResolutionGate {
                entered: tokio::sync::Notify::new(),
                release: tokio::sync::Semaphore::new(0),
            }),
            calls: AtomicU32::new(0),
            completed: tokio::sync::Notify::new(),
        });
        Arc::get_mut(&mut player).unwrap().resolver.radio_fixture = Some(fixture.clone());
        (player, fixture)
    }

    async fn eof(player: &Arc<PlayerOrchestrator>) {
        player.handle_end_file("eof".into(), None, None, None).await;
    }

    async fn radio_completed(fixture: &RadioFixture) {
        tokio::time::timeout(Duration::from_secs(2), fixture.completed.notified())
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn radio_refills_empty_queue_on_eof_and_starts_first_track() {
        let recommendations: Vec<_> = (0..12).map(|n| youtube(&format!("video{n:06}"))).collect();
        let (player, fake) = radio_fixture(recommendations.clone(), false, false);
        player.set_radio(true).await;
        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();
        player.clear_queue().await;

        eof(&player).await;
        radio_completed(&fake).await;
        let queue = player.get_queue().await;
        assert_eq!(queue.len(), 10);
        assert_eq!(queue[0].track, recommendations[0]);
        assert_eq!(
            player.get_state().await.current,
            Some(recommendations[0].clone())
        );
    }

    #[tokio::test]
    async fn radio_does_not_refill_while_looping_with_a_successor_when_disabled_or_for_local_files()
    {
        for (enabled, looping, has_next, local) in [
            (true, true, false, false),
            (true, false, true, false),
            (false, false, false, false),
            (true, false, false, true),
        ] {
            let (player, fake) = radio_fixture(vec![youtube("nextTrack01")], false, false);
            player.set_radio(enabled).await;
            player.set_loop(looping).await.unwrap();
            let seed = if local {
                track("local")
            } else {
                youtube("dQw4w9WgXcQ")
            };
            player.play(seed).await.unwrap();
            player.clear_queue().await;
            let manual = track("manual successor");
            if has_next {
                player.add_to_queue(manual.clone()).await;
            }
            eof(&player).await;
            assert!(player.radio_request.lock().await.is_none());
            assert_eq!(fake.calls.load(Ordering::SeqCst), 0);
            assert_eq!(player.get_state().await.current, has_next.then_some(manual));
        }
    }

    #[tokio::test]
    async fn newer_user_play_discards_stale_radio_result() {
        let (player, fake) = radio_fixture(vec![youtube("nextTrack01")], true, false);
        let gate = fake.gate.as_ref().unwrap();
        player.set_radio(true).await;
        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();
        player.clear_queue().await;
        eof(&player).await;
        tokio::time::timeout(Duration::from_secs(2), gate.entered.notified())
            .await
            .unwrap();

        player.play(track("user selection")).await.unwrap();
        gate.release.add_permits(1);
        radio_completed(&fake).await;
        assert_eq!(
            player.get_state().await.current,
            Some(track("user selection"))
        );
        assert_eq!(player.get_queue().await.len(), 1);
    }

    #[tokio::test]
    async fn radio_prefills_without_interrupting_playback_and_shares_fetch_with_eof() {
        for ends_during_fetch in [false, true] {
            let seed = youtube("dQw4w9WgXcQ");
            let next = youtube("nextTrack01");
            let (player, fake) = radio_fixture(vec![next.clone()], true, false);
            player.set_radio(false).await;
            let gate = fake.gate.as_ref().unwrap();
            player.play(seed.clone()).await.unwrap();
            player.clear_queue().await;
            let mut events = player.subscribe_events();
            player.set_radio(true).await;
            assert!(matches!(
                events.try_recv().unwrap(),
                OrchestratorEvent::RadioChanged(true)
            ));
            tokio::time::timeout(Duration::from_secs(2), gate.entered.notified())
                .await
                .unwrap();
            if ends_during_fetch {
                eof(&player).await;
            }
            gate.release.add_permits(1);
            radio_completed(&fake).await;
            assert_eq!(fake.calls.load(Ordering::SeqCst), 1);
            assert_eq!(player.get_queue().await[0].track, next);
            let current = if ends_during_fetch { next } else { seed };
            assert_eq!(player.get_state().await.current, Some(current));
        }
    }

    #[tokio::test]
    async fn radio_skips_recent_and_duplicate_ids_and_evicts_old_history() {
        let old = youtube("video000000");
        let recent = youtube("video000050");
        let fresh = youtube("nextTrack01");
        let (player, fake) = radio_fixture(
            vec![recent, old.clone(), fresh.clone(), fresh.clone()],
            false,
            false,
        );
        player.set_radio(true).await;
        for n in 0..=50 {
            player.play(youtube(&format!("video{n:06}"))).await.unwrap();
        }
        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();
        eof(&player).await;
        radio_completed(&fake).await;
        let queue = player.get_queue().await;
        let refilled: Vec<_> = queue[52..].iter().map(|item| &item.track).collect();
        assert_eq!(refilled, vec![&old, &fresh]);
        assert_eq!(player.recent_video_ids.lock().await.len(), RADIO_HISTORY);
    }

    #[tokio::test]
    async fn radio_failure_emits_playback_error_and_leaves_player_stopped() {
        let (player, fake) = radio_fixture(vec![], false, true);
        player.set_radio(true).await;
        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();
        let mut events = player.subscribe_events();
        eof(&player).await;
        radio_completed(&fake).await;
        assert!(player.get_state().await.current.is_none());
        assert!(std::iter::from_fn(|| events.try_recv().ok()).any(|event| matches!(
            event, OrchestratorEvent::PlaybackError(message) if message == "No se pudo continuar la radio."
        )));
    }

    #[tokio::test]
    async fn restored_session_stays_idle_and_shutdown_saves_position() {
        let dir = crate::services::session::tests::temp_dir();
        let path = dir.join("session.json");
        let saved = youtube("dQw4w9WgXcQ");
        let snapshot = SessionSnapshot::new(
            vec![saved.clone(), saved.clone()],
            37.0,
            Some(LastSession {
                track: saved.clone(),
                position_seconds: 15.0,
            }),
            true,
            false,
        );
        std::fs::write(&path, serde_json::to_vec(&snapshot).unwrap()).unwrap();
        let (fixture, _) = radio_fixture(vec![], false, false);
        let player = Arc::new(
            Arc::try_unwrap(fixture)
                .ok()
                .unwrap()
                .with_restored_session(path.clone())
                .await,
        );
        let state = player.get_state().await;
        assert_eq!(state.status, PlaybackStatus::Stopped);
        assert!((state.volume - 37.0).abs() < f64::EPSILON);
        assert!(state.radio_enabled);
        let queue = player.get_queue().await;
        assert_eq!(queue.len(), 2);
        assert_ne!(queue[0].id, queue[1].id);
        assert_eq!(player.get_last_session().await.unwrap().track, saved);

        player.resume_session().await.unwrap();
        let load_id = player.load_id.load(Ordering::SeqCst);
        player
            .handle_mpv_event(MpvEvent::PositionChanged {
                position_seconds: 27.5,
                load_id: Some(load_id),
            })
            .await;
        player.stop().await.unwrap();
        player.shutdown().await;
        let restored = SessionSnapshot::load(&path).unwrap();
        assert_eq!(restored.last_track, Some(saved));
        assert!((restored.last_position_seconds - 27.5).abs() < f64::EPSILON);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn missing_local_file_has_no_last_session() {
        let dir = crate::services::session::tests::temp_dir();
        let path = dir.join("session.json");
        let missing = dir.join("missing.wav");
        let mut player = Arc::try_unwrap(fixture())
            .ok()
            .unwrap()
            .with_restored_session(path)
            .await;
        for id in [
            missing.to_string_lossy().into_owned(),
            format!("local:{}", missing.display()),
            format!("file://{}", missing.display()),
        ] {
            *player.session.as_mut().unwrap().last.get_mut() = Some(LastSession {
                track: SearchResult {
                    id,
                    ..track("missing")
                },
                position_seconds: 20.0,
            });
            assert!(player.get_last_session().await.is_none());
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn resume_seeks_only_after_matching_file_and_duration() {
        let dir = crate::services::session::tests::temp_dir();
        let path = dir.join("session.json");
        let media = dir.join("present.wav");
        std::fs::write(&media, []).unwrap();
        let snapshot = SessionSnapshot::new(
            vec![],
            100.0,
            Some(LastSession {
                track: SearchResult {
                    id: format!("local:{}", media.display()),
                    ..track("resume")
                },
                position_seconds: 20.0,
            }),
            false,
            false,
        );
        std::fs::write(&path, serde_json::to_vec(&snapshot).unwrap()).unwrap();

        for superseded in [false, true] {
            let (mpv, mut commands) = MpvPlayer::controlled_fake();
            let player = Arc::new(
                Arc::try_unwrap(fixture_with_mpv(mpv))
                    .ok()
                    .unwrap()
                    .with_restored_session(path.clone())
                    .await,
            );
            let acknowledge_load = async {
                for prefix in [
                    "load:",
                    "resume",
                    "volume",
                    "loop-file",
                    "af",
                    "force-media-title",
                ] {
                    let (command, reply) = commands.recv().await.unwrap();
                    assert!(command.starts_with(prefix), "unexpected command {command}");
                    reply.send(Ok(())).unwrap();
                }
            };
            let (result, ()) = tokio::join!(player.resume_session(), acknowledge_load);
            result.unwrap();
            let load_id = player.load_id.load(Ordering::SeqCst);
            player
                .handle_mpv_event(MpvEvent::DurationChanged {
                    duration_seconds: 90.0,
                    load_id: Some(load_id - 1),
                })
                .await;
            player
                .handle_mpv_event(MpvEvent::FileLoaded { load_id })
                .await;
            assert!(commands.try_recv().is_err());
            if superseded {
                let acknowledge_stop = async {
                    let (command, reply) = commands.recv().await.unwrap();
                    assert_eq!(command, "stop");
                    reply.send(Ok(())).unwrap();
                };
                let (result, ()) = tokio::join!(player.stop(), acknowledge_stop);
                result.unwrap();
            }
            let duration = player.handle_mpv_event(MpvEvent::DurationChanged {
                duration_seconds: 90.0,
                load_id: Some(load_id),
            });
            if superseded {
                duration.await;
                assert!(commands.try_recv().is_err());
            } else {
                let acknowledge_seek = async {
                    let (command, reply) = commands.recv().await.unwrap();
                    assert_eq!(command, "time-pos");
                    reply.send(Ok(())).unwrap();
                };
                tokio::join!(duration, acknowledge_seek);
                assert!((load_f64(&player.last_position) - 20.0).abs() < f64::EPSILON);
            }
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn duplicates_navigate_by_entry_and_previous_is_preserved() {
        let player = fixture();
        let a = player.add_to_queue(track("first")).await;
        let b = player.add_to_queue(track("second")).await;
        player.add_to_queue(track("third")).await;
        assert_ne!(a.id, b.id);
        player.play_queue_index(1).await.unwrap();
        player.next().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "third");
        player.previous().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "second");
    }

    #[tokio::test]
    async fn queue_item_id_survives_index_shifts_and_rejects_a_removed_entry() {
        let player = fixture();
        let preceding = player.add_to_queue(track("preceding")).await;
        player.add_to_queue(track("duplicate")).await;
        let selected = player.add_to_queue(track("selected")).await;
        player.add_to_queue(track("successor")).await;
        assert!(player.remove_from_queue(&preceding.id).await);

        player.play_queue_item(&selected.id).await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "selected");
        player.next().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "successor");

        assert!(player.remove_from_queue(&selected.id).await);
        let mut events = player.subscribe_events();
        let error = player.play_queue_item(&selected.id).await.unwrap_err();
        assert!(matches!(error, CadenceError::QueueError { message }
            if message == "This queue item is no longer in the queue."));
        assert!(events.try_recv().is_err());
        assert_eq!(player.get_state().await.current.unwrap().title, "successor");
    }

    #[tokio::test]
    async fn removing_active_keeps_audio_and_next_uses_former_successor() {
        let player = fixture();
        let a = player.add_to_queue(track("first")).await;
        player.add_to_queue(track("second")).await;
        player.add_to_queue(track("third")).await;
        player.play_queue_index(0).await.unwrap();
        assert!(player.remove_from_queue(&a.id).await);
        assert_eq!(player.get_state().await.current.unwrap().title, "first");
        player.next().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "second");
        player.stop().await.unwrap();
        assert!(player.get_state().await.current.is_none());
        assert_eq!(player.get_queue().await.len(), 2);
    }

    #[tokio::test]
    async fn slow_play_cannot_override_new_play_or_stop() {
        for stop in [false, true] {
            let mut player = fixture();
            let gate = Arc::new(ResolutionGate {
                entered: tokio::sync::Notify::new(),
                release: tokio::sync::Semaphore::new(0),
            });
            Arc::get_mut(&mut player).unwrap().resolver.gate = Some(gate.clone());
            let old = player.clone();
            let pending = tokio::spawn(async move {
                let mut t = track("old");
                t.id = "local:/blocked.wav".into();
                old.play(t).await.unwrap();
            });
            gate.entered.notified().await;
            if stop {
                player.stop().await.unwrap();
            } else {
                player.play(track("new")).await.unwrap();
            }
            gate.release.add_permits(1);
            pending.await.unwrap();
            let state = player.get_state().await;
            assert_eq!(
                state.current.map(|t| t.title),
                if stop { None } else { Some("new".into()) }
            );
            assert_eq!(player.get_queue().await.len(), usize::from(!stop));
        }
    }

    #[tokio::test]
    async fn slow_recovery_cannot_override_new_play_or_stop() {
        for stop in [false, true] {
            let mut player = fixture();
            let gate = Arc::new(ResolutionGate {
                entered: tokio::sync::Notify::new(),
                release: tokio::sync::Semaphore::new(0),
            });
            Arc::get_mut(&mut player).unwrap().resolver.gate = Some(gate.clone());
            player.play(track("original")).await.unwrap();
            let intent = player.intent.load(Ordering::SeqCst);
            let old = player.clone();
            let pending = tokio::spawn(async move {
                let mut t = track("old");
                t.id = "local:/blocked.wav".into();
                old.recover_track(t, 8.0, intent).await;
            });
            gate.entered.notified().await;
            if stop {
                player.stop().await.unwrap();
            } else {
                player.play(track("new")).await.unwrap();
            }
            gate.release.add_permits(1);
            pending.await.unwrap();
            assert_eq!(
                player.get_state().await.current.map(|t| t.title),
                if stop { None } else { Some("new".into()) }
            );
        }
    }

    #[tokio::test]
    async fn direct_play_enqueues_and_queue_edits_preserve_navigation() {
        let player = fixture();
        player.play(track("direct")).await.unwrap();
        assert_eq!(player.get_queue().await.len(), 1);
        let next = player.add_to_queue_next(track("inserted")).await;
        player.next().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "inserted");
        assert!(!player.remove_from_queue("missing").await);
        assert!(player.remove_from_queue(&next.id).await);
        player.set_loop(true).await.unwrap();
        player.next().await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "direct");
        player.clear_queue().await;
        assert!(player.get_queue().await.is_empty());
        assert!(player.get_state().await.current.is_some());
        player.next().await.unwrap();
        assert!(player.get_state().await.current.is_none());
        assert!(player.get_state().await.looping);
    }

    #[tokio::test]
    async fn stop_serializes_after_an_already_sent_load() {
        let (mpv, mut commands) = MpvPlayer::controlled_fake();
        let mpv = Arc::new(mpv);
        let player = Arc::new(PlayerOrchestrator::new(
            PlaybackController::new(mpv.clone()),
            TrackResolver::new(Arc::new(YtDlpService::new())),
            mpv.subscribe_events(),
            mpv.subscribe_status(),
            None,
        ));
        let mut events = player.subscribe_events();
        let old = player.clone();
        let playing = tokio::spawn(async move {
            old.play(track("old")).await.unwrap();
        });
        let (command, load_reply) = commands.recv().await.unwrap();
        assert_eq!(command, "load:/fake.wav");
        let stopping = player.stop();
        tokio::pin!(stopping);
        tokio::select! {
            biased;
            _ = &mut stopping => panic!("stop must wait for in-flight load"),
            _ = std::future::ready(()) => {}
        }
        assert!(commands.try_recv().is_err());
        load_reply.send(Ok(())).unwrap();
        let acknowledge = async {
            while let Some((command, reply)) = commands.recv().await {
                let stopped = command == "stop";
                reply.send(Ok(())).unwrap();
                if stopped {
                    break;
                }
            }
        };
        let (result, ()) = tokio::join!(stopping, acknowledge);
        result.unwrap();
        playing.await.unwrap();
        while let Ok(event) = events.try_recv() {
            assert!(!matches!(event, OrchestratorEvent::TrackStarted(_)));
        }
        assert!(commands.try_recv().is_err());
        assert!(player.get_state().await.current.is_none());
    }

    #[tokio::test]
    async fn eof_advance_cannot_supersede_a_newer_user_intent() {
        let player = fixture();
        player.play(track("old")).await.unwrap();
        let ended_intent = player.intent.load(Ordering::SeqCst);
        player.add_to_queue(track("successor")).await;
        player.play(track("new")).await.unwrap();
        player.next_owned(Some(ended_intent)).await.unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "new");
        player.stop().await.unwrap();
        player.next_owned(Some(ended_intent)).await.unwrap();
        assert!(player.get_state().await.current.is_none());
    }

    #[tokio::test]
    async fn playback_preserves_output_preferences_and_previous_restart() {
        let player = fixture();
        player.set_volume(37.0).await.unwrap();
        player.set_loop(true).await.unwrap();
        player.set_speed(1.25).await.unwrap();
        player
            .set_audio_preset(AudioPreset::BassBoost)
            .await
            .unwrap();
        player.play(track("first")).await.unwrap();
        player.add_to_queue(track("second")).await;
        player.next().await.unwrap();
        player.seek(5.0).await.unwrap();
        player.previous().await.unwrap();
        let state = player.get_state().await;
        assert_eq!(state.current.unwrap().title, "second");
        assert_eq!(state.position_seconds, 0.0);
        assert_eq!(state.volume, 37.0);
        assert!(state.looping);
        assert_eq!(state.speed, 1.25);
        assert_eq!(state.audio_preset, AudioPreset::BassBoost);
    }

    #[tokio::test]
    async fn audio_state_and_events_follow_mpv_acknowledgements() {
        let (mpv, mut commands) = MpvPlayer::controlled_fake();
        let player = fixture_with_mpv(mpv);
        let mut events = player.subscribe_events();
        for (preset, speed, accept) in [
            (AudioPreset::BassBoost, 1.25, true),
            (AudioPreset::Lofi, 0.8, false),
        ] {
            let previous = player.get_state().await;
            let change = async {
                let preset_result = player.set_audio_preset(preset).await;
                let speed_result = player.set_speed(speed).await;
                (preset_result, speed_result)
            };
            let acknowledge = async {
                for name in ["af", "speed"] {
                    let (command, reply) = commands.recv().await.unwrap();
                    assert_eq!(command, name);
                    let state = player.get_state().await;
                    assert_eq!(state.speed, previous.speed);
                    if accept && name == "speed" {
                        assert_eq!(state.audio_preset, preset);
                        assert!(matches!(events.try_recv().unwrap(),
                            OrchestratorEvent::AudioPresetChanged(value) if value == preset));
                    } else {
                        assert_eq!(state.audio_preset, previous.audio_preset);
                    }
                    assert!(events.try_recv().is_err());
                    let result = if accept {
                        Ok(())
                    } else {
                        Err(CadenceError::MpvCommand {
                            command,
                            message: "rejected".into(),
                        })
                    };
                    reply.send(result).unwrap();
                }
            };
            let ((preset_result, speed_result), ()) = tokio::join!(change, acknowledge);
            let state = player.get_state().await;
            if accept {
                preset_result.unwrap();
                speed_result.unwrap();
                assert_eq!(state.audio_preset, preset);
                assert_eq!(state.speed, speed);
                assert!(matches!(events.try_recv().unwrap(),
                    OrchestratorEvent::SpeedChanged(value) if value == speed));
            } else {
                assert!(matches!(
                    preset_result,
                    Err(CadenceError::MpvCommand { .. })
                ));
                assert!(matches!(speed_result, Err(CadenceError::MpvCommand { .. })));
                assert_eq!(state.audio_preset, previous.audio_preset);
                assert_eq!(state.speed, previous.speed);
            }
            assert!(events.try_recv().is_err());
        }

        player.handle_mpv_event(MpvEvent::Disconnected).await;
        assert!(matches!(
            events.try_recv().unwrap(),
            OrchestratorEvent::ConnectionChanged { connected: false }
        ));
        let state = player.get_state().await;
        assert_eq!(state.audio_preset, AudioPreset::Normal);
        assert_eq!(state.speed, 1.0);

        let acknowledge_restore = async {
            for name in ["volume", "loop-file", "af", "speed"] {
                let (command, reply) = commands.recv().await.unwrap();
                assert_eq!(command, name);
                reply.send(Ok(())).unwrap();
            }
        };
        tokio::join!(player.restore_after_reconnect(), acknowledge_restore);
        let state = player.get_state().await;
        assert_eq!(state.audio_preset, AudioPreset::Lofi);
        assert_eq!(state.speed, 0.8);
        assert!(matches!(
            events.try_recv().unwrap(),
            OrchestratorEvent::AudioPresetChanged(AudioPreset::Lofi)
        ));
        assert!(
            matches!(events.try_recv().unwrap(), OrchestratorEvent::SpeedChanged(speed) if speed == 0.8)
        );
    }

    fn gated_fixture() -> (Arc<PlayerOrchestrator>, Arc<ResolutionGate>) {
        let mut player = fixture();
        let gate = Arc::new(ResolutionGate {
            entered: tokio::sync::Notify::new(),
            release: tokio::sync::Semaphore::new(0),
        });
        Arc::get_mut(&mut player).unwrap().resolver.gate = Some(gate.clone());
        (player, gate)
    }

    fn last_mode(events: &mut broadcast::Receiver<OrchestratorEvent>) -> Option<PlayerMode> {
        let mut mode = None;
        while let Ok(event) = events.try_recv() {
            match event {
                OrchestratorEvent::StateChanged(value) => mode = Some(value),
                OrchestratorEvent::TrackStarted(track) => {
                    assert_ne!(track.title, "pending", "removed selection must not start");
                }
                _ => {}
            }
        }
        mode
    }

    #[tokio::test]
    async fn removing_pending_selection_restores_loaded_or_idle_mode() {
        for expected in [PlayerMode::Playing, PlayerMode::Paused, PlayerMode::Stopped] {
            let (player, gate) = gated_fixture();
            if expected != PlayerMode::Stopped {
                player.play(track("original")).await.unwrap();
                if expected == PlayerMode::Paused {
                    player.pause().await.unwrap();
                }
            }
            let mut blocked = track("pending");
            blocked.id = "local:/blocked.wav".into();
            let item = player.add_to_queue(blocked).await;
            let index = player.get_queue().await.len() - 1;
            let mut events = player.subscribe_events();
            let old = player.clone();
            let pending = tokio::spawn(async move { old.play_queue_index(index).await });
            gate.entered.notified().await;
            assert_eq!(last_mode(&mut events), Some(PlayerMode::Loading));
            assert!(player.remove_from_queue(&item.id).await);
            let restored = last_mode(&mut events);
            gate.release.add_permits(1);
            pending.await.unwrap().unwrap();
            assert_eq!(
                restored,
                Some(expected),
                "removal must restore mode immediately"
            );
            assert_eq!(
                last_mode(&mut events),
                None,
                "stale resolution must stay silent"
            );
            assert_eq!(
                player.get_state().await.current.map(|t| t.title),
                if expected == PlayerMode::Stopped {
                    None
                } else {
                    Some("original".into())
                }
            );
            assert!(!player
                .get_queue()
                .await
                .iter()
                .any(|entry| entry.id == item.id));
        }
    }

    #[tokio::test]
    async fn removed_pending_completion_cannot_override_successor_or_stop() {
        for stop in [false, true] {
            let (player, gate) = gated_fixture();
            player.play(track("original")).await.unwrap();
            let mut blocked = track("pending");
            blocked.id = "local:/blocked.wav".into();
            let item = player.add_to_queue(blocked).await;
            player.add_to_queue(track("successor")).await;
            let old = player.clone();
            let pending = tokio::spawn(async move { old.next().await });
            gate.entered.notified().await;
            assert!(player.remove_from_queue(&item.id).await);
            if stop {
                player.stop().await.unwrap();
            } else {
                player.next().await.unwrap();
            }
            let mut events = player.subscribe_events();
            gate.release.add_permits(1);
            pending.await.unwrap().unwrap();
            assert_eq!(last_mode(&mut events), None);
            assert_eq!(
                player.get_state().await.current.map(|t| t.title),
                if stop { None } else { Some("successor".into()) }
            );
            assert_eq!(player.get_queue().await.len(), 2);
        }
    }

    #[tokio::test]
    async fn repeated_next_advances_past_the_pending_entry() {
        let (player, gate) = gated_fixture();
        player.play(track("original")).await.unwrap();
        let mut blocked = track("pending");
        blocked.id = "local:/blocked.wav".into();
        player.add_to_queue(blocked).await;
        player.add_to_queue(track("successor")).await;
        let old = player.clone();
        let first = tokio::spawn(async move { old.next().await });
        gate.entered.notified().await;
        let mut events = player.subscribe_events();
        let second = player.next();
        tokio::pin!(second);
        let finished = tokio::select! {
            result = &mut second => Some(result),
            _ = gate.entered.notified() => None,
        };
        gate.release.add_permits(2);
        match finished {
            Some(result) => result.unwrap(),
            None => second.await.unwrap(),
        }
        first.await.unwrap().unwrap();
        assert_eq!(player.get_state().await.current.unwrap().title, "successor");
        assert_eq!(last_mode(&mut events), Some(PlayerMode::Playing));
        assert_eq!(player.get_queue().await.len(), 3);
    }

    #[tokio::test]
    async fn failed_resolution_retains_eof_and_reconnect_ownership() {
        let player = fixture();
        player.play(track("A")).await.unwrap();
        player.add_to_queue(track("successor")).await;
        let queue = player.get_queue().await;
        let mut events = player.subscribe_events();
        let mut failed = track("B");
        failed.id = "local:/resolution-error.wav".into();
        assert!(
            matches!(player.play(failed).await, Err(CadenceError::QueueError { message })
            if message == "test resolution failure")
        );
        assert_eq!(player.get_queue().await, queue);
        assert_eq!(player.get_state().await.current.unwrap().title, "A");
        let mode = last_mode(&mut events);
        player.pause().await.unwrap();
        player.restore_after_reconnect().await;
        assert_eq!(
            last_mode(&mut events),
            Some(PlayerMode::Paused),
            "retained audio must restore on reconnect"
        );
        player.resume().await.unwrap();
        player.handle_end_file("eof".into(), None, None, None).await;
        assert_eq!(player.get_state().await.current.unwrap().title, "successor");
        assert_eq!(mode, Some(PlayerMode::Playing));
        let mut ended = 0;
        let mut started = Vec::new();
        while let Ok(event) = events.try_recv() {
            match event {
                OrchestratorEvent::TrackEnded { reason } => {
                    assert_eq!(reason, "eof");
                    ended += 1;
                }
                OrchestratorEvent::TrackStarted(t) => started.push(t.title),
                _ => {}
            }
        }
        assert_eq!(ended, 1);
        assert_eq!(started, vec!["successor"]);
    }

    #[tokio::test]
    async fn repeated_next_behind_load_ack_reaches_third_entry() {
        tokio::time::timeout(Duration::from_secs(2), async {
            let (mpv, mut commands) = MpvPlayer::controlled_fake();
            let mpv = Arc::new(mpv);
            let player = Arc::new(PlayerOrchestrator::new(
                PlaybackController::new(mpv.clone()),
                TrackResolver::new(Arc::new(YtDlpService::new())),
                mpv.subscribe_events(),
                mpv.subscribe_status(),
                None,
            ));
            for title in ["A", "B", "C"] {
                player.add_to_queue(track(title)).await;
            }
            let mut events = player.subscribe_events();
            let loading = player.play_queue_index(0);
            tokio::pin!(loading);
            let (_, reply) = tokio::select! {
                result = &mut loading => panic!("load completed without ack: {result:?}"),
                command = commands.recv() => command.unwrap(),
            };
            let first = player.next();
            tokio::pin!(first);
            tokio::select! {
                result = &mut first => panic!("Next completed without ack: {result:?}"),
                _ = std::future::ready(()) => {}
            }
            let second = player.next();
            tokio::pin!(second);
            tokio::select! {
                result = &mut second => panic!("Next completed without ack: {result:?}"),
                _ = std::future::ready(()) => {}
            }
            assert!(commands.try_recv().is_err());
            reply.send(Ok(())).unwrap();
            let acknowledge = async {
                while let Some((_, reply)) = commands.recv().await {
                    reply.send(Ok(())).unwrap();
                }
            };
            tokio::select! {
                results = async { tokio::join!(loading, first, second) } => {
                    results.0.unwrap(); results.1.unwrap(); results.2.unwrap();
                }
                _ = acknowledge => panic!("command channel closed"),
            }
            assert_eq!(player.get_state().await.current.unwrap().title, "C");
            assert_eq!(player.get_queue().await.len(), 3);
            let mut started = Vec::new();
            while let Ok(event) = events.try_recv() {
                if let OrchestratorEvent::TrackStarted(t) = event {
                    started.push(t.title);
                }
            }
            assert_eq!(started, vec!["C"]);
        })
        .await
        .expect("load acknowledgement test timed out");
    }

    #[tokio::test]
    async fn repeated_previous_uses_pending_selection() {
        tokio::time::timeout(Duration::from_secs(2), async {
            let (player, gate) = gated_fixture();
            for title in ["A", "B", "C", "D"] {
                let mut item = track(title);
                if title == "C" {
                    item.id = "local:/blocked.wav".into();
                }
                player.add_to_queue(item).await;
            }
            player.play_queue_index(3).await.unwrap();
            let first = player.previous();
            tokio::pin!(first);
            tokio::select! {
                _ = &mut first => panic!("C must wait for resolution"),
                _ = gate.entered.notified() => {}
            }
            let mut events = player.subscribe_events();
            let second = player.previous();
            tokio::pin!(second);
            let selected_b = tokio::select! {
                result = &mut second => { result.unwrap(); true },
                _ = gate.entered.notified() => false,
            };
            gate.release.add_permits(2);
            if !selected_b {
                second.await.unwrap();
            }
            first.await.unwrap();
            assert_eq!(player.get_state().await.current.unwrap().title, "B");
            assert_eq!(player.get_queue().await.len(), 4);
            let mut started = Vec::new();
            while let Ok(event) = events.try_recv() {
                if let OrchestratorEvent::TrackStarted(t) = event {
                    started.push(t.title);
                }
            }
            assert_eq!(started, vec!["B"]);
        })
        .await
        .expect("Previous resolution test timed out");
    }

    #[test]
    fn f64_atomics_round_trip() {
        let atomic = AtomicU64::new(0);
        store_f64(&atomic, 42.5);
        assert!((load_f64(&atomic) - 42.5).abs() < f64::EPSILON);
    }

    #[test]
    fn events_serialize_with_type_and_data() {
        let ended = serde_json::to_value(OrchestratorEvent::TrackEnded {
            reason: "eof".to_string(),
        })
        .expect("serialize TrackEnded");
        assert_eq!(ended["type"], "TrackEnded");
        assert_eq!(ended["data"]["reason"], "eof");

        let connection =
            serde_json::to_value(OrchestratorEvent::ConnectionChanged { connected: false })
                .expect("serialize ConnectionChanged");
        assert_eq!(connection["type"], "ConnectionChanged");
        assert_eq!(connection["data"]["connected"], false);

        let state = serde_json::to_value(OrchestratorEvent::StateChanged(PlayerMode::Paused))
            .expect("serialize StateChanged");
        assert_eq!(state["data"], "Paused");

        let progress = serde_json::to_value(OrchestratorEvent::Progress {
            position_seconds: 12.5,
            duration_seconds: 187.0,
        })
        .expect("serialize Progress");
        assert_eq!(progress["type"], "Progress");
        assert_eq!(progress["data"]["position_seconds"], 12.5);
        assert_eq!(progress["data"]["duration_seconds"], 187.0);
    }

    #[test]
    fn bounded_retry_budget_is_small() {
        assert_eq!(MAX_URL_RETRIES, 2);
        assert!(URL_RETRY_DELAY > Duration::ZERO);
    }

    #[test]
    fn aborted_end_file_reasons_are_ignored() {
        // `loadfile` aborta el track anterior con "stop"; si lo tratáramos
        // como fin real, borraríamos el track recién cargado.
        assert!(is_abort_reason("stop"));
        assert!(is_abort_reason("quit"));
        assert!(!is_abort_reason("eof"));
        assert!(!is_abort_reason("error"));
    }

    #[tokio::test]
    async fn radio_enabled_defaults_to_true_and_prefills_on_file_loaded_with_single_track_in_queue()
    {
        let next = youtube("nextTrack01");
        let (player, fake) = radio_fixture(vec![next.clone()], false, false);
        assert!(player.get_state().await.radio_enabled);

        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();
        let load_id = player.load_id.load(Ordering::SeqCst);
        player
            .handle_mpv_event(MpvEvent::FileLoaded { load_id })
            .await;

        radio_completed(&fake).await;
        let queue = player.get_queue().await;
        assert_eq!(queue.len(), 2);
        assert_eq!(queue[1].track, next);
        assert_eq!(
            player.get_state().await.current,
            Some(youtube("dQw4w9WgXcQ"))
        );
    }

    #[tokio::test]
    async fn set_radio_true_prefills_when_only_current_track_is_in_queue() {
        let next = youtube("nextTrack01");
        let (player, fake) = radio_fixture(vec![next.clone()], false, false);
        player.set_radio(false).await;
        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();

        assert_eq!(player.get_queue().await.len(), 1);
        player.set_radio(true).await;

        radio_completed(&fake).await;
        let queue = player.get_queue().await;
        assert_eq!(queue.len(), 2);
        assert_eq!(queue[1].track, next);
    }

    #[tokio::test]
    async fn next_at_end_of_queue_triggers_radio_instead_of_stopping() {
        let next = youtube("nextTrack01");
        let (player, fake) = radio_fixture(vec![next.clone()], false, false);
        player.play(youtube("dQw4w9WgXcQ")).await.unwrap();

        player.next().await.unwrap();
        radio_completed(&fake).await;

        assert_eq!(player.get_state().await.current, Some(next));
    }

    #[tokio::test]
    async fn play_tracks_replaces_queue_and_auto_advances_on_eof() {
        let player = fixture();
        player.play(track("stale")).await.unwrap();
        let list = vec![track("uno"), track("dos"), track("tres")];

        player.play_tracks(list, 1).await.unwrap();
        assert_eq!(player.get_queue().await.len(), 3);
        assert_eq!(player.get_state().await.current.unwrap().title, "dos");

        eof(&player).await;
        assert_eq!(player.get_state().await.current.unwrap().title, "tres");
    }

    #[tokio::test]
    async fn move_queue_item_preserves_active_index_and_set_shuffle_keeps_current_first() {
        let player = fixture();
        let list = vec![track("A"), track("B"), track("C"), track("D")];
        player.play_tracks(list, 1).await.unwrap();

        assert!(player.move_queue_item(3, 1).await);
        let queue = player.get_queue().await;
        let titles: Vec<_> = queue.iter().map(|i| i.track.title.as_str()).collect();
        assert_eq!(titles, vec!["A", "D", "B", "C"]);
        assert_eq!(*player.current_queue_index.read().await, Some(2));

        let mut events = player.subscribe_events();
        player.set_shuffle(true).await;
        assert!(player.get_state().await.shuffle_enabled);
        assert!(matches!(
            events.try_recv().unwrap(),
            OrchestratorEvent::ShuffleChanged(true)
        ));
        let shuffled = player.get_queue().await;
        assert_eq!(shuffled[2].track.title, "B");
        assert_eq!(shuffled.len(), 4);
    }
}
