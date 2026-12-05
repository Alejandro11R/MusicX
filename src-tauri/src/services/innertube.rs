use std::collections::HashSet;
use std::time::Duration;

use serde_json::{json, Value};

use crate::models::search_result::SearchResult;
use crate::services::yt_dlp::is_youtube_video_id;

const INNERTUBE_SEARCH_URL: &str = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false";
const INNERTUBE_PLAYER_URL: &str = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
const INNERTUBE_NEXT_URL: &str = "https://www.youtube.com/youtubei/v1/next?prettyPrint=false";

const WEB_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const VISIONOS_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

/// Cliente HTTP nativo para YouTube InnerTube con pool keep-alive persistente.
/// Permite búsquedas, metadatos, Mix/Radio y resolución directa de audio sin
/// levantar subprocesos Python, dejando `yt-dlp` únicamente como respaldo.
pub struct InnerTubeClient {
    http: reqwest::Client,
    visitor_data: tokio::sync::RwLock<Option<String>>,
}

impl InnerTubeClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(90))
            .user_agent(WEB_USER_AGENT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            http,
            visitor_data: tokio::sync::RwLock::new(None),
        }
    }

    /// Búsqueda de videos musicales vía InnerTube `WEB` (`params: "EgIQAQ=="`).
    pub async fn search(&self, query: &str, limit: u32) -> Option<Vec<SearchResult>> {
        if limit == 0 || query.trim().is_empty() {
            return Some(Vec::new());
        }

        let payload = json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20250301.00.00",
                    "hl": "es",
                    "gl": "US"
                }
            },
            "query": query.trim(),
            "params": "EgIQAQ=="
        });

        let resp = self
            .http
            .post(INNERTUBE_SEARCH_URL)
            .json(&payload)
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            return None;
        }

        let data: Value = resp.json().await.ok()?;
        self.cache_visitor_data_from_response(&data).await;
        let tracks = parse_search_response(&data, limit as usize);
        (!tracks.is_empty()).then_some(tracks)
    }

    /// Metadatos rápidos para un video ID pegado por enlace directo.
    pub async fn video_metadata(&self, video_id: &str) -> Option<SearchResult> {
        let data = self.fetch_visionos_player(video_id).await?;
        parse_player_metadata(&data, video_id)
    }

    /// Resuelve la URL directa de mayor bitrate de audio usando `VISIONOS 1.02` + `visitorData`.
    pub async fn resolve_audio_url(&self, video_id: &str) -> Option<String> {
        let data = self.fetch_visionos_player(video_id).await?;
        extract_best_audio_url(&data)
    }

    /// Obtiene canciones relacionadas del Mix `RD<video_id>` para Radio Infinita.
    pub async fn radio_mix(&self, seed_video_id: &str, limit: u32) -> Option<Vec<SearchResult>> {
        if limit == 0 || !is_youtube_video_id(seed_video_id) {
            return Some(Vec::new());
        }

        let payload = json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20250301.00.00",
                    "hl": "es",
                    "gl": "US"
                }
            },
            "videoId": seed_video_id,
            "playlistId": format!("RD{seed_video_id}")
        });

        let resp = self
            .http
            .post(INNERTUBE_NEXT_URL)
            .json(&payload)
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            return None;
        }

        let data: Value = resp.json().await.ok()?;
        self.cache_visitor_data_from_response(&data).await;
        let tracks = parse_next_mix_response(&data, seed_video_id, limit as usize);
        (!tracks.is_empty()).then_some(tracks)
    }

    async fn cache_visitor_data_from_response(&self, data: &Value) {
        if let Some(vd) = data
            .pointer("/responseContext/visitorData")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            *self.visitor_data.write().await = Some(vd.to_string());
        }
    }

    async fn ensure_visitor_data(&self, video_id: &str) -> String {
        if let Some(existing) = self.visitor_data.read().await.clone() {
            if !existing.is_empty() {
                return existing;
            }
        }

        let payload = json!({
            "videoId": video_id,
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20260101.00.00"
                }
            }
        });

        if let Ok(resp) = self
            .http
            .post(INNERTUBE_PLAYER_URL)
            .json(&payload)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(data) = resp.json::<Value>().await {
                    self.cache_visitor_data_from_response(&data).await;
                }
            }
        }

        self.visitor_data.read().await.clone().unwrap_or_default()
    }

    async fn fetch_visionos_player(&self, video_id: &str) -> Option<Value> {
        let visitor_data = self.ensure_visitor_data(video_id).await;

        let mut client = serde_json::Map::from_iter([
            ("clientName".to_string(), json!("VISIONOS")),
            ("clientVersion".to_string(), json!("1.02")),
            ("deviceMake".to_string(), json!("Apple")),
            ("deviceModel".to_string(), json!("RealityDevice17,1")),
            ("osName".to_string(), json!("visionOS")),
            ("osVersion".to_string(), json!("26.5.23O471")),
            ("userAgent".to_string(), json!(VISIONOS_USER_AGENT)),
            ("hl".to_string(), json!("en")),
            ("timeZone".to_string(), json!("UTC")),
            ("gl".to_string(), json!("US")),
            ("utcOffsetMinutes".to_string(), json!(0)),
        ]);
        if !visitor_data.is_empty() {
            client.insert("visitorData".to_string(), json!(visitor_data));
        }

        let payload = json!({
            "context": {
                "client": Value::Object(client)
            },
            "videoId": video_id,
            "contentCheckOk": true,
            "racyCheckOk": true
        });

        let mut req = self
            .http
            .post(INNERTUBE_PLAYER_URL)
            .header("User-Agent", VISIONOS_USER_AGENT)
            .header("X-YouTube-Client-Name", "101")
            .header("X-YouTube-Client-Version", "1.02");

        if !visitor_data.is_empty() {
            req = req.header("X-Goog-Visitor-Id", &visitor_data);
        }

        let resp = req.json(&payload).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }

        let data: Value = resp.json().await.ok()?;
        self.cache_visitor_data_from_response(&data).await;
        Some(data)
    }
}

impl Default for InnerTubeClient {
    fn default() -> Self {
        Self::new()
    }
}

pub(crate) fn parse_duration_str(raw: &str) -> u64 {
    let mut total: u64 = 0;
    let mut parts_seen = 0;
    for part in raw.trim().split(':') {
        let Ok(num) = part.trim().parse::<u64>() else {
            return 0;
        };
        total = total.saturating_mul(60).saturating_add(num);
        parts_seen += 1;
    }
    if parts_seen >= 2 {
        total
    } else {
        0
    }
}

fn read_text(node: &Value) -> Option<String> {
    if let Some(simple) = node.get("simpleText").and_then(Value::as_str) {
        let trimmed = simple.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    let runs = node.get("runs")?.as_array()?;
    let joined: String = runs
        .iter()
        .filter_map(|run| run.get("text").and_then(Value::as_str))
        .collect();
    let trimmed = joined.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

fn is_live_badge(renderer: &Value) -> bool {
    renderer
        .get("badges")
        .and_then(Value::as_array)
        .is_some_and(|badges| {
            badges.iter().any(|badge| {
                badge
                    .get("metadataBadgeRenderer")
                    .and_then(|meta| meta.get("style"))
                    .and_then(Value::as_str)
                    .is_some_and(|style| style.contains("LIVE"))
            })
        })
}

pub(crate) fn parse_search_response(data: &Value, limit: usize) -> Vec<SearchResult> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    collect_video_renderers(data, limit, &mut seen, &mut out);
    out
}

fn collect_video_renderers(
    node: &Value,
    limit: usize,
    seen: &mut HashSet<String>,
    out: &mut Vec<SearchResult>,
) {
    if out.len() >= limit {
        return;
    }
    match node {
        Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                if let Some(track) = search_result_from_video_renderer(vr) {
                    if seen.insert(track.id.clone()) {
                        out.push(track);
                        if out.len() >= limit {
                            return;
                        }
                    }
                }
            }
            for value in map.values() {
                collect_video_renderers(value, limit, seen, out);
                if out.len() >= limit {
                    return;
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_video_renderers(item, limit, seen, out);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}

fn search_result_from_video_renderer(vr: &Value) -> Option<SearchResult> {
    let id = vr.get("videoId").and_then(Value::as_str)?.trim();
    if !is_youtube_video_id(id) {
        return None;
    }
    let title = read_text(vr.get("title")?)?;
    let duration_seconds = vr
        .get("lengthText")
        .and_then(read_text)
        .map(|s| parse_duration_str(&s))
        .unwrap_or(0);
    if duration_seconds == 0 && is_live_badge(vr) {
        return None;
    }
    let artist = vr
        .get("ownerText")
        .and_then(read_text)
        .or_else(|| vr.get("longBylineText").and_then(read_text));

    Some(SearchResult {
        id: id.to_string(),
        title,
        artist,
        duration_seconds,
        thumbnail_url: format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
    })
}

fn parse_player_metadata(data: &Value, video_id: &str) -> Option<SearchResult> {
    if data
        .pointer("/playabilityStatus/status")
        .and_then(Value::as_str)
        != Some("OK")
    {
        return None;
    }
    let details = data.get("videoDetails")?;
    let title = details.get("title").and_then(Value::as_str)?.trim();
    if title.is_empty() {
        return None;
    }
    let artist = details
        .get("author")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let duration_seconds = details
        .get("lengthSeconds")
        .and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
        })
        .unwrap_or(0);
    let id = details
        .get("videoId")
        .and_then(Value::as_str)
        .filter(|id| is_youtube_video_id(id))
        .unwrap_or(video_id);

    Some(SearchResult {
        id: id.to_string(),
        title: title.to_string(),
        artist,
        duration_seconds,
        thumbnail_url: format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
    })
}

pub(crate) fn extract_best_audio_url(data: &Value) -> Option<String> {
    if data
        .pointer("/playabilityStatus/status")
        .and_then(Value::as_str)
        != Some("OK")
    {
        return None;
    }

    let formats = data
        .pointer("/streamingData/adaptiveFormats")
        .and_then(Value::as_array)?;

    formats
        .iter()
        .filter_map(|fmt| {
            let mime = fmt.get("mimeType").and_then(Value::as_str)?;
            if !mime.starts_with("audio/") {
                return None;
            }
            let url = fmt.get("url").and_then(Value::as_str)?.trim();
            if !url.starts_with("https://") {
                return None;
            }
            let bitrate = fmt.get("bitrate").and_then(Value::as_u64).unwrap_or(0);
            let opus_bonus = u64::from(mime.contains("opus"));
            Some(((bitrate, opus_bonus), url.to_string()))
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, url)| url)
}

pub(crate) fn parse_next_mix_response(
    data: &Value,
    seed_video_id: &str,
    limit: usize,
) -> Vec<SearchResult> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    seen.insert(seed_video_id.to_string());
    collect_mix_renderers(data, limit, &mut seen, &mut out);
    out
}

fn collect_mix_renderers(
    node: &Value,
    limit: usize,
    seen: &mut HashSet<String>,
    out: &mut Vec<SearchResult>,
) {
    if out.len() >= limit {
        return;
    }
    match node {
        Value::Object(map) => {
            if let Some(renderer) = map.get("playlistPanelVideoRenderer") {
                if let Some(track) = mix_result_from_renderer(renderer) {
                    if seen.insert(track.id.clone()) {
                        out.push(track);
                        if out.len() >= limit {
                            return;
                        }
                    }
                }
            }
            for value in map.values() {
                collect_mix_renderers(value, limit, seen, out);
                if out.len() >= limit {
                    return;
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_mix_renderers(item, limit, seen, out);
                if out.len() >= limit {
                    return;
                }
            }
        }
        _ => {}
    }
}

fn mix_result_from_renderer(renderer: &Value) -> Option<SearchResult> {
    let id = renderer.get("videoId").and_then(Value::as_str)?.trim();
    if !is_youtube_video_id(id) {
        return None;
    }
    let title = read_text(renderer.get("title")?)?;
    let artist = renderer
        .get("shortBylineText")
        .and_then(read_text)
        .or_else(|| renderer.get("longBylineText").and_then(read_text));
    let duration_seconds = renderer
        .get("lengthText")
        .and_then(read_text)
        .map(|s| parse_duration_str(&s))
        .unwrap_or(0);

    Some(SearchResult {
        id: id.to_string(),
        title,
        artist,
        duration_seconds,
        thumbnail_url: format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"),
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parse_duration_str_handles_mm_ss_and_hh_mm_ss() {
        assert_eq!(parse_duration_str("3:34"), 214);
        assert_eq!(parse_duration_str("1:02:03"), 3723);
        assert_eq!(parse_duration_str(""), 0);
        assert_eq!(parse_duration_str("42"), 0);
    }

    #[test]
    fn parse_search_response_extracts_tracks_and_deduplicates() {
        let fixture = json!({
            "contents": {
                "twoColumnSearchResultsRenderer": {
                    "primaryContents": {
                        "sectionListRenderer": {
                            "contents": [{
                                "itemSectionRenderer": {
                                    "contents": [
                                        {
                                            "videoRenderer": {
                                                "videoId": "dQw4w9WgXcQ",
                                                "title": { "runs": [{ "text": "Rick Astley" }, { "text": " - Never Gonna" }] },
                                                "ownerText": { "runs": [{ "text": "Rick Astley" }] },
                                                "lengthText": { "simpleText": "3:34" }
                                            }
                                        },
                                        {
                                            "videoRenderer": {
                                                "videoId": "dQw4w9WgXcQ",
                                                "title": { "simpleText": "Duplicate" },
                                                "lengthText": { "simpleText": "3:34" }
                                            }
                                        },
                                        {
                                            "videoRenderer": {
                                                "videoId": "liveStream1",
                                                "title": { "simpleText": "24/7 Live" },
                                                "badges": [{ "metadataBadgeRenderer": { "style": "BADGE_STYLE_TYPE_LIVE_NOW" } }]
                                            }
                                        },
                                        {
                                            "videoRenderer": {
                                                "videoId": "yPYZpwSpKmA",
                                                "title": { "simpleText": "Together Forever" },
                                                "longBylineText": { "runs": [{ "text": "Rick Astley Vevo" }] },
                                                "lengthText": { "simpleText": "3:24" }
                                            }
                                        }
                                    ]
                                }
                            }]
                        }
                    }
                }
            }
        });

        let results = parse_search_response(&fixture, 10);
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].id, "dQw4w9WgXcQ");
        assert_eq!(results[0].title, "Rick Astley - Never Gonna");
        assert_eq!(results[0].artist.as_deref(), Some("Rick Astley"));
        assert_eq!(results[0].duration_seconds, 214);
        assert_eq!(
            results[0].thumbnail_url,
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
        );
        assert_eq!(results[1].id, "yPYZpwSpKmA");
        assert_eq!(results[1].artist.as_deref(), Some("Rick Astley Vevo"));
    }

    #[test]
    fn extract_best_audio_url_picks_highest_bitrate_audio_and_rejects_unplayable() {
        let blocked = json!({
            "playabilityStatus": { "status": "LOGIN_REQUIRED" },
            "streamingData": {
                "adaptiveFormats": [
                    { "mimeType": "audio/webm", "bitrate": 128000, "url": "https://a.test/1" }
                ]
            }
        });
        assert_eq!(extract_best_audio_url(&blocked), None);

        let ok = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": {
                "adaptiveFormats": [
                    { "mimeType": "video/mp4", "bitrate": 999999, "url": "https://v.test/vid" },
                    { "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 128000, "url": "https://a.test/m4a" },
                    { "mimeType": "audio/webm; codecs=\"opus\"", "bitrate": 160000, "url": "https://a.test/opus" }
                ]
            }
        });
        assert_eq!(
            extract_best_audio_url(&ok).as_deref(),
            Some("https://a.test/opus")
        );
    }

    #[test]
    fn parse_next_mix_response_excludes_seed_and_respects_limit() {
        let mix = json!({
            "contents": {
                "twoColumnWatchNextResults": {
                    "playlist": {
                        "playlist": {
                            "contents": [
                                {
                                    "playlistPanelVideoRenderer": {
                                        "videoId": "dQw4w9WgXcQ",
                                        "title": { "simpleText": "Seed Track" },
                                        "lengthText": { "simpleText": "3:34" }
                                    }
                                },
                                {
                                    "playlistPanelVideoRenderer": {
                                        "videoId": "yPYZpwSpKmA",
                                        "title": { "simpleText": "Next Track 1" },
                                        "shortBylineText": { "runs": [{ "text": "Artist 1" }] },
                                        "lengthText": { "simpleText": "3:24" }
                                    }
                                },
                                {
                                    "playlistPanelVideoRenderer": {
                                        "videoId": "djV11Xbc914",
                                        "title": { "simpleText": "Next Track 2" },
                                        "lengthText": { "simpleText": "4:04" }
                                    }
                                }
                            ]
                        }
                    }
                }
            }
        });

        let results = parse_next_mix_response(&mix, "dQw4w9WgXcQ", 1);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "yPYZpwSpKmA");
        assert_eq!(results[0].artist.as_deref(), Some("Artist 1"));
    }
}
