import { extensionLocalGet, extensionLocalSet, getExtensionStorage } from "./extensionApis";

/**
 * First-run setup (3.0). One global record: the tab opens on install, and
 * once for students updating from 2.x who have not been through it.
 */
export const SETUP_STATE_KEY = "setup:v3";

export type SetupState = { completedAt?: string; skippedAt?: string };

export async function readSetupState(): Promise<SetupState | null> {
  const stored = await extensionLocalGet(SETUP_STATE_KEY);
  const value = stored[SETUP_STATE_KEY] as SetupState | undefined;
  return value && typeof value === "object" && (value.completedAt || value.skippedAt) ? value : null;
}

export async function saveSetupState(state: SetupState): Promise<void> {
  if (!getExtensionStorage()?.local?.set) {
    throw new Error("Extension storage is unavailable.");
  }
  await extensionLocalSet({ [SETUP_STATE_KEY]: state });
}

/** Major version of an "x.y.z" string, or 0 when unreadable. */
function major(version: string | undefined): number {
  const value = Number.parseInt(version ?? "", 10);
  return Number.isFinite(value) ? value : 0;
}

/** Whether chrome.runtime.onInstalled should open the setup tab. */
export function shouldOpenSetup(
  reason: string,
  previousVersion: string | undefined,
  state: SetupState | null,
): boolean {
  if (reason === "install") {
    return true;
  }
  return reason === "update" && major(previousVersion) < 3 && state === null;
}
