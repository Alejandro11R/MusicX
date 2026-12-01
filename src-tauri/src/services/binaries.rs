//! Localiza los ejecutables externos (`mpv`, `yt-dlp`).
//!
//! En el instalador de Windows ambos viajan junto a `cadence.exe`, así que el
//! usuario final no necesita instalar nada ni tocar el PATH. Si no hay copia
//! empaquetada (desarrollo, Linux), se usa el nombre a secas y el sistema lo
//! busca en el PATH como siempre.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use once_cell::sync::Lazy;

static MPV: Lazy<PathBuf> = Lazy::new(|| resolve("mpv"));
static YT_DLP: Lazy<PathBuf> = Lazy::new(|| resolve("yt-dlp"));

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
        let mut cmd = tokio::process::Command::new(yt_dlp());
        cmd.arg("-U")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);

        match tokio::time::timeout(Duration::from_secs(120), cmd.status()).await {
            Ok(Ok(status)) => tracing::info!(%status, "yt-dlp self-update finished"),
            Ok(Err(err)) => tracing::warn!(error = %err, "yt-dlp self-update failed to start"),
            Err(_) => tracing::warn!("yt-dlp self-update timed out"),
        }
    });
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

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
