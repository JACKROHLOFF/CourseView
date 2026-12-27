# CourseView

A Chrome extension that puts USC course materials, deadlines and grades in one view inside Brightspace, the site USC uses for classes.

Status: Active, version 0.1.0. USC only.

![Brightspace home page on the left, and the CourseView home and class pages on the right](docs/before-after.png)

Classes and grades shown are made up.

## What it does

- Lists upcoming assignments and quizzes from every class, sorted by due date.
- Shows grades with a running total for each class.
- Downloads a class's files with their folders.
- Lets you rename or hide classes and jump between them.
- Changes how Brightspace looks, with nine color themes, dark mode and custom colors.

<img src="docs/popup.png" width="320" alt="CourseView popup, with light and dark modes and color themes">

![CourseView setup page, with a preview of Brightspace beside the choices](docs/setup.png)

## How it works

TypeScript and React, built with Vite as a Manifest V3 extension.

| Path | Contents |
| --- | --- |
| `src/content` | Everything added to Brightspace pages, including the theme (`brightspaceSkin`) |
| `src/background` | Service worker that loads and caches course data |
| `src/lib/brightspace` | Brightspace client, deadline rules and grade calculations |
| `src/setup`, `src/popup`, `src/settings` | Setup page, toolbar popup and settings |

- **No server.** The extension uses the Brightspace session you are already signed in to. Data is cached in the browser.
- **Few permissions.** It asks for `storage`, `alarms` and `https://brightspace.usc.edu/*`.
- **Grades follow Brightspace.** The running total uses the weights Brightspace publishes, and falls back to points when there are none.

## Run locally

You need Node.js 24 and npm.

```sh
npm ci
npm test
npm run build
```

Then load it in Chrome:

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose **Load unpacked** and select the `dist` folder.
3. Open the extension's options to set it up.

No keys or environment variables are needed.

## Contributing

- Deadline and grade rules are in `src/lib/brightspace`, with tests in `src/tests`.
- Color themes are in `src/lib/theme.ts`.
- To try another school, start with the address in `src/lib/config.ts` and the permissions in `manifest.config.ts`. Only USC has been set up.
- Run `npm test` and `npm run build` before opening a pull request. Never commit downloaded coursework, page captures or session data.

---

Independent of USC and D2L. Brightspace is a trademark of D2L Corporation. Check official grades in Brightspace. MIT license, as listed in `package.json`.
