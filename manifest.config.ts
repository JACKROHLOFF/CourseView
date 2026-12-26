import { defineDynamicResource, defineManifest } from "@crxjs/vite-plugin";

export const earlySkinScript = {
  matches: ["https://brightspace.usc.edu/*"],
  js: ["src/content/brightspaceSkin/start.ts"],
  run_at: "document_start" as const,
  all_frames: false,
};

export function createManifest(description = "A local-first Brightspace companion for grades, assignments, and course content. Runs entirely in your browser.") {
return defineManifest({
  manifest_version: 3,
  name: "CourseView",
  short_name: "CourseView",
  version: "0.1.0",
  version_name: "0.1.0-alpha.1",
  description,
  // No `tabs`: the worker only queries tabs by the Brightspace host pattern
  // (covered by host_permissions) and opens/focuses tabs, which needs none.
  permissions: ["storage", "alarms"],
  host_permissions: ["https://brightspace.usc.edu/*"],
  background: {
    service_worker: "src/background/serviceWorker.ts",
    type: "module",
  },
  action: {
    default_title: "CourseView",
    default_popup: "src/popup/index.html",
    default_icon: {
      "16": "icon-16.png",
      "32": "icon-32.png",
      "48": "icon-48.png",
      "128": "icon-128.png",
    },
  },
  // The first-run setup doubles as the extension's options page.
  options_ui: {
    page: "src/setup/index.html",
    open_in_tab: true,
  },
  icons: {
    "16": "icon-16.png",
    "32": "icon-32.png",
    "48": "icon-48.png",
    "128": "icon-128.png",
  },
  content_scripts: [
    earlySkinScript,
    {
      matches: ["https://brightspace.usc.edu/*"],
      js: ["src/content/brightspaceSkin/controller.ts"],
      run_at: "document_end",
      all_frames: false,
    },
    {
      matches: ["https://brightspace.usc.edu/*"],
      js: ["src/content/index.tsx"],
      run_at: "document_end",
      all_frames: false,
    },
  ],
  web_accessible_resources: [
    defineDynamicResource({
      matches: ["https://brightspace.usc.edu/*"],
      // The CRX content-script loader imports this bundle through
      // chrome.runtime.getURL(...), so these resources must use stable URLs.
      use_dynamic_url: false,
    }),
  ],
});
}

export default createManifest();
