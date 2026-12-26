/** Keeps queued work tied to the document that requested it. */
export class BrightspaceRequestOwners {
  private requests = new Map<number, Set<{ controller: AbortController; keepOnNavigation: boolean }>>();
  private documents = new Map<number, string>();
  private retiredDocuments = new Map<number, Set<string>>();

  begin(sender: chrome.runtime.MessageSender, keepOnNavigation = false): { signal: AbortSignal; release: () => void } {
    const controller = new AbortController();
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') return { signal: controller.signal, release() {} };
    const documentId = sender.documentId;
    if (documentId && this.retiredDocuments.get(tabId)?.has(documentId)) {
      if (!keepOnNavigation) controller.abort();
    } else if (documentId) {
      const previous = this.documents.get(tabId);
      if (previous && previous !== documentId) this.navigate(tabId);
      this.documents.set(tabId, documentId);
    }
    const request = { controller, keepOnNavigation };
    let requests = this.requests.get(tabId);
    if (!requests) { requests = new Set(); this.requests.set(tabId, requests); }
    requests.add(request);
    return { signal: controller.signal, release: () => {
      requests.delete(request);
      if (!requests.size && this.requests.get(tabId) === requests) this.requests.delete(tabId);
    } };
  }

  /** Existing user downloads survive navigation; automatic work does not. */
  navigate(tabId: number): void {
    const previous = this.documents.get(tabId);
    if (previous) {
      let retired = this.retiredDocuments.get(tabId);
      if (!retired) { retired = new Set(); this.retiredDocuments.set(tabId, retired); }
      retired.add(previous);
      // Only active/recent documents can have pending runtime messages.
      if (retired.size > 64) retired.delete(retired.values().next().value!);
      this.documents.delete(tabId);
    }
    for (const request of this.requests.get(tabId) ?? []) if (!request.keepOnNavigation) request.controller.abort();
  }

  close(tabId: number): void {
    for (const request of this.requests.get(tabId) ?? []) request.controller.abort();
    this.requests.delete(tabId); this.documents.delete(tabId); this.retiredDocuments.delete(tabId);
  }
}
