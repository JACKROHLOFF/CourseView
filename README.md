# CourseView

A Chrome extension that brings course materials, upcoming work and grades together inside USC’s Brightspace® site. Customize the dashboard, change the theme or open a course directly from the extension.

**Developer alpha · Manifest V3 · USC only**

## Build and try it

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npm test
npm run build
```

Open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select `dist/`. Open the extension’s options to configure the layout. Use a test account or a browser profile you control.

## Scope and privacy

The [manifest](manifest.config.ts) requests storage, alarms and access to `https://brightspace.usc.edu/*`. The extension uses your existing signed-in session to load coursework. It can read grades and assignments, cache data locally and download files you select. Keep downloaded coursework, page captures and session data out of Git.

The grade view depends on the structure of the course and the pages your instructor makes available. Check official grades in the original site. This is a developer build with course downloads enabled. It is separate from any store listing.

CourseView is independent of USC and D2L. Brightspace is a registered trademark of D2L Corporation.
