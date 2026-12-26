import {
  normalizeSavedThemes,
  type AppearanceMaterial,
  type AppearanceMode,
  type PaletteSettings,
} from "./config";

/**
 * A theme as a short text code a student can send to a friend.
 *
 * The code holds appearance choices only (mode, material, palette, fine
 * tuning, and a name): no settings about courses, no account data. A pasted
 * code is treated as untrusted text: it is size-capped, parsed as JSON, and
 * passed through the same normalizer as stored settings, so anything that is
 * not a known choice, a number in range, or a hex color is dropped.
 */
export const THEME_CODE_PREFIX = "CP1.";
const MAX_CODE_LENGTH = 2400;

export type SharedTheme = {
  name: string;
  mode: AppearanceMode;
  material: AppearanceMaterial;
  palette: PaletteSettings;
};

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(code: string): string {
  const padded = code.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(code.length / 4) * 4, "=");
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function encodeTheme(theme: SharedTheme): string {
  const { name, mode, material, palette } = theme;
  return THEME_CODE_PREFIX + toBase64Url(JSON.stringify({ n: name, m: mode, t: material, p: palette }));
}

export function decodeTheme(code: string): SharedTheme | null {
  const trimmed = code.trim();
  if (!trimmed.startsWith(THEME_CODE_PREFIX) || trimmed.length > MAX_CODE_LENGTH) {
    return null;
  }
  const body = trimmed.slice(THEME_CODE_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(body)) {
    return null;
  }
  try {
    const raw = JSON.parse(fromBase64Url(body)) as { n?: unknown; m?: unknown; t?: unknown; p?: unknown };
    const [theme] = normalizeSavedThemes([{
      id: "shared",
      name: typeof raw.n === "string" && raw.n.trim() ? raw.n : "Shared theme",
      mode: raw.m,
      material: raw.t,
      palette: raw.p,
    }]);
    return theme
      ? { name: theme.name, mode: theme.mode, material: theme.material, palette: theme.palette }
      : null;
  } catch {
    return null;
  }
}
