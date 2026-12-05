use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use tokio::sync::{Mutex, Notify, RwLock};

use crate::models::search_result::SearchResult;
use crate::services::yt_dlp::is_youtube_video_id;

const VERSION: u32 = 1;
static TEMP_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Deserialize, PartialEq, Serialize)]
pub struct SessionSnapshot {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub queue: Vec<SearchResult>,
    #[serde(default = "default_volume")]
    pub volume: f64,
    #[serde(default)]
    pub last_track: Option<SearchResult>,
    #[serde(default)]
    pub last_position_seconds: f64,
    #[serde(default = "default_radio_enabled")]
    pub radio_enabled: bool,
    #[serde(default)]
    pub shuffle_enabled: bool,
}

fn default_volume() -> f64 {
    100.0
}

fn default_radio_enabled() -> bool {
    true
}

#[derive(Clone, Debug, Serialize)]
pub struct LastSession {
    pub track: SearchResult,
    pub position_seconds: f64,
}

impl LastSession {
    pub(super) fn is_available(&self) -> bool {
        let id = &self.track.id;
        if let Some(path) = id
            .strip_prefix("local:")
            .or_else(|| id.strip_prefix("file://"))
        {
            return Path::new(path).is_file();
        }
        is_youtube_video_id(id) || Path::new(id).is_file()
    }

    pub(super) fn seek_position(&self, duration: f64) -> Option<f64> {
        let position = self.position_seconds;
        (duration.is_finite() && position > 5.0 && position < duration - 5.0).then_some(position)
    }
}

impl SessionSnapshot {
    pub(super) fn new(
        queue: Vec<SearchResult>,
        volume: f64,
        last: Option<LastSession>,
        radio_enabled: bool,
        shuffle_enabled: bool,
    ) -> Self {
        let (last_track, last_position_seconds) = last.map_or((None, 0.0), |last| {
            (Some(last.track), last.position_seconds)
        });
        Self {
            version: VERSION,
            queue,
            volume,
            last_track,
            last_position_seconds,
            radio_enabled,
            shuffle_enabled,
        }
    }

    pub(super) fn load(path: &Path) -> Option<Self> {
        let result = fs::read(path)
            .and_then(|bytes| serde_json::from_slice::<Self>(&bytes).map_err(io::Error::other));
        match result {
            Ok(snapshot) if snapshot.version == VERSION => Some(snapshot),
            Ok(snapshot) => {
                tracing::warn!(
                    version = snapshot.version,
                    "ignoring unknown session version"
                );
                None
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => None,
            Err(err) => {
                tracing::warn!(error = %err, "could not read playback session");
                None
            }
        }
    }

    fn write(&self, path: &Path) -> io::Result<()> {
        let parent = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent)?;
        let bytes = serde_json::to_vec(self).map_err(io::Error::other)?;
        let temp = parent.join(format!(
            ".session-{}-{}.tmp",
            std::process::id(),
            TEMP_ID.fetch_add(1, Ordering::Relaxed)
        ));
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        let written = file.write_all(&bytes).and_then(|()| file.sync_all());
        drop(file);
        let result = written.and_then(|()| fs::rename(&temp, path));
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result
    }
}

pub(super) struct SessionStore {
    path: PathBuf,
    pub last: RwLock<Option<LastSession>>,
    pub changed: Notify,
    pub closed: AtomicBool,
    pub saving: Mutex<()>,
}

impl SessionStore {
    pub fn new(path: PathBuf, last: Option<LastSession>) -> Self {
        Self {
            path,
            last: RwLock::new(last),
            changed: Notify::new(),
            closed: AtomicBool::new(false),
            saving: Mutex::new(()),
        }
    }

    pub async fn write(&self, snapshot: SessionSnapshot) {
        let path = self.path.clone();
        match tokio::task::spawn_blocking(move || snapshot.write(&path)).await {
            Ok(Ok(())) => {}
            Ok(Err(err)) => tracing::warn!(error = %err, "could not save playback session"),
            Err(err) => tracing::warn!(error = %err, "session save task failed"),
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
pub(super) mod tests {
    use super::*;

    pub(crate) fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "cadence-session-test-{}-{}",
            std::process::id(),
            TEMP_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        dir
    }

    fn saved_track() -> LastSession {
        LastSession {
            track: SearchResult {
                id: "dQw4w9WgXcQ".into(),
                title: "Track".into(),
                artist: None,
                duration_seconds: 100,
                thumbnail_url: String::new(),
            },
            position_seconds: 27.5,
        }
    }

    #[test]
    fn snapshot_round_trips_and_defaults_missing_fields() {
        let dir = temp_dir();
        let path = dir.join("session.json");
        let last = saved_track();
        let snapshot = SessionSnapshot::new(vec![last.track.clone()], 32.0, Some(last), true, true);
        snapshot.write(&path).unwrap();
        assert_eq!(SessionSnapshot::load(&path), Some(snapshot));
        fs::write(&path, r#"{"version":1}"#).unwrap();
        assert_eq!(
            SessionSnapshot::load(&path),
            Some(SessionSnapshot::new(vec![], 100.0, None, true, false))
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn corrupt_and_unknown_versions_are_ignored() {
        let dir = temp_dir();
        let path = dir.join("session.json");
        for invalid in ["{", r#"{"version":42}"#, "{}"] {
            fs::write(&path, invalid).unwrap();
            assert!(SessionSnapshot::load(&path).is_none());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn atomic_write_replaces_file_and_cleans_up_temp_file() {
        let dir = temp_dir();
        let path = dir.join("session.json");
        for volume in [10.0, 20.0] {
            let snapshot = SessionSnapshot::new(vec![], volume, None, false, false);
            snapshot.write(&path).unwrap();
            assert_eq!(SessionSnapshot::load(&path), Some(snapshot));
        }
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        let blocked = dir.join("blocked");
        fs::create_dir(&blocked).unwrap();
        assert!(SessionSnapshot::new(vec![], 100.0, None, false, false)
            .write(&blocked)
            .is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn resume_seek_requires_strict_five_second_margins() {
        let mut last = saved_track();
        for (position, expected) in [
            (5.0, None),
            (5.01, Some(5.01)),
            (94.99, Some(94.99)),
            (95.0, None),
            (f64::NAN, None),
        ] {
            last.position_seconds = position;
            assert_eq!(last.seek_position(100.0), expected);
            assert_eq!(last.seek_position(0.0), None);
        }
    }
}
