# Done With Publisher

**Can't open your Publisher files any more? Get your words and pictures back, free, in your browser.**

Microsoft Publisher stopped working on 1 October 2026. People with Microsoft 365 can't open their `.pub` files any more: newsletters, flyers, posters, church bulletins, certificates. Microsoft's own way of converting them only works if you still have Publisher.

**Use it here: https://lifeboatlabs.github.io/done-with-publisher/**

## What it does

Choose your `.pub` files (or drop them on the page). For each one you get:

- **a Word file** with the words and pictures, ready to edit or print;
- **the words on their own**, as a text file;
- **every picture** as its own file, at full size. Clip art comes out as WMF or EMF drawings, which Word, PowerPoint and LibreOffice open.

It works with files from Publisher 98 and newer, and it has been tested on files from Publisher 98, 2000, 2007 and 2010.

## What doesn't come across yet

The layout: where things sat on the page, and the fonts and colours. The words and pictures come back in order, so you can lay them out again in Word, Canva or anything else. Keeping the layout is the next thing we're working on.

If you need the page exactly as it was, and any computer still has Publisher 2021 or older, open the file there and save it as a PDF. [LibreOffice](https://www.libreoffice.org/) can also open `.pub` files with most of their layout.

## Your files stay with you

Nothing is uploaded. The page reads your files inside your browser. It has no server, and its security settings (`connect-src 'none'`) stop it sending anything anywhere. Once it has loaded, it works with your internet turned off.

## How it works

A `.pub` file is a Microsoft "compound file": a little file system inside one file. Done With Publisher reads it in plain JavaScript:

- `core.js` reads the compound file, the words (the `TEXT` parts of `Quill/QuillSub/CONTENTS`, in UTF-16), and the pictures (the picture records in `Escher/EscherDelayStm`). Drawings are unzipped with the browser's own `DecompressionStream`, and WMF drawings get the header Windows apps expect. Then it writes the Word file and the zip. It has no browser code, so the tests run it in Node.
- `app.js` is the page. `zip.js` is a small zip writer from [Done With To Do](https://github.com/LifeboatLabs/done-with-todo).

No build step and no dependencies.

## Tests

```
node tests/unit.test.js
```

The sample Publisher files in `tests/fixtures` come from [Apache POI](https://github.com/apache/poi)'s test data (Apache License 2.0). Apache POI's Publisher code and Microsoft's published [MS-CFB] and [MS-ODRAW] documents describe the file format.

## Part of Lifeboat Labs

[Lifeboat Labs](https://lifeboatlabs.github.io) makes free, open-source tools for when something you rely on shuts down: [Done With To Do](https://lifeboatlabs.github.io/done-with-todo/), [Done With Windows 10](https://lifeboatlabs.github.io/done-with-windows-10/), [Save Your Game](https://lifeboatlabs.github.io/save-your-game/) and [Keep Playing](https://github.com/LifeboatLabs/keep-playing).

Made with help from Claude (an AI). Not affiliated with Microsoft. Microsoft Publisher is a trademark of Microsoft.

## Licence

MIT. The font, Atkinson Hyperlegible Next, is under the SIL Open Font License (see `FONT-LICENSE.txt`).
