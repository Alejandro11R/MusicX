use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use tauri::{async_runtime, AppHandle, Manager};
use tokio::sync::{broadcast, mpsc};

use crate::models::player_state::{PlaybackStatus, PlayerState};
use crate::models::search_result::SearchResult;

use super::orchestrator::{OrchestratorEvent, PlayerMode, PlayerOrchestrator};

const SEEK_STEP_SECONDS: f64 = 5.0;
const SEEK_JUMP_SECONDS: f64 = 2.0;
const PROGRESS_INTERVAL: Duration = Duration::from_secs(5);
// Souvlaki converts to signed 100 ns ticks on Windows and signed µs on Linux.
const MAX_MEDIA_DURATION: Duration = Duration::from_secs((i64::MAX / 10_000_000) as u64);

#[derive(Debug, PartialEq)]
enum PlayerCommand {
    Resume,
    Pause,
    Next,
    Previous,
    Stop,
    Seek(f64),
}

fn player_command(event: MediaControlEvent, state: &PlayerState) -> Option<PlayerCommand> {
    use MediaControlEvent as Event;

    let track = state.current.as_ref()?;
    let seek_to = match event {
        Event::Play => return Some(PlayerCommand::Resume),
        Event::Pause => return Some(PlayerCommand::Pause),
        Event::Toggle if state.status == PlaybackStatus::Playing => {
            return Some(PlayerCommand::Pause);
        }
        Event::Toggle => return Some(PlayerCommand::Resume),
        Event::Next => return Some(PlayerCommand::Next),
        Event::Previous => return Some(PlayerCommand::Previous),
        Event::Stop => return Some(PlayerCommand::Stop),
        Event::SetPosition(position) => position.0.as_secs_f64(),
        Event::Seek(direction) => relative_position(state, direction, SEEK_STEP_SECONDS),
        Event::SeekBy(direction, offset) => {
            relative_position(state, direction, offset.as_secs_f64())
        }
        _ => return None,
    };

    let duration = if state.duration_seconds.is_finite() && state.duration_seconds > 0.0 {
        state.duration_seconds
    } else if track.duration_seconds > 0 {
        track.duration_seconds as f64
    } else {
        MAX_MEDIA_DURATION.as_secs_f64()
    };
    Some(PlayerCommand::Seek(seek_to.clamp(0.0, duration)))
}

fn relative_position(state: &PlayerState, direction: SeekDirection, offset: f64) -> f64 {
    let position = media_duration(state.position_seconds).as_secs_f64();
    match direction {
        SeekDirection::Forward => position + offset,
        SeekDirection::Backward => position - offset,
    }
}

fn media_duration(seconds: f64) -> Duration {
    if !seconds.is_finite() {
        return Duration::ZERO;
    }
    let seconds = seconds.max(0.0).min(MAX_MEDIA_DURATION.as_secs_f64());
    Duration::try_from_secs_f64(seconds).unwrap_or_default()
}

fn metadata(track: &SearchResult) -> MediaMetadata<'_> {
    let cover_url = track.thumbnail_url.as_str();
    MediaMetadata {
        title: Some(&track.title),
        // SMTC keeps the previous artist if the field is omitted.
        artist: Some(track.artist.as_deref().unwrap_or_default()),
        cover_url: reqwest::Url::parse(cover_url)
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https"))
            .map(|_| cover_url),
        duration: (track.duration_seconds > 0)
            .then(|| Duration::from_secs(track.duration_seconds).min(MAX_MEDIA_DURATION)),
        ..Default::default()
    }
}

#[derive(Debug, PartialEq)]
struct MediaUpdate {
    track: Option<SearchResult>,
    playback: MediaPlayback,
}

#[derive(Default)]
struct Timeline {
    status: PlaybackStatus,
    track_active: bool,
    last_sample: f64,
    last_published: Option<Instant>,
}

impl Timeline {
    fn on_event(
        &mut self,
        event: OrchestratorEvent,
        snapshot: Option<&PlayerState>,
        now: Instant,
    ) -> Option<MediaUpdate> {
        match event {
            OrchestratorEvent::TrackStarted(track) => {
                let position = snapshot
                    .filter(|state| {
                        state
                            .current
                            .as_ref()
                            .is_some_and(|item| item.id == track.id)
                    })
                    .map_or(0.0, |state| state.position_seconds);
                Some(self.start_track(track, position, now))
            }
            OrchestratorEvent::TrackEnded { .. }
            | OrchestratorEvent::StateChanged(PlayerMode::Stopped) => {
                let was_active = self.track_active;
                *self = Self::default();
                was_active.then_some(MediaUpdate {
                    track: None,
                    playback: MediaPlayback::Stopped,
                })
            }
            OrchestratorEvent::StateChanged(mode @ (PlayerMode::Playing | PlayerMode::Paused)) => {
                self.status = if mode == PlayerMode::Playing {
                    PlaybackStatus::Playing
                } else {
                    PlaybackStatus::Paused
                };
                let position = snapshot.map_or(self.last_sample, |state| state.position_seconds);
                self.track_active.then(|| self.publish(position, now))
            }
            OrchestratorEvent::Progress {
                position_seconds, ..
            } if self.track_active && position_seconds.is_finite() && position_seconds >= 0.0 => {
                // Compare adjacent samples so ordinary playback does not count as a seek.
                let jumped = (position_seconds - self.last_sample).abs() > SEEK_JUMP_SECONDS;
                self.last_sample = position_seconds;
                let due = self
                    .last_published
                    .is_none_or(|last| now.saturating_duration_since(last) >= PROGRESS_INTERVAL);
                (jumped || due).then(|| self.publish(position_seconds, now))
            }
            _ => None,
        }
    }

    fn resync(&mut self, state: PlayerState, now: Instant) -> MediaUpdate {
        *self = Self {
            status: state.status,
            ..Self::default()
        };
        match state.current {
            Some(track) => self.start_track(track, state.position_seconds, now),
            None => self.publish(0.0, now),
        }
    }

    fn start_track(&mut self, track: SearchResult, position: f64, now: Instant) -> MediaUpdate {
        self.track_active = true;
        let mut update = self.publish(position, now);
        update.track = Some(track);
        update
    }

    fn publish(&mut self, position: f64, now: Instant) -> MediaUpdate {
        let position = media_duration(position);
        self.last_sample = position.as_secs_f64();
        self.last_published = Some(now);
        let progress = Some(MediaPosition(position));
        let playback = match self.status {
            PlaybackStatus::Playing => MediaPlayback::Playing { progress },
            PlaybackStatus::Paused => MediaPlayback::Paused { progress },
            _ => MediaPlayback::Stopped,
        };
        MediaUpdate {
            track: None,
            playback,
        }
    }
}

#[derive(Default)]
struct Session {
    closed: bool,
    controls: Option<MediaControls>,
    tasks: Vec<async_runtime::JoinHandle<()>>,
}

pub(crate) fn start(app: &AppHandle, orchestrator: Arc<PlayerOrchestrator>) {
    app.manage(Mutex::new(Session::default()));
    let events = orchestrator.subscribe_events();
    let app = app.clone();

    async_runtime::spawn(async move {
        #[cfg(target_os = "linux")]
        if !session_bus_available().await {
            tracing::warn!("OS media controls unavailable: no D-Bus session bus");
            return;
        }

        // Queue this from Tokio so setup never waits for the platform API.
        let window_app = app.clone();
        if let Err(error) =
            app.run_on_main_thread(move || attach(&window_app, orchestrator, events))
        {
            tracing::warn!(%error, "could not schedule OS media controls");
        }
    });
}

#[cfg(target_os = "linux")]
async fn session_bus_available() -> bool {
    // zbus's background thread unwraps connection failures, so check the
    // default bus and common filesystem socket addresses before attaching.
    let path = match std::env::var("DBUS_SESSION_BUS_ADDRESS") {
        Ok(address) if address.is_empty() => return false,
        Ok(address) => match address.strip_prefix("unix:path=") {
            Some(path) if !path.contains([',', ';', '%']) => std::path::PathBuf::from(path),
            _ => return true, // Let zbus handle alternate address formats.
        },
        Err(_) => {
            let runtime_dir = std::env::var("XDG_RUNTIME_DIR").unwrap_or_else(|_| {
                format!("/run/user/{}", super::local_transport::effective_uid())
            });
            std::path::PathBuf::from(runtime_dir).join("bus")
        }
    };

    matches!(
        tokio::time::timeout(
            Duration::from_millis(250),
            tokio::net::UnixStream::connect(path)
        )
        .await,
        Ok(Ok(_))
    )
}

fn attach(
    app: &AppHandle,
    orchestrator: Arc<PlayerOrchestrator>,
    events: broadcast::Receiver<OrchestratorEvent>,
) {
    let Some(session) = app.try_state::<Mutex<Session>>() else {
        return;
    };
    let Ok(mut session) = session.lock() else {
        return;
    };
    if session.closed {
        return;
    }

    #[cfg(windows)]
    let hwnd: Option<*mut std::ffi::c_void> = {
        let Some(window) = app.get_webview_window("main") else {
            tracing::warn!("OS media controls unavailable: missing main window");
            return;
        };
        match window.hwnd() {
            Ok(handle) if !handle.0.is_null() => Some(handle.0),
            result => {
                tracing::warn!(?result, "OS media controls unavailable: missing main HWND");
                return;
            }
        }
    };
    #[cfg(not(windows))]
    let hwnd = None;

    let config = PlatformConfig {
        dbus_name: "cadence",
        display_name: "Cadence",
        hwnd,
    };
    let mut controls = match MediaControls::new(config) {
        Ok(controls) => controls,
        Err(error) => {
            tracing::warn!(%error, "OS media controls unavailable");
            return;
        }
    };

    let (key_tx, key_rx) = mpsc::unbounded_channel();
    if let Err(error) = controls.attach(move |event: MediaControlEvent| {
        let _ = key_tx.send(event);
    }) {
        tracing::warn!(%error, "could not attach OS media controls");
        return;
    }
    if let Err(error) = controls.set_playback(MediaPlayback::Stopped) {
        tracing::warn!(%error, "could not initialize OS playback status");
    }

    session.controls = Some(controls);
    session.tasks = vec![
        async_runtime::spawn(run_keys(app.clone(), orchestrator.clone(), key_rx)),
        async_runtime::spawn(publish_events(app.clone(), orchestrator, events)),
    ];
}

async fn run_keys(
    app: AppHandle,
    orchestrator: Arc<PlayerOrchestrator>,
    mut events: mpsc::UnboundedReceiver<MediaControlEvent>,
) {
    while let Some(event) = events.recv().await {
        let state = orchestrator.get_state().await;
        let Some(command) = player_command(event, &state) else {
            continue;
        };
        let result = match command {
            PlayerCommand::Resume => orchestrator.resume().await,
            PlayerCommand::Pause => orchestrator.pause().await,
            PlayerCommand::Next => orchestrator.next().await,
            PlayerCommand::Previous => orchestrator.previous().await,
            PlayerCommand::Stop => orchestrator.stop().await,
            PlayerCommand::Seek(position) => orchestrator.seek(position).await,
        };
        if let Err(error) = result {
            tracing::warn!(%error, ?command, "OS media command failed");
        }
    }

    // The zbus backend attaches asynchronously and drops the callback if its
    // service thread fails (for example if the bus address becomes invalid).
    tracing::warn!("OS media controls event source closed");
    let window_app = app.clone();
    let _ = app.run_on_main_thread(move || shutdown(&window_app));
}

async fn publish_events(
    app: AppHandle,
    orchestrator: Arc<PlayerOrchestrator>,
    mut events: broadcast::Receiver<OrchestratorEvent>,
) {
    let mut timeline = Timeline::default();
    loop {
        let update = match events.recv().await {
            Ok(event) => {
                let snapshot = match event {
                    OrchestratorEvent::TrackStarted(_)
                    | OrchestratorEvent::StateChanged(PlayerMode::Playing | PlayerMode::Paused) => {
                        Some(orchestrator.get_state().await)
                    }
                    _ => None,
                };
                timeline.on_event(event, snapshot.as_ref(), Instant::now())
            }
            Err(broadcast::error::RecvError::Lagged(skipped)) => {
                tracing::warn!(skipped, "OS media controls event listener lagged");
                events = orchestrator.subscribe_events();
                Some(timeline.resync(orchestrator.get_state().await, Instant::now()))
            }
            Err(broadcast::error::RecvError::Closed) => break,
        };
        if let Some(update) = update {
            let window_app = app.clone();
            if let Err(error) = app.run_on_main_thread(move || publish(&window_app, update)) {
                tracing::warn!(%error, "could not schedule OS media update");
                break;
            }
        }
    }
}

fn publish(app: &AppHandle, update: MediaUpdate) {
    let Some(session) = app.try_state::<Mutex<Session>>() else {
        return;
    };
    let Ok(mut session) = session.lock() else {
        return;
    };
    let Some(controls) = session.controls.as_mut() else {
        return;
    };
    if let Some(track) = update.track {
        if let Err(error) = controls.set_metadata(metadata(&track)) {
            tracing::warn!(%error, "could not publish OS track metadata");
        }
    }
    if let Err(error) = controls.set_playback(update.playback) {
        tracing::warn!(%error, "could not publish OS playback status");
    }
}

pub(crate) fn shutdown(app: &AppHandle) {
    let Some(session) = app.try_state::<Mutex<Session>>() else {
        return;
    };
    let controls = {
        let Ok(mut session) = session.lock() else {
            return;
        };
        session.closed = true;
        for task in session.tasks.drain(..) {
            task.abort();
        }
        session.controls.take()
    };

    if let Some(controls) = controls {
        detach_on_exit(controls);
    }
}

#[cfg(windows)]
fn detach_on_exit(controls: MediaControls) {
    drop(controls); // Souvlaki detaches from SMTC on drop.
}

#[cfg(target_os = "linux")]
fn detach_on_exit(mut controls: MediaControls) {
    // zbus detach joins its service thread. Let Tauri exit if the bus stalls.
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    match std::thread::Builder::new()
        .name("cadence-mpris-detach".into())
        .spawn(move || {
            if let Err(error) = controls.detach() {
                tracing::warn!(%error, "could not detach OS media controls");
            }
            let _ = done_tx.send(());
        }) {
        Ok(_) if done_rx.recv_timeout(Duration::from_millis(250)).is_err() => {
            tracing::warn!("MPRIS detach did not finish before shutdown");
        }
        Ok(_) => {}
        Err(error) => tracing::warn!(%error, "could not schedule MPRIS detach"),
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn track() -> SearchResult {
        SearchResult {
            id: "test-track".into(),
            title: "Test Track".into(),
            artist: Some("Test Artist".into()),
            duration_seconds: 90,
            thumbnail_url: "https://example.com/cover.png".into(),
        }
    }

    #[test]
    fn transport_keys_use_the_loaded_track_and_current_status() {
        use MediaControlEvent as Event;

        let mut state = PlayerState {
            current: Some(track()),
            status: PlaybackStatus::Playing,
            ..Default::default()
        };
        for (event, command) in [
            (Event::Play, PlayerCommand::Resume),
            (Event::Pause, PlayerCommand::Pause),
            (Event::Toggle, PlayerCommand::Pause),
            (Event::Next, PlayerCommand::Next),
            (Event::Previous, PlayerCommand::Previous),
            (Event::Stop, PlayerCommand::Stop),
        ] {
            assert_eq!(player_command(event.clone(), &state), Some(command));
            assert_eq!(player_command(event, &PlayerState::default()), None);
        }
        state.status = PlaybackStatus::Paused;
        assert_eq!(
            player_command(Event::Toggle, &state),
            Some(PlayerCommand::Resume)
        );
        assert_eq!(player_command(Event::Raise, &state), None);
    }

    #[test]
    fn absolute_and_relative_seeks_are_clamped() {
        use MediaControlEvent as Event;
        use SeekDirection::{Backward, Forward};

        let mut state = PlayerState {
            current: Some(track()),
            position_seconds: 3.0,
            duration_seconds: 80.0,
            ..Default::default()
        };
        let absolute = Event::SetPosition(MediaPosition(Duration::from_secs(100)));
        for (event, position) in [
            (absolute.clone(), 80.0),
            (Event::Seek(Backward), 0.0),
            (Event::Seek(Forward), 8.0),
            (Event::SeekBy(Forward, Duration::from_secs(2)), 5.0),
            (Event::SeekBy(Backward, Duration::from_secs(2)), 1.0),
        ] {
            assert_eq!(
                player_command(event, &state),
                Some(PlayerCommand::Seek(position))
            );
        }

        state.duration_seconds = f64::NAN;
        assert_eq!(
            player_command(absolute.clone(), &state),
            Some(PlayerCommand::Seek(90.0))
        );
        assert_eq!(player_command(absolute, &PlayerState::default()), None);
    }

    #[test]
    fn metadata_preserves_track_details_and_accepts_only_http_artwork() {
        let mut track = track();
        let media = metadata(&track);
        assert_eq!(media.title, Some("Test Track"));
        assert_eq!(media.artist, Some("Test Artist"));
        assert_eq!(media.duration, Some(Duration::from_secs(90)));
        assert_eq!(media.cover_url, Some("https://example.com/cover.png"));

        track.thumbnail_url = "http://example.com/cover.png".into();
        assert_eq!(
            metadata(&track).cover_url,
            Some(track.thumbnail_url.as_str())
        );

        for url in [
            "file:///tmp/cover.png",
            "ftp://example.com/cover.png",
            "bad url",
            "",
        ] {
            track.thumbnail_url = url.into();
            assert_eq!(metadata(&track).cover_url, None);
        }

        track.artist = None;
        track.duration_seconds = 0;
        assert_eq!(metadata(&track).artist, Some(""));
        assert_eq!(metadata(&track).duration, None);
        track.duration_seconds = u64::MAX;
        assert_eq!(metadata(&track).duration, Some(MAX_MEDIA_DURATION));
    }

    fn progress_event(position_seconds: f64) -> OrchestratorEvent {
        OrchestratorEvent::Progress {
            position_seconds,
            duration_seconds: 90.0,
        }
    }

    fn position(milliseconds: u64) -> Option<MediaPosition> {
        Some(MediaPosition(Duration::from_millis(milliseconds)))
    }

    #[test]
    fn track_and_playback_events_publish_metadata_and_state() {
        use OrchestratorEvent as Event;

        let mut timeline = Timeline::default();
        let now = Instant::now();
        assert_eq!(
            timeline.on_event(Event::StateChanged(PlayerMode::Playing), None, now),
            None
        );
        let started = timeline
            .on_event(Event::TrackStarted(track()), None, now)
            .unwrap();
        assert_eq!(started.track, Some(track()));
        assert_eq!(
            started.playback,
            MediaPlayback::Playing {
                progress: position(0)
            }
        );

        let state = PlayerState {
            current: Some(track()),
            position_seconds: 4.5,
            ..Default::default()
        };
        let paused = timeline
            .on_event(Event::StateChanged(PlayerMode::Paused), Some(&state), now)
            .unwrap();
        assert_eq!(
            paused.playback,
            MediaPlayback::Paused {
                progress: position(4500)
            }
        );

        let resumed = timeline
            .on_event(Event::StateChanged(PlayerMode::Playing), Some(&state), now)
            .unwrap();
        assert_eq!(
            resumed.playback,
            MediaPlayback::Playing {
                progress: position(4500)
            }
        );

        let ended = timeline.on_event(
            Event::TrackEnded {
                reason: "eof".into(),
            },
            None,
            now,
        );
        assert_eq!(ended.unwrap().playback, MediaPlayback::Stopped);
        assert_eq!(timeline.on_event(progress_event(4.5), None, now), None);

        timeline.on_event(Event::StateChanged(PlayerMode::Playing), None, now);
        timeline.on_event(Event::TrackStarted(track()), None, now);
        assert_eq!(
            timeline
                .on_event(Event::StateChanged(PlayerMode::Stopped), None, now)
                .unwrap()
                .playback,
            MediaPlayback::Stopped
        );
    }

    #[test]
    fn progress_publishes_every_five_seconds_or_on_a_seek_jump() {
        let mut timeline = Timeline::default();
        let start = Instant::now();
        timeline.on_event(
            OrchestratorEvent::StateChanged(PlayerMode::Playing),
            None,
            start,
        );
        timeline.on_event(OrchestratorEvent::TrackStarted(track()), None, start);

        for tick in 1..10 {
            let elapsed = Duration::from_millis(tick * 500);
            assert_eq!(
                timeline.on_event(progress_event(elapsed.as_secs_f64()), None, start + elapsed),
                None
            );
        }
        let regular = timeline
            .on_event(progress_event(5.0), None, start + PROGRESS_INTERVAL)
            .unwrap();
        assert_eq!(
            regular.playback,
            MediaPlayback::Playing {
                progress: position(5000)
            }
        );

        let shortly_after = start + Duration::from_millis(5500);
        assert_eq!(
            timeline.on_event(progress_event(7.0), None, shortly_after),
            None
        );
        assert_eq!(
            timeline.on_event(progress_event(f64::NAN), None, shortly_after),
            None
        );
        let forward = timeline
            .on_event(progress_event(25.0), None, shortly_after)
            .unwrap();
        assert_eq!(
            forward.playback,
            MediaPlayback::Playing {
                progress: position(25000)
            }
        );
        let backward = timeline
            .on_event(progress_event(10.0), None, shortly_after)
            .unwrap();
        assert_eq!(
            backward.playback,
            MediaPlayback::Playing {
                progress: position(10000)
            }
        );
        assert_eq!(
            timeline.on_event(progress_event(10.5), None, start + Duration::from_secs(10)),
            None
        );
    }

    #[test]
    fn resync_restores_metadata_and_position_after_missed_events() {
        let mut timeline = Timeline::default();
        let now = Instant::now();
        let snapshot = PlayerState {
            status: PlaybackStatus::Paused,
            current: Some(track()),
            position_seconds: 17.0,
            ..Default::default()
        };
        let update = timeline.resync(snapshot, now);
        assert_eq!(update.track, Some(track()));
        assert_eq!(
            update.playback,
            MediaPlayback::Paused {
                progress: position(17000)
            }
        );
        assert_eq!(
            timeline.resync(PlayerState::default(), now).playback,
            MediaPlayback::Stopped
        );
        assert_eq!(timeline.on_event(progress_event(17.0), None, now), None);
    }
}
