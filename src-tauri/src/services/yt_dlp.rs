use std::future::Future;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};

use dashmap::DashMap;
use once_cell::sync::Lazy;
use serde::Deserialize;
use tokio::process::Command;
use tokio::sync::Semaphore;
use tokio::time::timeout;

use crate::errors::CadenceError;
use crate::models::search_result::SearchResult;
use crate::services::innertube::InnerTubeClient;

const YT_DLP_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_CONCURRENT_YT_DLP: usize = 2;
const CACHE_TTL: Duration = Duration::from_secs(30 * 60); // 30 minutos
const SEARCH_CACHE_CAPACITY: usize = 200;
const AUDIO_CACHE_CAPACITY: usize = 500;
const CIRCUIT_BREAKER_THRESHOLD: u32 = 5;
const CIRCUIT_BREAKER_RESET: Duration = Duration::from_secs(60);
const INNERTUBE_BYPASS_TTL: Duration = Duration::from_secs(5 * 60);

/// Entrada de yt-dlp en modo flat-playlist.
#[derive(Debug, Deserialize)]
struct YtDlpEntry {
    id: String,
    title: String,
    artist: Option<String>,
    // En modo flat-playlist (búsqueda y Mix) yt-dlp deja `artist` vacío y el
    // nombre viene en el canal: sin este respaldo ninguna canción tenía artista.
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    uploader: Option<String>,
    duration: Option<f64>,
    #[serde(default)]
    ie_key: Option<String>,
}

/// Primer nombre no vacío entre artista, canal y uploader.
fn entry_artist(entry: &YtDlpEntry) -> Option<String> {
    [&entry.artist, &entry.channel, &entry.uploader]
        .into_iter()
        .flatten()
        .map(|name| name.trim())
        .find(|name| !name.is_empty())
        .map(str::to_owned)
}

impl From<YtDlpEntry> for SearchResult {
    fn from(entry: YtDlpEntry) -> Self {
        let thumbnail_url = format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", entry.id);
        let artist = entry_artist(&entry);
        SearchResult {
            id: entry.id,
            title: entry.title,
            artist,
            duration_seconds: entry.duration.unwrap_or(0.0) as u64,
            thumbnail_url,
        }
    }
}

/// Margen de seguridad: dejamos de usar una URL firmada un minuto antes de
/// que YouTube la considere expirada, para evitar 403 a mitad de canción.
const URL_EXPIRY_SAFETY_MARGIN: Duration = Duration::from_secs(60);

/// Calcula el TTL de una URL a partir de su parámetro `expire` (epoch secs).
///
/// Las URLs de googlevideo vienen firmadas y caducan (normalmente ~6h). Un TTL
/// fijo de 30 min puede devolver una URL ya muerta si la app queda abierta
/// mucho tiempo; y al revés, cachear más allá del `expire` garantiza un 403.
/// Si la URL no trae `expire`, caemos al TTL conservador de siempre.
fn ttl_from_url(url: &str, now_unix_secs: u64) -> Duration {
    let expire = url
        .split_once('?')
        .map(|(_, query)| query)
        .into_iter()
        .flat_map(|query| query.split('&'))
        .find_map(|pair| pair.strip_prefix("expire="))
        .and_then(|value| value.parse::<u64>().ok());

    match expire {
        Some(expire) => {
            let deadline = expire.saturating_sub(URL_EXPIRY_SAFETY_MARGIN.as_secs());
            if deadline <= now_unix_secs {
                Duration::ZERO
            } else {
                Duration::from_secs(deadline - now_unix_secs).min(CACHE_TTL)
            }
        }
        None => CACHE_TTL,
    }
}

fn now_unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

struct CacheEntry<T> {
    value: T,
    inserted_at: Instant,
    expires_at: Instant,
}

impl<T> CacheEntry<T> {
    fn is_valid(&self) -> bool {
        Instant::now() < self.expires_at
    }
}

// Callers serialize insertions through the circuit breaker lock.
fn cache_insert<T>(
    cache: &DashMap<String, CacheEntry<T>>,
    capacity: usize,
    key: String,
    value: T,
    ttl: Duration,
) {
    if ttl.is_zero() {
        return;
    }
    let inserted_at = Instant::now();
    cache.insert(
        key,
        CacheEntry {
            value,
            inserted_at,
            expires_at: inserted_at + ttl,
        },
    );
    if cache.len() > capacity {
        let oldest = cache
            .iter()
            .min_by_key(|entry| entry.inserted_at)
            .map(|entry| entry.key().clone());
        if let Some(oldest) = oldest {
            cache.remove(&oldest);
        }
    }
}

/// Circuit breaker simple para yt-dlp.
#[derive(Debug)]
struct CircuitBreaker {
    failures: u32,
    last_failure: Option<Instant>,
    state: CircuitState,
}

#[derive(Debug, PartialEq, Eq)]
enum CircuitState {
    Closed,
    Open,
    HalfOpen,
}

impl CircuitBreaker {
    fn new() -> Self {
        Self {
            failures: 0,
            last_failure: None,
            state: CircuitState::Closed,
        }
    }

    fn record_success(&mut self) {
        self.failures = 0;
        self.state = CircuitState::Closed;
    }

    fn record_failure(&mut self) {
        self.failures += 1;
        self.last_failure = Some(Instant::now());
        if self.failures >= CIRCUIT_BREAKER_THRESHOLD {
            self.state = CircuitState::Open;
        }
    }

    fn record_result<T>(&mut self, result: &Result<T, CadenceError>) {
        match result {
            Ok(_) => self.record_success(),
            Err(
                CadenceError::YtDlpSpawn(_) | CadenceError::YtDlpIo(_) | CadenceError::YtDlpTimeout,
            ) => {
                self.record_failure();
            }
            Err(_) => {}
        }
    }

    fn can_execute(&mut self) -> bool {
        match self.state {
            CircuitState::Closed => true,
            CircuitState::Open => {
                if let Some(last) = self.last_failure {
                    if last.elapsed() > CIRCUIT_BREAKER_RESET {
                        self.state = CircuitState::HalfOpen;
                        return true;
                    }
                }
                false
            }
            CircuitState::HalfOpen => true,
        }
    }
}

/// Servicio yt-dlp con cache, semáforo y circuit breaker.
pub struct YtDlpService {
    cache: Arc<DashMap<String, CacheEntry<String>>>,
    search_cache: Arc<DashMap<String, CacheEntry<Vec<SearchResult>>>>,
    innertube_bypass: Arc<DashMap<String, Instant>>,
    semaphore: Arc<Semaphore>,
    circuit_breaker: Arc<tokio::sync::Mutex<CircuitBreaker>>,
    innertube: Arc<InnerTubeClient>,
}

/// Extrae el ID de video de YouTube si el input es una URL o ID válido.
pub fn extract_youtube_video_id(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Caso 1: youtu.be/<id>
    if let Some(pos) = trimmed.find("youtu.be/") {
        let remainder = &trimmed[pos + "youtu.be/".len()..];
        let id: String = remainder
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if id.len() == 11 {
            return Some(id);
        }
    }

    // Caso 2: youtube.com/watch?v=<id>, music.youtube.com, etc.
    if trimmed.contains("youtube.com") || trimmed.contains("youtube-nocookie.com") {
        if let Some(pos) = trimmed.find("v=") {
            let remainder = &trimmed[pos + 2..];
            let id: String = remainder
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect();
            if id.len() == 11 {
                return Some(id);
            }
        }
        for prefix in &["/shorts/", "/embed/"] {
            if let Some(pos) = trimmed.find(prefix) {
                let remainder = &trimmed[pos + prefix.len()..];
                let id: String = remainder
                    .chars()
                    .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                    .collect();
                if id.len() == 11 {
                    return Some(id);
                }
            }
        }
    }

    // Caso 3: Es exactamente un ID de 11 caracteres típico de YouTube
    if is_youtube_video_id(trimmed)
        && (trimmed.contains('-')
            || trimmed.contains('_')
            || (trimmed.chars().any(|c| c.is_ascii_uppercase())
                && trimmed.chars().any(|c| c.is_ascii_digit())))
    {
        return Some(trimmed.to_string());
    }

    None
}

pub(crate) fn is_youtube_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn innertube_enabled() -> bool {
    !matches!(
        std::env::var("CADENCE_DISABLE_INNERTUBE").as_deref(),
        Ok("1" | "true" | "TRUE")
    )
}

fn parse_search_results(stdout: &str) -> Result<Vec<SearchResult>, CadenceError> {
    let entries = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| serde_json::from_str::<YtDlpEntry>(line).map_err(CadenceError::YtDlpParse))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(entries
        .into_iter()
        .filter(|entry| matches!(entry.ie_key.as_deref(), Some("Youtube") | None))
        .map(SearchResult::from)
        .collect())
}

fn radio_results(results: Vec<SearchResult>, seed_video_id: &str, limit: u32) -> Vec<SearchResult> {
    results
        .into_iter()
        .filter(|track| track.id != seed_video_id && is_youtube_video_id(&track.id))
        .take(limit as usize)
        .collect()
}

impl YtDlpService {
    pub fn new() -> Self {
        Self {
            cache: Arc::new(DashMap::new()),
            search_cache: Arc::new(DashMap::new()),
            innertube_bypass: Arc::new(DashMap::new()),
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_YT_DLP)),
            circuit_breaker: Arc::new(tokio::sync::Mutex::new(CircuitBreaker::new())),
            innertube: Arc::new(InnerTubeClient::new()),
        }
    }

    fn is_innertube_bypassed(&self, video_id: &str) -> bool {
        self.innertube_bypass
            .get(video_id)
            .is_some_and(|expires_at| Instant::now() < *expires_at)
    }

    async fn ensure_circuit_closed(&self) -> Result<(), CadenceError> {
        if !self.circuit_breaker.lock().await.can_execute() {
            return Err(CadenceError::YtDlpExecution {
                message: "Circuit breaker open - too many failures".to_string(),
            });
        }
        Ok(())
    }

    /// Busca en YouTube y retorna resultados (vía InnerTube HTTP rápido con respaldo yt-dlp).
    pub async fn search(&self, query: &str, limit: u32) -> Result<Vec<SearchResult>, CadenceError> {
        let cache_key = format!("search:{}:{}", query, limit);

        if let Some(cached) = self
            .search_cache
            .get(&cache_key)
            .filter(|entry| entry.is_valid())
        {
            tracing::debug!(query = %query, limit, "Search cache hit");
            return Ok(cached.value.clone());
        }

        self.ensure_circuit_closed().await?;

        let trimmed = query.trim();
        let direct_id = extract_youtube_video_id(trimmed);

        // Vía rápida HTTP nativa en Rust (sin levantar proceso Python ni usar semáforo yt-dlp).
        if innertube_enabled() {
            if let Some(ref id) = direct_id {
                if let Some(track) = self.innertube.video_metadata(id).await {
                    let results = vec![track];
                    self.cleanup_expired();
                    self.cache_search_results(cache_key, &results);
                    return Ok(results);
                }
            } else if let Some(results) = self.innertube.search(trimmed, limit).await {
                if !results.is_empty() {
                    self.cleanup_expired();
                    self.cache_search_results(cache_key, &results);
                    return Ok(results);
                }
            }
        }

        let search_spec = if let Some(ref id) = direct_id {
            format!("https://www.youtube.com/watch?v={id}")
        } else {
            format!("ytsearch{limit}:{trimmed}")
        };
        self.execute(
            self.run_yt_dlp_search(&[
                "--no-config",
                "--no-warnings",
                "--flat-playlist",
                "-j",
                &search_spec,
            ]),
            |results| {
                self.cache_search_results(cache_key, results);
            },
        )
        .await
    }

    pub async fn radio(
        &self,
        seed_video_id: &str,
        limit: u32,
    ) -> Result<Vec<SearchResult>, CadenceError> {
        if limit == 0 || !is_youtube_video_id(seed_video_id) {
            return Ok(Vec::new());
        }
        self.ensure_circuit_closed().await?;

        if innertube_enabled() {
            if let Some(results) = self.innertube.radio_mix(seed_video_id, limit).await {
                let filtered = radio_results(results, seed_video_id, limit);
                if !filtered.is_empty() {
                    return Ok(filtered);
                }
            }
        }

        let mix_url =
            format!("https://www.youtube.com/watch?v={seed_video_id}&list=RD{seed_video_id}");
        let playlist_end = limit.saturating_add(1).to_string();
        let results = self
            .execute(
                self.run_yt_dlp_search(&[
                    "--no-config",
                    "--no-warnings",
                    "--flat-playlist",
                    "--yes-playlist",
                    "--playlist-end",
                    &playlist_end,
                    "-j",
                    &mix_url,
                ]),
                |_| {},
            )
            .await?;
        Ok(radio_results(results, seed_video_id, limit))
    }

    /// Resuelve un video ID a URL de audio directa (~300 ms vía InnerTube, fallback yt-dlp).
    pub async fn resolve_audio(&self, video_id: &str) -> Result<String, CadenceError> {
        // Check cache first (liberar guard inmediatamente para evitar deadlock en el shard de DashMap)
        let cached_url = self
            .cache
            .get(video_id)
            .filter(|entry| entry.is_valid())
            .map(|entry| entry.value.clone());

        if let Some(url) = cached_url {
            tracing::debug!(video_id = %video_id, "Audio URL cache hit");
            return Ok(url);
        }

        self.ensure_circuit_closed().await?;

        if innertube_enabled()
            && is_youtube_video_id(video_id)
            && !self.is_innertube_bypassed(video_id)
        {
            if let Some(url) = self.innertube.resolve_audio_url(video_id).await {
                self.cleanup_expired();
                self.cache_audio_url(video_id, &url);
                return Ok(url);
            }
        }

        let watch_url = format!("https://www.youtube.com/watch?v={video_id}");
        self.execute(
            self.run_yt_dlp_resolve(&[
                "--no-config",
                "--no-playlist",
                "--no-warnings",
                "-f",
                "bestaudio",
                "-g",
                &watch_url,
            ]),
            |url| {
                self.cache_audio_url(video_id, url);
            },
        )
        .await
    }

    async fn execute<T>(
        &self,
        run: impl Future<Output = Result<T, CadenceError>>,
        cache_result: impl FnOnce(&T),
    ) -> Result<T, CadenceError> {
        let _permit = self
            .semaphore
            .acquire()
            .await
            .map_err(|_| CadenceError::YtDlpExecution {
                message: "Semaphore closed".to_string(),
            })?;

        if !self.circuit_breaker.lock().await.can_execute() {
            return Err(CadenceError::YtDlpExecution {
                message: "Circuit breaker open - too many failures".to_string(),
            });
        }

        let output = run.await;
        let mut cb = self.circuit_breaker.lock().await;
        cb.record_result(&output);
        if let Ok(value) = &output {
            self.cleanup_expired();
            cache_result(value);
        }
        output
    }

    fn cache_search_results(&self, key: String, results: &[SearchResult]) {
        if !results.is_empty() {
            cache_insert(
                &self.search_cache,
                SEARCH_CACHE_CAPACITY,
                key,
                results.to_vec(),
                CACHE_TTL,
            );
        }
    }

    fn cache_audio_url(&self, video_id: &str, url: &str) {
        let ttl = ttl_from_url(url, now_unix_secs());
        cache_insert(
            &self.cache,
            AUDIO_CACHE_CAPACITY,
            video_id.to_string(),
            url.to_string(),
            ttl,
        );
    }

    /// Invalida cache para un video específico y fuerza fallback temporal a yt-dlp.
    pub fn invalidate(&self, video_id: &str) {
        self.cache.remove(video_id);
        self.innertube_bypass
            .insert(video_id.to_string(), Instant::now() + INNERTUBE_BYPASS_TTL);
    }

    /// Limpia cache expirado.
    pub fn cleanup_expired(&self) {
        self.cache.retain(|_, v| v.is_valid());
        self.search_cache.retain(|_, v| v.is_valid());
        let now = Instant::now();
        self.innertube_bypass.retain(|_, exp| now < *exp);
    }

    /// Ejecuta yt-dlp para búsqueda y parsea resultados.
    async fn run_yt_dlp_search(&self, args: &[&str]) -> Result<Vec<SearchResult>, CadenceError> {
        let start = Instant::now();
        tracing::debug!(args = ?args, "[yt-dlp] launching search");

        let mut cmd = Command::new(crate::services::binaries::yt_dlp());
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);

        let output = crate::services::binaries::launch_yt_dlp(&mut cmd)
            .await
            .map_err(CadenceError::YtDlpSpawn)?;
        let output = timeout(YT_DLP_TIMEOUT, output)
            .await
            .map_err(|_| {
                tracing::warn!(elapsed = ?start.elapsed(), "[yt-dlp] TIMED OUT");
                CadenceError::YtDlpTimeout
            })?
            .map_err(CadenceError::YtDlpIo)?;

        tracing::debug!(elapsed = ?start.elapsed(), status = %output.status, "[yt-dlp] finished");

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            tracing::warn!(stderr = %stderr, "[yt-dlp] execution failed");
            return Err(self.annotate_execution_failure(stderr, args));
        }

        parse_search_results(&String::from_utf8_lossy(&output.stdout))
    }

    /// Ejecuta yt-dlp para resolver audio URL.
    async fn run_yt_dlp_resolve(&self, args: &[&str]) -> Result<String, CadenceError> {
        let start = Instant::now();
        tracing::debug!(args = ?args, "[yt-dlp] launching resolve");

        let mut cmd = Command::new(crate::services::binaries::yt_dlp());
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);

        let output = crate::services::binaries::launch_yt_dlp(&mut cmd)
            .await
            .map_err(CadenceError::YtDlpSpawn)?;
        let output = timeout(YT_DLP_TIMEOUT, output)
            .await
            .map_err(|_| {
                tracing::warn!(elapsed = ?start.elapsed(), "[yt-dlp] TIMED OUT");
                CadenceError::YtDlpTimeout
            })?
            .map_err(CadenceError::YtDlpIo)?;

        tracing::debug!(elapsed = ?start.elapsed(), status = %output.status, "[yt-dlp] finished");

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            tracing::warn!(stderr = %stderr, "[yt-dlp] execution failed");
            return Err(self.annotate_execution_failure(stderr, args));
        }

        let url = String::from_utf8_lossy(&output.stdout)
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string();

        if url.is_empty() {
            return Err(CadenceError::YtDlpNoAudioStream {
                video_id: args
                    .iter()
                    .find(|a| a.starts_with("https://www.youtube.com/watch?v="))
                    .and_then(|a| a.split("v=").nth(1))
                    .and_then(|a| a.split('&').next())
                    .unwrap_or("unknown")
                    .to_string(),
            });
        }

        Ok(url)
    }

    fn annotate_execution_failure(&self, stderr: String, args: &[&str]) -> CadenceError {
        if stderr.to_lowercase().contains("sign in") {
            let video_id = args
                .iter()
                .find(|a| a.starts_with("https://www.youtube.com/watch?v="))
                .and_then(|a| a.split("v=").nth(1))
                .and_then(|a| a.split('&').next())
                .unwrap_or("unknown")
                .to_string();
            CadenceError::YtDlpAuthRequired { video_id }
        } else if stderr.to_lowercase().contains("no audio")
            || stderr.to_lowercase().contains("no formats")
        {
            let video_id = args
                .iter()
                .find(|a| a.starts_with("https://www.youtube.com/watch?v="))
                .and_then(|a| a.split("v=").nth(1))
                .and_then(|a| a.split('&').next())
                .unwrap_or("unknown")
                .to_string();
            CadenceError::YtDlpNoAudioStream { video_id }
        } else {
            CadenceError::YtDlpExecution { message: stderr }
        }
    }
}

impl Default for YtDlpService {
    fn default() -> Self {
        Self::new()
    }
}

/// Instancia global singleton para el servicio yt-dlp.
static YT_DLP_SERVICE: Lazy<YtDlpService> = Lazy::new(YtDlpService::new);

/// Busca en YouTube (API pública compatible con código existente).
pub async fn search(query: &str, limit: u32) -> Result<Vec<SearchResult>, CadenceError> {
    YT_DLP_SERVICE.search(query, limit).await
}

/// Resuelve audio URL (API pública compatible con código existente).
pub async fn resolve_audio(video_id: &str) -> Result<String, CadenceError> {
    YT_DLP_SERVICE.resolve_audio(video_id).await
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    #[test]
    fn flat_playlist_artist_falls_back_to_channel_then_uploader() {
        let parse = |json: &str| {
            super::SearchResult::from(serde_json::from_str::<super::YtDlpEntry>(json).unwrap())
                .artist
        };
        // Salida real de `yt-dlp --flat-playlist -j "ytsearch1:..."`.
        assert_eq!(
            parse(
                r#"{"id":"FGBhQbmPwH8","title":"One More Time","artist":null,"channel":"Daft Punk","uploader":"Daft Punk"}"#
            ),
            Some("Daft Punk".into())
        );
        assert_eq!(
            parse(r#"{"id":"a","title":"t","artist":"Real Artist","channel":"Channel"}"#),
            Some("Real Artist".into())
        );
        assert_eq!(
            parse(r#"{"id":"a","title":"t","artist":"  ","uploader":"Uploader"}"#),
            Some("Uploader".into())
        );
        assert_eq!(parse(r#"{"id":"a","title":"t"}"#), None);
    }

    use super::*;
    use std::future::ready;

    #[test]
    fn mix_fixture_excludes_seed_and_non_videos_and_respects_limit() {
        let stdout = r#"
{"id":"dQw4w9WgXcQ","title":"Seed","ie_key":"Youtube"}
{"id":"channel1234","title":"Channel","ie_key":"YoutubeTab"}
{"id":"nextTrack01","title":"Next","duration":125,"ie_key":"Youtube"}
{"id":"nextTrack02","title":"Later","ie_key":null}
"#;
        let results = radio_results(parse_search_results(stdout).unwrap(), "dQw4w9WgXcQ", 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "nextTrack01");
        assert_eq!(results[0].duration_seconds, 125);
    }

    #[tokio::test]
    #[ignore = "requires live YouTube network access and yt-dlp"]
    async fn search_returns_results_shaped_as_search_result() {
        let results = search("Imagine Dragons Believer", 1)
            .await
            .expect("search should succeed");
        assert_eq!(results.len(), 1);
        let first = &results[0];
        assert!(!first.id.is_empty());
        assert!(!first.title.is_empty());
        assert!(first.duration_seconds > 0);
        assert!(first.thumbnail_url.contains(&first.id));
    }

    #[test]
    fn thumbnail_url_is_built_from_the_video_id() {
        let entry = YtDlpEntry {
            id: "abc123".to_string(),
            title: "Some Track".to_string(),
            artist: None,
            channel: None,
            uploader: None,
            duration: Some(120.0),
            ie_key: Some("Youtube".to_string()),
        };
        let result = SearchResult::from(entry);
        assert_eq!(
            result.thumbnail_url,
            "https://i.ytimg.com/vi/abc123/hqdefault.jpg"
        );
    }

    #[test]
    fn filter_playable_drops_non_video_entries() {
        let entries = vec![
            YtDlpEntry {
                id: "abc123".to_string(),
                title: "A Real Song".to_string(),
                artist: None,
                channel: None,
                uploader: None,
                duration: Some(200.0),
                ie_key: Some("Youtube".to_string()),
            },
            YtDlpEntry {
                id: "UCRRmSKkhOKEO6vIBaxG-ejA".to_string(),
                title: "Some Artist".to_string(),
                artist: None,
                channel: None,
                uploader: None,
                duration: None,
                ie_key: Some("YoutubeTab".to_string()),
            },
        ];
        let results: Vec<SearchResult> = entries
            .into_iter()
            .filter(|e| matches!(e.ie_key.as_deref(), Some("Youtube") | None))
            .map(SearchResult::from)
            .collect();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "abc123");
    }

    #[tokio::test]
    #[ignore = "requires live YouTube network access and yt-dlp"]
    async fn search_respects_the_requested_limit() {
        let results = search("Linkin Park Numb", 3)
            .await
            .expect("search should succeed");
        assert_eq!(results.len(), 3);
    }

    #[tokio::test]
    #[ignore = "requires live YouTube network access and yt-dlp"]
    async fn resolve_audio_returns_a_direct_stream_url() {
        let results = search("Imagine Dragons Believer", 1)
            .await
            .expect("search should succeed");
        let video_id = &results[0].id;
        let url = resolve_audio(video_id)
            .await
            .expect("resolve_audio should succeed");
        assert!(url.starts_with("https://"));
    }

    #[tokio::test]
    #[ignore = "requires live YouTube network access and yt-dlp"]
    async fn resolve_audio_fails_for_a_nonexistent_video_id() {
        let result = resolve_audio("this-id-does-not-exist-000").await;
        assert!(result.is_err());
    }

    #[test]
    fn recognizes_sign_in_required_as_a_distinct_error() {
        let service = YtDlpService::new();
        let raw = "ERROR: [youtube] abc123: Sign in to confirm your age.";
        let classified = service.annotate_execution_failure(
            raw.to_string(),
            &["https://www.youtube.com/watch?v=abc123"],
        );
        assert!(
            matches!(classified, CadenceError::YtDlpAuthRequired { video_id } if video_id == "abc123")
        );
    }

    #[test]
    fn leaves_other_execution_failures_unclassified() {
        let service = YtDlpService::new();
        let raw = "ERROR: [youtube] abc123: Video unavailable.";
        let classified = service.annotate_execution_failure(
            raw.to_string(),
            &["https://www.youtube.com/watch?v=abc123"],
        );
        assert!(matches!(classified, CadenceError::YtDlpExecution { .. }));
    }

    #[tokio::test]
    #[ignore = "requires live YouTube network access and yt-dlp"]
    async fn cache_works_for_resolve_audio() {
        let service = YtDlpService::new();
        let results = search("Imagine Dragons Believer", 1).await.expect("search");
        let video_id = &results[0].id;

        // Primera llamada - cache miss
        let url1 = service.resolve_audio(video_id).await.expect("resolve 1");
        // Segunda llamada - cache hit
        let url2 = service.resolve_audio(video_id).await.expect("resolve 2");
        assert_eq!(url1, url2);
    }

    #[tokio::test]
    async fn semaphore_limits_concurrency() {
        let service = YtDlpService::new();
        let permits = service.semaphore.available_permits();
        assert_eq!(permits, MAX_CONCURRENT_YT_DLP);
    }

    #[tokio::test]
    async fn restricted_videos_leave_the_shared_breaker_available_for_search() {
        let service = YtDlpService::new();
        for stderr in [
            "Sign in to confirm your age",
            "No formats",
            "Video unavailable",
        ] {
            for _ in 0..CIRCUIT_BREAKER_THRESHOLD {
                let error = service.annotate_execution_failure(stderr.into(), &[]);
                let expected = error.to_string();
                let result = service
                    .execute(ready(Err::<String, _>(error)), |_| {})
                    .await;
                assert_eq!(result.unwrap_err().to_string(), expected);
            }
        }

        let search = service.execute(ready(Ok(Vec::<SearchResult>::new())), |_| {});
        assert!(search.await.is_ok());
    }

    #[tokio::test]
    async fn spawn_io_and_timeout_errors_open_the_shared_breaker() {
        let service = YtDlpService::new();
        let failures = [
            CadenceError::YtDlpSpawn(std::io::Error::other("spawn failed")),
            CadenceError::YtDlpIo(std::io::Error::other("read failed")),
            CadenceError::YtDlpTimeout,
            CadenceError::YtDlpTimeout,
            CadenceError::YtDlpTimeout,
        ];
        for failure in failures {
            let expected = failure.to_string();
            let result = service
                .execute(ready(Err::<String, _>(failure)), |_| {})
                .await;
            assert_eq!(result.unwrap_err().to_string(), expected);
        }
        let result = service.execute(ready(Ok(())), |_| {}).await;
        assert!(
            matches!(result, Err(CadenceError::YtDlpExecution { message })
            if message == "Circuit breaker open - too many failures")
        );
    }

    async fn open_breaker(service: &YtDlpService) {
        let mut breaker = service.circuit_breaker.lock().await;
        for _ in 0..CIRCUIT_BREAKER_THRESHOLD {
            breaker.record_failure();
        }
    }

    #[tokio::test]
    async fn search_cache_uses_ttl_and_evicts_oldest_at_capacity() {
        let service = YtDlpService::new();
        let results = vec![SearchResult::from(YtDlpEntry {
            id: "abc123".into(),
            title: "Some Track".into(),
            artist: None,
            channel: None,
            uploader: None,
            duration: Some(120.0),
            ie_key: None,
        })];
        for i in 0..=SEARCH_CACHE_CAPACITY {
            service
                .execute(ready(Ok(results.clone())), |results| {
                    service.cache_search_results(format!("search:query{i}:1"), results);
                })
                .await
                .unwrap();
            if i == 0 {
                service
                    .search_cache
                    .get_mut("search:query0:1")
                    .unwrap()
                    .inserted_at -= Duration::from_secs(1);
            }
        }
        assert_eq!(service.search_cache.len(), SEARCH_CACHE_CAPACITY);
        assert!(!service.search_cache.contains_key("search:query0:1"));
        open_breaker(&service).await;
        assert_eq!(service.search("query1", 1).await.unwrap(), results);

        {
            let mut entry = service.search_cache.get_mut("search:query1:1").unwrap();
            assert_eq!(entry.expires_at - entry.inserted_at, CACHE_TTL);
            entry.expires_at = Instant::now();
        }
        assert!(service.search("query1", 1).await.is_err());
        service.circuit_breaker.lock().await.record_success();

        service
            .execute(ready(Ok(results)), |results| {
                service.cache_search_results("search:fresh:1".into(), results);
            })
            .await
            .unwrap();
        assert_eq!(service.search_cache.len(), SEARCH_CACHE_CAPACITY);
        assert!(!service.search_cache.contains_key("search:query1:1"));
        assert!(service.search_cache.contains_key("search:query2:1"));
    }

    #[tokio::test]
    async fn audio_cache_evicts_expired_entries_then_oldest_at_capacity() {
        let service = YtDlpService::new();
        let url = "https://x.test/audio";
        let short_lived_url = format!("{url}?expire={}", now_unix_secs() + 120);
        for i in 0..=AUDIO_CACHE_CAPACITY {
            let url = if i == 1 { &short_lived_url } else { url };
            service
                .execute(ready(Ok(url.to_string())), |url| {
                    service.cache_audio_url(&format!("video{i}"), url);
                })
                .await
                .unwrap();
            if i == 0 {
                service.cache.get_mut("video0").unwrap().inserted_at -= Duration::from_secs(1);
            }
        }
        assert_eq!(service.cache.len(), AUDIO_CACHE_CAPACITY);
        assert!(!service.cache.contains_key("video0"));
        open_breaker(&service).await;
        assert_eq!(
            service.resolve_audio("video1").await.unwrap(),
            short_lived_url
        );

        service.cache.get_mut("video1").unwrap().expires_at = Instant::now();
        assert!(service.resolve_audio("video1").await.is_err());
        service.circuit_breaker.lock().await.record_success();
        service
            .execute(ready(Ok(url.to_string())), |url| {
                service.cache_audio_url("fresh", url);
            })
            .await
            .unwrap();
        assert_eq!(service.cache.len(), AUDIO_CACHE_CAPACITY);
        assert!(!service.cache.contains_key("video1"));
        assert!(service.cache.contains_key("video2"));
        assert!(service.cache.contains_key("fresh"));
    }

    #[test]
    fn ttl_uses_signed_expiry_minus_safety_margin() {
        let now = 1_000_000;
        let url = format!(
            "https://rr1.googlevideo.com/videoplayback?expire={}&mime=audio",
            now + 3600
        );
        // La firma dura 1h, pero el TTL se capa a 30 min: re-resolvemos antes
        // de acercarnos al borde.
        assert_eq!(ttl_from_url(&url, now), CACHE_TTL);

        // Si la firma caduca antes que el TTL por defecto, manda la firma
        // (menos el margen de seguridad de 60s).
        let short = format!("https://x.test/a?expire={}", now + 600);
        assert_eq!(ttl_from_url(&short, now), Duration::from_secs(540));
    }

    #[test]
    fn ttl_is_zero_for_already_expired_urls() {
        let now = 1_000_000;
        let url = format!(
            "https://rr1.googlevideo.com/videoplayback?expire={}",
            now - 10
        );
        assert_eq!(ttl_from_url(&url, now), Duration::ZERO);
        // También si está dentro del margen de seguridad.
        let almost = format!("https://x.test/a?expire={}", now + 30);
        assert_eq!(ttl_from_url(&almost, now), Duration::ZERO);
    }

    #[test]
    fn ttl_falls_back_to_default_without_expire_param() {
        let url = "https://rr1.googlevideo.com/videoplayback?mime=audio";
        assert_eq!(ttl_from_url(url, 1_000_000), CACHE_TTL);
    }

    #[test]
    fn ttl_is_capped_at_default_ttl() {
        let now = 1_000_000;
        let url = format!("https://x.test/a?expire={}", now + 24 * 3600);
        assert_eq!(ttl_from_url(&url, now), CACHE_TTL);
    }

    #[test]
    fn expired_url_is_not_cached() {
        let service = YtDlpService::new();
        let url = format!(
            "https://x.test/a?expire={}",
            now_unix_secs().saturating_sub(5)
        );
        service.cache_audio_url("expired", &url);
        assert!(service.cache.is_empty());
    }

    #[test]
    fn extracts_youtube_video_ids_correctly() {
        assert_eq!(
            extract_youtube_video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://youtu.be/dQw4w9WgXcQ?t=42"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVM"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://m.youtube.com/watch?v=dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://www.youtube.com/shorts/dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("https://www.youtube.com/embed/dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
        assert_eq!(
            extract_youtube_video_id("dQw4w9WgXcQ"),
            Some("dQw4w9WgXcQ".to_string())
        );
        // Búsquedas normales de texto deben retornar None
        assert_eq!(
            extract_youtube_video_id("rick astley never gonna give you up"),
            None
        );
        assert_eq!(extract_youtube_video_id("daft punk"), None);
        assert_eq!(extract_youtube_video_id(""), None);
    }

    #[test]
    fn invalidate_marks_video_for_innertube_bypass() {
        let service = YtDlpService::new();
        assert!(!service.is_innertube_bypassed("dQw4w9WgXcQ"));
        service.invalidate("dQw4w9WgXcQ");
        assert!(service.is_innertube_bypassed("dQw4w9WgXcQ"));
    }
}
