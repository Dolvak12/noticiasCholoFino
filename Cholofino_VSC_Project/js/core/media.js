// js/core/media.js
function extractYouTubeId(url) {
  const u = new URL(url);
  if (u.hostname.includes("youtu.be")) return u.pathname.replace("/", "");
  if (u.searchParams.get("v")) return u.searchParams.get("v");
  const m1 = u.pathname.match(/\/shorts\/([^/]+)/);
  if (m1) return m1[1];
  return "";
}

function extractTikTokId(url) {
  const m = url.match(/\/video\/(\d+)/);
  if (m) return m[1];
  const m2 = url.match(/(\d{18,})/);
  return m2 ? m2[1] : "";
}

export function detectMedia(urlOrId, tiktokId) {
  const raw = String(urlOrId || "").trim();
  let url = raw;

  // si te pasan solo tiktokId
  if (!url && tiktokId) {
    url = `https://www.tiktok.com/@cholofino/video/${tiktokId}`;
  }

  // archivos directos
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) {
    return { provider: "file", url, embedUrl: url };
  }

  // intentar parse URL
  try {
    const u = new URL(url);

    // YouTube
    if (u.hostname.includes("youtube.com") || u.hostname.includes("youtu.be")) {
      const id = extractYouTubeId(url);
      return { provider: "youtube", url, embedUrl: `https://www.youtube.com/embed/${id}` };
    }

    // TikTok
    if (u.hostname.includes("tiktok.com")) {
      const id = extractTikTokId(url) || String(tiktokId || "").trim();
      // iframe embed (comúnmente funciona)
      return { provider: "tiktok", url, embedUrl: `https://www.tiktok.com/embed/v2/${id}` };
    }

    // Instagram (reel/post)
    if (u.hostname.includes("instagram.com")) {
      return { provider: "instagram", url, embedUrl: `${url}embed` };
    }

    // fallback iframe
    return { provider: "iframe", url, embedUrl: url };
  } catch (_) {
    // fallback
    return { provider: "iframe", url, embedUrl: url };
  }
}
