type StorageChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) => void;

type RuntimeMessageListener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void,
) => void | boolean;

function chromeGlobal(): typeof chrome | undefined {
  try {
    return globalThis.chrome;
  } catch {
    return undefined;
  }
}

export function getExtensionStorage(): typeof chrome.storage | undefined {
  const storage = chromeGlobal()?.storage;
  return storage?.local ? storage : undefined;
}

export function getExtensionRuntime(): typeof chrome.runtime | undefined {
  return chromeGlobal()?.runtime;
}

export function subscribeStorageChanged(listener: StorageChangeListener): () => void {
  const onChanged = getExtensionStorage()?.onChanged;
  if (!onChanged?.addListener) {
    return () => undefined;
  }
  onChanged.addListener(listener);
  return () => {
    try {
      onChanged.removeListener(listener);
    } catch {
      // The extension context can invalidate while Brightspace stays open.
    }
  };
}

export function subscribeRuntimeMessages(listener: RuntimeMessageListener): () => void {
  const onMessage = getExtensionRuntime()?.onMessage;
  if (!onMessage?.addListener) {
    return () => undefined;
  }
  onMessage.addListener(listener);
  return () => {
    try {
      onMessage.removeListener(listener);
    } catch {
      // The extension context can invalidate while Brightspace stays open.
    }
  };
}

export async function extensionLocalGet(
  keys?: string | string[] | Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  const local = getExtensionStorage()?.local;
  if (!local?.get) {
    return {};
  }
  return local.get(keys ?? null);
}

export async function extensionLocalSet(value: Record<string, unknown>): Promise<void> {
  const local = getExtensionStorage()?.local;
  if (!local?.set) {
    return;
  }
  await local.set(value);
}

export async function extensionLocalRemove(keys: string | string[]): Promise<void> {
  const local = getExtensionStorage()?.local;
  if (!local?.remove) {
    return;
  }
  await local.remove(keys);
}
