use std::path::PathBuf;

use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum CadenceError {
    #[error("failed to start mpv: {0}")]
    MpvSpawn(#[source] std::io::Error),

    #[error("timed out waiting for mpv's IPC socket at {0}")]
    MpvSocketTimeout(PathBuf),

    #[error("lost connection to mpv")]
    MpvConnectionClosed,

    #[error("I/O error communicating with mpv: {0}")]
    MpvIo(#[source] std::io::Error),

    #[error("failed to (de)serialize an mpv IPC message: {0}")]
    MpvSerialize(#[source] serde_json::Error),

    #[error("mpv rejected command {command}: {message}")]
    MpvCommand { command: String, message: String },

    #[error("failed to start yt-dlp: {0}")]
    YtDlpSpawn(#[source] std::io::Error),

    #[error("I/O error running yt-dlp: {0}")]
    YtDlpIo(#[source] std::io::Error),

    #[error("yt-dlp did not finish within the timeout")]
    YtDlpTimeout,

    #[error("yt-dlp exited with an error: {message}")]
    YtDlpExecution { message: String },

    #[error("failed to parse yt-dlp's output: {0}")]
    YtDlpParse(#[source] serde_json::Error),

    #[error("yt-dlp found no audio stream for video {video_id}")]
    YtDlpNoAudioStream { video_id: String },

    #[error("YouTube requires sign-in to resolve video {video_id}")]
    YtDlpAuthRequired { video_id: String },

    #[error("queue error: {message}")]
    QueueError { message: String },

    #[error("lyrics error: {message}")]
    Lyrics { message: String },
}

impl CadenceError {
    /// A message safe to show the user: no raw process stderr, socket
    /// paths, or protocol internals — just enough to know what happened
    /// and whether trying again makes sense. `Display` (used for logs,
    /// e.g. the `eprintln!` in yt_dlp::resolve_audio) keeps the full detail;
    /// this is deliberately a separate, shorter message.
    fn user_message(&self) -> &str {
        match self {
            CadenceError::YtDlpAuthRequired { .. } => {
                "This video requires YouTube sign-in or has restrictions. Try another result."
            }
            CadenceError::YtDlpNoAudioStream { .. } => {
                "Couldn't find an audio stream for this track. Try another result."
            }
            CadenceError::YtDlpExecution { .. } => "Couldn't play this track. Try another result.",
            CadenceError::YtDlpTimeout => {
                "yt-dlp took too long to respond. Check your connection and try again."
            }
            CadenceError::YtDlpSpawn(_) | CadenceError::YtDlpIo(_) => {
                "yt-dlp isn't available. Reinstall Cadence."
            }
            CadenceError::YtDlpParse(_) => "Got an unexpected response while searching.",
            CadenceError::MpvSpawn(_)
            | CadenceError::MpvIo(_)
            | CadenceError::MpvConnectionClosed
            | CadenceError::MpvSocketTimeout(_) => {
                "Lost connection to the audio player. Try restarting Cadence."
            }
            CadenceError::MpvSerialize(_) | CadenceError::MpvCommand { .. } => {
                "The audio player rejected that action."
            }
            CadenceError::QueueError { message } => message,
            CadenceError::Lyrics { .. } => "No pudimos cargar la letra de este tema.",
        }
    }
}

// Tauri serializes a command's `Err` to send it to the frontend, so this
// carries the user-facing message rather than the full Display output,
// which can include raw yt-dlp/mpv internals not fit for the UI.
impl Serialize for CadenceError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(self.user_message())
    }
}

/// Error tipado para el frontend con discriminante para manejo granular.
///
/// Todavía no se usa como tipo de retorno de los comandos (el frontend espera
/// un string), pero se mantiene listo para migrar el contrato IPC sin romper
/// a los consumidores actuales.
#[allow(dead_code)]
#[derive(Debug, Serialize, Clone)]
#[serde(tag = "type", content = "data")]
pub enum FrontendError {
    YtDlpAuthRequired { video_id: String },
    YtDlpNoAudioStream { video_id: String },
    YtDlpTimeout,
    YtDlpUnavailable,
    MpvConnectionLost,
    MpvCommandRejected { command: String, reason: String },
    NetworkError,
    Unknown { message: String },
}

impl From<CadenceError> for FrontendError {
    fn from(err: CadenceError) -> Self {
        match err {
            CadenceError::YtDlpAuthRequired { video_id } => {
                FrontendError::YtDlpAuthRequired { video_id }
            }
            CadenceError::YtDlpNoAudioStream { video_id } => {
                FrontendError::YtDlpNoAudioStream { video_id }
            }
            CadenceError::YtDlpTimeout => FrontendError::YtDlpTimeout,
            CadenceError::YtDlpSpawn(_) | CadenceError::YtDlpIo(_) => {
                FrontendError::YtDlpUnavailable
            }
            CadenceError::YtDlpExecution { .. } | CadenceError::YtDlpParse(_) => {
                FrontendError::Unknown {
                    message: err.user_message().to_string(),
                }
            }
            CadenceError::MpvConnectionClosed | CadenceError::MpvSocketTimeout(_) => {
                FrontendError::MpvConnectionLost
            }
            CadenceError::MpvCommand { command, message } => FrontendError::MpvCommandRejected {
                command,
                reason: message,
            },
            CadenceError::MpvSpawn(_) | CadenceError::MpvIo(_) | CadenceError::MpvSerialize(_) => {
                FrontendError::MpvConnectionLost
            }
            CadenceError::QueueError { message } => FrontendError::Unknown { message },
            CadenceError::Lyrics { message } => FrontendError::Unknown { message },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queue_errors_serialize_the_user_facing_message() -> Result<(), serde_json::Error> {
        let message = "This queue item is no longer in the queue.";
        let error = CadenceError::QueueError {
            message: message.into(),
        };
        assert_eq!(serde_json::to_value(error)?, message);
        Ok(())
    }
}
