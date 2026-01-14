// js/core/media.js
function extractYouTubeId(url) {
  const u = new URL(url);
  if (u.hostname.includes("youtu.be")) return u.pathname.replace("/", "");
  if (u.searchParams.get("v")) return u.searchParams.get("v");
  const m1 = u.pathname.match(/\/shorts\/([^/]+)/);
  if (m1) return m1[1];
  const m2 = u.pathname.match(/\/embed\/([^/]+)/);
  return m2 ? m2[1] : "";
}

function extractTikTokId(url) {
  const m = url.match(/\/video\/(\d+)/);
  if (m) return m[1];
  const m2 = url.match(/(\d{16,})/);
  return m2 ? m2[1] : "";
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
        embedUrl: id ? `https://www.tiktok.com/embed/v2/${id}` : "",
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
    };
  }
}
