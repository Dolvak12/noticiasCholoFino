// js/core/media.js
// ✅ YouTube ID robusto (Soporta Shorts)
function extractYouTubeId(url) {
  const s = String(url).trim();
  if (!s) return "";
  try {
    const u = new URL(s, location.href);
    if (u.hostname.includes("youtu.be")) return u.pathname.replace("/", "");

    // Shorts support
    if (u.pathname.includes("/shorts/")) {
      const parts = u.pathname.split("/shorts/");
      // Toma el ID antes de cualquier query param (?)
      return parts[1] ? parts[1].split("?")[0] : "";
    }

    const v = u.searchParams.get("v");
    if (v) return v;
    const m = u.pathname.match(/\/embed\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

// ✅ TikTok ID robusto (incluye vm.tiktok.com y otros)
function extractTikTokId(url) {
  const cleanUrl = String(url).trim();
  if (!cleanUrl) return "";

  const patterns = [
    /tiktok\.com\/@[^\/]+\/video\/(\d+)/i,
    /tiktok\.com\/[^\/]+\/video\/(\d+)/i,
    /tiktok\.com\/t\/video\/(\d+)/i,
    /m\.tiktok\.com\/v\/(\d+)\.html/i,
    /\/video\/(\d+)/i,
  ];

  for (const p of patterns) {
    const m = cleanUrl.match(p);
    if (m && m[1]) return m[1];
  }

  try {
    const u = new URL(cleanUrl, location.href);
    const videoId =
      u.searchParams.get("video_id") ||
      u.searchParams.get("referer_video_id") ||
      u.searchParams.get("id");
    if (videoId && /^\d+$/.test(videoId)) return videoId;

    const parts = u.pathname.split("/");
    for (const part of parts) {
      if (/^\d{16,}$/.test(part)) return part;
    }
  } catch { }

  const last = cleanUrl.match(/(\d{16,})/);
  return last ? last[1] : "";
}

function fileKindAndMime(url = "") {
  const s = String(url).toLowerCase();
  if (s.endsWith(".mp4")) return { kind: "file", mime: "video/mp4" };
  if (s.endsWith(".webm")) return { kind: "file", mime: "video/webm" };
  if (s.endsWith(".ogg")) return { kind: "file", mime: "video/ogg" };
  return { kind: "", mime: "" };
}

export function detectMedia(urlOrId, tiktokId) {
  const raw = String(urlOrId || "").trim();
  let url = raw;

  // Si te pasan solo tiktokId
  if (!url && tiktokId) {
    url = `https://www.tiktok.com/@cholofino/video/${tiktokId}`;
  }

  // Archivos directos
  const fm = fileKindAndMime(url);
  if (fm.kind) {
    return {
      provider: "file",
      kind: "file",
      label: "Video",
      url,
      openUrl: url,
      embedUrl: url,
      mime: fm.mime,
    };
  }

  // Intentar parse URL
  try {
    const u = new URL(url, location.href);

    // YouTube
    if (u.hostname.includes("youtube.com") || u.hostname.includes("youtu.be")) {
      const id = extractYouTubeId(url);
      return {
        provider: "youtube",
        kind: "iframe",
        label: "YouTube",
        url,
        openUrl: url,
        embedUrl: id ? `https://www.youtube.com/embed/${id}` : "",
      };
    }

    // TikTok (incluye vm.tiktok.com, m.tiktok.com, etc.)
    if (u.hostname.includes("tiktok.com")) {
      const id = extractTikTokId(url) || String(tiktokId || "").trim();
      return {
        provider: "tiktok",
        kind: "iframe",
        label: "TikTok",
        url,
        openUrl: url,
        // ✅ Player (mejor control / menos “mudo” en móvil)
        embedUrl: id
          ? `https://www.tiktok.com/player/v1/${id}?lang=es-ES&controls=1&music_info=1&description=1`
          : "",
      };
    }

    // Instagram
    if (u.hostname.includes("instagram.com")) {
      return {
        provider: "instagram",
        kind: "iframe",
        label: "Instagram",
        url,
        openUrl: url,
        embedUrl: `${url}embed`,
      };
    }

    // Fallback iframe
    return {
      provider: "iframe",
      kind: "iframe",
      label: "Video",
      url,
      openUrl: url,
      embedUrl: url,
    };
  } catch (_) {
    // Fallback no-URL
    return {
      provider: "iframe",
      kind: "iframe",
      label: "Video",
      url,
      openUrl: url,
      embedUrl: url,
      mime: "",
    };
  }
}
