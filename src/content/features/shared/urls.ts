

export function absoluteUrl(origin: string, url: string | undefined | null): string {
  if (!url) {
    return origin;
  }
  const sanitized = sanitizeIndexTargetUrl(url);
  try {
    return new URL(sanitized, `${origin}/`).toString();
  } catch {
    if (/^https?:\/\//i.test(sanitized)) {
      return sanitized;
    }
    if (sanitized.startsWith("/")) {
      return `${origin}${sanitized}`;
    }
    return `${origin}/${sanitized}`;
  }
}

export function upgradeInsecureHttpUrlForHttpsPage(url: string): string {
  try {
    const parsed = new URL(url);
    if (window.location.protocol === "https:" && parsed.protocol === "http:") {
      parsed.protocol = "https:";
      return parsed.toString();
    }
  } catch {
    return url;
  }
  return url;
}

export function sanitizeIndexTargetUrl(url: string): string {
  if (!url.includes("#")) {
    return url;
  }
  if (/\/content\/enforced\//i.test(url)) {
    return url.replace(/#/g, "%23");
  }
  return url;
}
