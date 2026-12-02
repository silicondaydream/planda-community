# Contributing to Planda

Thanks for wanting to help. Planda is a small project, so the rules are short.

## Getting set up

You need Node 20.19+ (22 is what CI uses).

```bash
git clone https://github.com/silicondaydream/planda-community.git
cd planda-community
npm install
npm run dev        # http://localhost:5173, app + API, hot reload
```

Your local data goes in `data/planda.json`, which git ignores. To start fresh, delete it. Set `PLANDA_DATA_DIR=/some/other/folder` to keep a separate test copy.

### Scripts

| | |
|---|---|
| `npm run dev` | dev server (Vite) with the API built in |
| `npm run build` | the app into `dist/`, the Node server into `build/server.mjs` |
| `npm start` | run the built Node server on :8080 |
| `npm run check` | TypeScript, for the app and for the Worker |
| `npm test` | unit tests (Vitest) |
| `npm run cf:dev` | the real Cloudflare Worker locally (`wrangler dev`) |
| `node scripts/icons.mjs` | rebuild the icon font (see below) |

## Before you open a PR

1. `npm run check` and `npm test` pass. CI runs both plus a build.
2. You tried the change in a browser, on a narrow window too if it touches layout. Screenshots in the PR help a lot.
3. **Old data still loads.** This is the one hard rule. People's whole notes live in one JSON document. If you change its shape, do it in `normalise()` in `src/app/model.ts`, and make sure older documents (and exported backups) still read correctly. Add a test for it.
4. Keep PRs focused. One fix or feature per PR is much easier to review than a grab bag.

For anything big (a new view, a new dependency, a change to how saving works), open an issue first so we can talk it through before you put the time in.

## Where things are

- `src/app/`: the app. `model.ts` is the data, `ops.ts` and `pages.ts` are the operations on it, `screens/` are the views, and `notes/` is the editor.
- `src/app/notes/`: the editor is TipTap/ProseMirror, but what's stored is a flat list of lines (`page.blocks`). `doc.ts` converts between the two. Keep `blocks` as the stored shape.
- `src/shared/`: the shell (sidebar, tab bar, sheets), the UI kit (`kit.tsx`), and saving (`useAppData.ts`, `merge.ts`, `outbox.ts`).
- `server/`: the API. `handler.ts` uses web-standard `Request`/`Response` so the same code runs in Node and on Cloudflare. Don't import Node modules there. Node-only bits go in `node.ts` and `fileStore.ts`.
- `worker/`: the Cloudflare entry point and D1 storage.

## Style

- TypeScript, Preact, no CSS framework. Colors come from the theme variables in `src/shared/tokens.css` and `src/app/theme.css`, sizes and corners from `src/styles/constants.css`. Please use those rather than hard-coding values.
- Prefer the components in `src/shared/kit.tsx` and `ui.tsx` over one-off markup.
- Words people read in the app should be short and plain, not technical.
- Dates and numbers format with `LOCALE` from `src/data/locale.ts`.
- Keep it accessible: real buttons, labels on icon-only buttons, visible focus, and nothing that only works with a mouse.
- No new runtime dependencies unless they really pull their weight. The bundle is part of what makes Planda feel quick.

### Icons

Icons are [Material Symbols Rounded](https://fonts.google.com/icons), but the font in `public/fonts/` only contains the icons the code uses, to keep it small. If you use a new one (`<Icon name="something">`), `npm test` will fail and tell you which. Run `node scripts/icons.mjs` (needs internet) to rebuild the font, and commit the result.

## Reporting bugs

Open an issue with what happened, what you expected, how to make it happen again, and how you run Planda (Cloudflare, Docker, Node). Screenshots or a screen recording are great for UI bugs.

**Security issues:** please don't open a public issue. Use GitHub's private vulnerability reporting ("Report a vulnerability" on the Security tab) instead.

## License

By contributing you agree that your work is released under the [MIT license](LICENSE), like the rest of Planda.
