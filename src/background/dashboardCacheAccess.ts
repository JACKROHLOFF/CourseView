/** Cache messages may come from our own extension pages or a tab on the same allowed origin. */
export function dashboardCacheOrigin(
  value: unknown,
  sender: chrome.runtime.MessageSender,
  allowedOrigins: string[],
  runtimeId: string,
): string {
  if (sender.id !== runtimeId) throw new Error("Unauthorized dashboard cache request.");
  let origin: string;
  let senderUrl: URL;
  try {
    origin = new URL(String(value)).origin;
    senderUrl = new URL(sender.url ?? sender.tab?.url ?? "");
  } catch { throw new Error("Invalid dashboard cache origin."); }
  if (origin !== value || !allowedOrigins.includes(origin)) throw new Error("Invalid dashboard cache origin.");
  const ownPage = senderUrl.protocol === "chrome-extension:" && senderUrl.hostname === runtimeId;
  if (!ownPage && senderUrl.origin !== origin) throw new Error("Dashboard cache must belong to the sender.");
  return origin;
}
