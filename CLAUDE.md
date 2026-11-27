# Done With Publisher: notes for Claude

A free web page that opens Microsoft Publisher (.pub) files in the browser and gets the words and pictures out
(Word file, text, pictures, zip). Publisher was retired on 1 October 2026. Live at
https://lifeboatlabs.github.io/done-with-publisher/ (GitHub Pages, `main` branch). Part of Lifeboat Labs
(https://lifeboatlabs.github.io), same family as Done With To Do, Done With Windows 10, Save Your Game and Keep Playing.

## Files
- `index.html`: the page. Its CSP has `connect-src 'none'`: the page never talks to anything. Keep it that way.
- `core.js`: compound file reader ([MS-CFB]), Quill text, Escher pictures ([MS-ODRAW]), the .docx writer and the zips.
  No browser APIs (inflate is passed in), so `tests/unit.test.js` runs it in Node.
- `app.js`: the page's behaviour. `zip.js`: stored-only zip writer (from Done With To Do).
- `wmf.js`: draws WMF clip art as SVG ([MS-WMF]: pens, brushes, polygons, ellipses, arcs, text, bitmaps; SRCAND
  masks are skipped). Passed to `core.readPublisher` as `options.toSvg`; the zip gets an .svg beside each .wmf.
- `styles.css`: pages on Publisher's grey pasteboard with a ruler, crop marks, a CMYK bar, and the drop area drawn as
  a selected frame with eight handles. Atkinson Hyperlegible Next (its zero is slashed by design).
- `tests/fixtures`: sample .pub files from Apache POI (Apache-2.0, see NOTICE).

## Rules
- No build step, no dependencies, plain browser JavaScript. No inline scripts or styles (the CSP blocks them).
- When JS or CSS changes, bump `?v=N` in `index.html` and `core.VERSION` together.
- Write for non-technical people: plain words, say what to do next. Be honest about what doesn't come across (layout).
- Damaged files must give a clean error, never a hang (the fuzz test checks).
- Never send anything to a server of ours; there isn't one.

## Next
1. Draw EMF drawings too (WMF is done).
2. Don't build a layout engine: Pubwork (free, open source, in-browser, built on libmspub), PubOut, PubKeep, LibreOffice
   and Affinity already keep the layout (Office-Watch's guide, Nov 2026). The page points people to them for that.
   This tool's job is the simple one: words, pictures and a Word file.

## Tests
`node tests/unit.test.js` (no dependencies). Run before pushing.

## Commits
Author commits as `LifeboatLabs <361480394+LifeboatLabs@users.noreply.github.com>`.
