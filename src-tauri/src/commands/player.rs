use std::sync::Arc;

use crate::errors::CadenceError;
use crate::models::player_state::PlayerState;
use crate::services::orchestrator::PlayerOrchestrator;
use tauri::{Emitter, State};

const YT_DLP_HEALTH_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);

#[tauri::command]
pub async fn state(
    orchestrator: State<'_, Arc<PlayerOrchestrator>>,
) -> Result<PlayerState, CadenceError> {
    Ok(orchestrator.get_state().await)
}

#[derive(Debug, serde::Serialize)]
pub struct HealthStatus {
    pub mpv: bool,
    pub yt_dlp: bool,
}

/// Diagnostic-only command: lets the frontend tell apart different failure modes.
#[tauri::command]
pub async fn health(
    orchestrator: State<'_, Arc<PlayerOrchestrator>>,
) -> Result<HealthStatus, CadenceError> {
    // mpv health: the supervisor reports whether the IPC socket is alive.
    let mpv_ok = orchestrator.is_connected();

    // yt-dlp health: check if binary exists and runs within a bounded timeout.
    let mut cmd = tokio::process::Command::new(crate::services::binaries::yt_dlp());
    cmd.arg("--version")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let yt_dlp_ok = match crate::services::binaries::launch_yt_dlp(&mut cmd).await {
        Ok(probe) => yt_dlp_responds(probe).await,
        Err(_) => false,
    };

    Ok(HealthStatus {
        mpv: mpv_ok,
        yt_dlp: yt_dlp_ok,
    })
}

async fn yt_dlp_responds(
    probe: impl std::future::Future<Output = std::io::Result<std::process::Output>>,
) -> bool {
    matches!(tokio::time::timeout(YT_DLP_HEALTH_TIMEOUT, probe).await,
        Ok(Ok(output)) if output.status.success())
}

/// Suscribe a eventos del orquestador (TrackStarted, TrackEnded, StateChanged,
/// ConnectionChanged, PlaybackError). El frontend usa `listen` de Tauri.
///
/// Es idempotente: si ya hay una suscripción activa (p. ej. el componente se
/// re-montó), no se registra una segunda tarea emisora.
#[tauri::command]
pub async fn subscribe_events(
    orchestrator: State<'_, Arc<PlayerOrchestrator>>,
    app: tauri::AppHandle,
) -> Result<(), CadenceError> {
    let Some(mut events) = orchestrator.take_events_subscription() else {
        return Ok(());
    };
    let app_handle = app.clone();

    tauri::async_runtime::spawn(async move {
        loop {
            match events.recv().await {
                Ok(event) => {
                    let _ = app_handle.emit("orchestrator-event", &event);
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                    tracing::warn!(skipped, "orchestrator event listener lagged");
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[cfg(unix)]
    use std::os::unix::process::ExitStatusExt;
    #[cfg(windows)]
    use std::os::windows::process::ExitStatusExt;

    #[tokio::test]
    async fn health_accepts_a_probe_slower_than_five_seconds() {
        assert!(
            yt_dlp_responds(async {
                tokio::time::sleep(Duration::from_millis(5100)).await;
                Ok(std::process::Output {
                    status: std::process::ExitStatus::from_raw(0),
                    stdout: Vec::new(),
                    stderr: Vec::new(),
                })
            })
            .await
        );
    }
}
