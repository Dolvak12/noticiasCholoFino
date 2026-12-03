import { BOT_USER_AGENT } from '../config/sources.js';

interface RobotsRuleSet {
  disallow: string[];
  allow: string[];
  fetchedAt: number;
}

const robotsCache = new Map<string, RobotsRuleSet>();
const CACHE_TTL_MS = 1000 * 60 * 30;

function parseRobotsTxt(content: string): RobotsRuleSet {
  const lines = content.split(/\r?\n/);
  let currentGroupMatches = false;
  let specificAgentFound = false;

  const specificDisallow: string[] = [];
  const specificAllow: string[] = [];
  const wildcardDisallow: string[] = [];
  const wildcardAllow: string[] = [];
  let inWildcard = false;
  let inSpecific = false;

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0]?.trim() ?? '';
    if (!line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      const ua = value.toLowerCase();
      inSpecific = ua.includes('cholofinonewsbot');
      inWildcard = ua === '*';
      if (inSpecific) specificAgentFound = true;
      currentGroupMatches = inSpecific || inWildcard;
      continue;
    }

    if (!currentGroupMatches) continue;

    if (directive === 'disallow' && value) {
      if (inSpecific) specificDisallow.push(value);
      else if (inWildcard) wildcardDisallow.push(value);
    } else if (directive === 'allow' && value) {
      if (inSpecific) specificAllow.push(value);
      else if (inWildcard) wildcardAllow.push(value);
    }
  }

  return {
    disallow: specificAgentFound ? specificDisallow : wildcardDisallow,
    allow: specificAgentFound ? specificAllow : wildcardAllow,
    fetchedAt: Date.now(),
  };
}

/**
 * Verifica robots.txt antes de realizar scraping/ingesta ética sobre un dominio.
 */
export async function isUrlAllowedByRobots(targetUrl: string): Promise<boolean> {
  try {
    const url = new URL(targetUrl);
    const origin = url.origin;
    const cached = robotsCache.get(origin);

    let rules: RobotsRuleSet;
    if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
      rules = cached;
    } else {
      const robotsUrl = `${origin}/robots.txt`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(robotsUrl, {
          headers: { 'User-Agent': BOT_USER_AGENT },
          signal: controller.signal,
        });
        if (!res.ok) {
          rules = { disallow: [], allow: [], fetchedAt: Date.now() };
        } else {
          const txt = await res.text();
          rules = parseRobotsTxt(txt);
        }
      } catch {
        rules = { disallow: [], allow: [], fetchedAt: Date.now() };
      } finally {
        clearTimeout(timer);
      }
      robotsCache.set(origin, rules);
    }

    const path = url.pathname + url.search;
    let longestAllow = -1;
    let longestDisallow = -1;

    for (const pattern of rules.allow) {
      if (path.startsWith(pattern) && pattern.length > longestAllow) {
        longestAllow = pattern.length;
      }
    }
    for (const pattern of rules.disallow) {
      if (pattern === '/' || path.startsWith(pattern)) {
        if (pattern.length > longestDisallow) {
          longestDisallow = pattern.length;
        }
      }
    }

    if (longestDisallow === -1) return true;
    return longestAllow >= longestDisallow;
  } catch {
    return false;
  }
}
