//! Localiza los ejecutables externos (`mpv`, `yt-dlp`).
//!
//! En el instalador de Windows ambos viajan junto a `cadence.exe`, así que el
//! usuario final no necesita instalar nada ni tocar el PATH. Si no hay copia
//! empaquetada (desarrollo, Linux), se usa el nombre a secas y el sistema lo
//! busca en el PATH como siempre.

use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Output, Stdio};
use std::time::Duration;
use std::{future::Future, io};

use once_cell::sync::Lazy;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::{Child, Command};
use tokio::sync::oneshot;
use tokio::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};

static MPV: Lazy<PathBuf> = Lazy::new(|| resolve("mpv"));
static YT_DLP: Lazy<PathBuf> = Lazy::new(|| resolve("yt-dlp"));
static YT_DLP_PROCESS_GATE: RwLock<()> = RwLock::const_new(());
const YT_DLP_UPDATE_LOCK_TIMEOUT: Duration = Duration::from_secs(35);

async fn yt_dlp_launch_guard() -> RwLockReadGuard<'static, ()> {
    YT_DLP_PROCESS_GATE.read().await
}

async fn yt_dlp_update_guard(timeout: Duration) -> Option<RwLockWriteGuard<'static, ()>> {
    tokio::time::timeout(timeout, YT_DLP_PROCESS_GATE.write())
        .await
        .ok()
}

pub(crate) async fn launch_yt_dlp(
    command: &mut Command,
) -> io::Result<impl Future<Output = io::Result<Output>>> {
    let launch = yt_dlp_launch_guard().await;
    let mut child = super::win_job::spawn(command)?;
    tracing::debug!(pid = ?child.id(), "[yt-dlp] spawned");
    let (mut reply, output) = oneshot::channel();
    tokio::spawn(async move {
        // Keep the executable locked through termination if the caller times out.
        let _launch = launch;
        tokio::select! {
            result = collect_output(&mut child) => {
                let _ = reply.send(result);
            }
            _ = reply.closed() => {}
        }
        if child.id().is_some() {
            let _ = child.kill().await;
        }
    });
    Ok(async move {
        output
            .await
            .map_err(|_| io::Error::other("yt-dlp process task stopped"))?
    })
}

async fn collect_output(child: &mut Child) -> io::Result<Output> {
    let stdout = read_pipe(child.stdout.take());
    let stderr = read_pipe(child.stderr.take());
    let (status, stdout, stderr) = tokio::try_join!(child.wait(), stdout, stderr)?;
    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

async fn read_pipe(pipe: Option<impl AsyncRead + Unpin>) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    if let Some(mut pipe) = pipe {
        pipe.read_to_end(&mut bytes).await?;
    }
    Ok(bytes)
}

/// Ruta a usar para lanzar mpv.
pub fn mpv() -> &'static Path {
    &MPV
}

/// Ruta a usar para lanzar yt-dlp.
pub fn yt_dlp() -> &'static Path {
    &YT_DLP
}

fn executable_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

fn resolve(name: &str) -> PathBuf {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    resolve_in(exe_dir.as_deref(), name)
}

fn resolve_in(exe_dir: Option<&Path>, name: &str) -> PathBuf {
    let file = executable_name(name);
    if let Some(dir) = exe_dir {
        for candidate in [dir.join(&file), dir.join("bin").join(&file)] {
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    PathBuf::from(name)
}

/// `true` si yt-dlp es la copia empaquetada junto a la app (no la del sistema).
fn yt_dlp_is_bundled() -> bool {
    yt_dlp().is_absolute()
}

/// YouTube rompe versiones viejas de yt-dlp cada pocas semanas. La copia
/// empaquetada se actualiza sola en segundo plano al arrancar; la del sistema
/// se deja en manos del gestor de paquetes. Cualquier fallo se ignora: la app
/// sigue funcionando con la versión que ya tiene.
pub fn spawn_yt_dlp_self_update() {
    if !yt_dlp_is_bundled() {
        return;
    }
    tauri::async_runtime::spawn(async {
        let Some(_update) = yt_dlp_update_guard(YT_DLP_UPDATE_LOCK_TIMEOUT).await else {
            tracing::warn!("yt-dlp self-update skipped while helpers are running");
            return;
        };
        let mut cmd = Command::new(yt_dlp());
        cmd.arg("-U")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);

        let mut child = match super::win_job::spawn(&mut cmd) {
            Ok(child) => child,
            Err(err) => {
                tracing::warn!(error = %err, "yt-dlp self-update failed to start");
                return;
            }
        };
        match tokio::time::timeout(Duration::from_secs(120), child.wait()).await {
            Ok(Ok(status)) => log_update_status(status),
            Ok(Err(err)) => tracing::warn!(error = %err, "yt-dlp self-update wait failed"),
            Err(_) => {
                tracing::warn!("yt-dlp self-update timed out");
                let _ = child.kill().await;
            }
        }
    });
}

fn log_update_status(status: ExitStatus) {
    if status.success() {
        tracing::info!(%status, "yt-dlp self-update finished");
    } else {
        tracing::warn!(%status, "yt-dlp self-update exited unsuccessfully");
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn update_wait_is_bounded_and_launches_wait_for_the_update() {
        let launch = yt_dlp_launch_guard().await;
        assert!(yt_dlp_update_guard(Duration::from_millis(10))
            .await
            .is_none());
        drop(launch);
        let update = yt_dlp_update_guard(Duration::from_secs(1)).await.unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(10), yt_dlp_launch_guard())
                .await
                .is_err()
        );
        drop(update);
        let _launch = tokio::time::timeout(Duration::from_secs(1), yt_dlp_launch_guard())
            .await
            .unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn cancelled_yt_dlp_launch_unblocks_update_after_reaping() {
        let mut command = Command::new("sleep");
        command.arg("30").kill_on_drop(true);
        let output = launch_yt_dlp(&mut command).await.unwrap();
        assert!(yt_dlp_update_guard(Duration::from_millis(10))
            .await
            .is_none());
        drop(output);
        assert!(yt_dlp_update_guard(Duration::from_secs(1)).await.is_some());
    }

    #[test]
    fn nonzero_update_exit_is_logged_as_a_warning() {
        use std::sync::{Arc, Mutex};
        use tracing_subscriber::{layer::Context, prelude::*, Layer};

        #[cfg(unix)]
        use std::os::unix::process::ExitStatusExt;
        #[cfg(windows)]
        use std::os::windows::process::ExitStatusExt;

        struct Levels(Arc<Mutex<Vec<tracing::Level>>>);
        impl<S: tracing::Subscriber> Layer<S> for Levels {
            fn on_event(&self, event: &tracing::Event<'_>, _ctx: Context<'_, S>) {
                self.0.lock().unwrap().push(*event.metadata().level());
            }
        }

        let levels = Arc::new(Mutex::new(Vec::new()));
        let subscriber = tracing_subscriber::registry().with(Levels(levels.clone()));
        tracing::subscriber::with_default(subscriber, || {
            log_update_status(ExitStatus::from_raw(1));
            log_update_status(ExitStatus::from_raw(0));
        });
        assert_eq!(
            *levels.lock().unwrap(),
            [tracing::Level::WARN, tracing::Level::INFO]
        );
    }

    #[test]
    fn falls_back_to_bare_name_without_bundled_copy() {
        let dir = std::env::temp_dir().join(format!("cadence-bin-empty-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(resolve_in(Some(&dir), "mpv"), PathBuf::from("mpv"));
        assert_eq!(resolve_in(None, "mpv"), PathBuf::from("mpv"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prefers_copy_next_to_the_executable() {
        let dir = std::env::temp_dir().join(format!("cadence-bin-side-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let bundled = dir.join(executable_name("yt-dlp"));
        std::fs::write(&bundled, b"").unwrap();
        std::fs::write(dir.join("bin").join(executable_name("mpv")), b"").unwrap();

        assert_eq!(resolve_in(Some(&dir), "yt-dlp"), bundled);
        assert_eq!(
            resolve_in(Some(&dir), "mpv"),
            dir.join("bin").join(executable_name("mpv"))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
