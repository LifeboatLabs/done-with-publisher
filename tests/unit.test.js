'use strict';
// node tests/unit.test.js — no dependencies. Reads the sample Publisher files
// in tests/fixtures and checks what comes out.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const core = require('../core.js');
const zip = require('../zip.js');

const FIX = path.join(__dirname, 'fixtures');
const inflate = async (b) => new Uint8Array(zlib.inflateSync(b));
const read = (name) => core.readPublisher(fs.readFileSync(path.join(FIX, name)), inflate);
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// Lists the files in a zip we made (stored, so the central directory is simple).
function zipNames(bytes) {
  const b = Buffer.from(bytes);
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    const nameLen = b.readUInt16LE(at + 28);
    const extra = b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    names.push(b.subarray(at + 46, at + 46 + nameLen).toString('utf8'));
    at += 46 + nameLen + extra;
  }
  return names;
}
function zipFile(bytes, wanted) {
  const b = Buffer.from(bytes);
  for (let at = 0; at + 30 < b.length && b.readUInt32LE(at) === 0x04034b50;) {
    const size = b.readUInt32LE(at + 18);
    const nameLen = b.readUInt16LE(at + 26);
    const extra = b.readUInt16LE(at + 28);
    const name = b.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const start = at + 30 + nameLen + extra;
    if (name === wanted) return b.subarray(start, start + size);
    at = start + size;
  }
  return null;
}

test('reads the words from Publisher 98, 2000, 2007 and 2010 files', async () => {
  const expected = fs.readFileSync(path.join(FIX, 'Sample.txt'), 'utf8').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.trim());
  for (const name of ['Sample98.pub', 'Sample2000.pub', 'Sample.pub', 'Sample_2010.pub']) {
    const r = await read(name);
    const got = r.paragraphs.join('\n').split('\n').map((l) => l.trim()).filter(Boolean);
    const all = got.join(' ').replace(/\s+/g, ' ');
    for (const line of expected) {
      for (const cell of line.split(/\s{2,}/)) assert.ok(all.includes(cell.replace(/\s+/g, ' ')), `${name}: missing "${cell}"`);
    }
    assert.equal(r.words, 100, name);
    assert.deepEqual(r.pictures, [], name);
  }
});

test('gets the pictures out, whatever the record says they are', async () => {
  const r = await read('SampleBrochure.pub');
  assert.deepEqual(r.pictures.map((p) => p.type), ['wmf', 'gif', 'wmf', 'gif', 'wmf', 'wmf', 'jpeg', 'wmf']);
  const gif = r.pictures[1];
  assert.equal(Buffer.from(gif.data.subarray(0, 6)).toString('latin1'), 'GIF89a');
  assert.deepEqual(gif.pixels, [148, 184]);
  const wmf = r.pictures[0];
  assert.equal(Buffer.from(wmf.data).readUInt32LE(0), 0x9ac6cdd7); // placeable header added
  assert.ok(wmf.emu[0] > 0 && wmf.emu[1] > 0);
  const jpeg = r.pictures[6];
  assert.deepEqual([jpeg.data[0], jpeg.data[1]], [0xff, 0xd8]);
  assert.equal(r.skipped, 0);
  const news = await read('SampleNewsletter.pub');
  assert.equal(news.pictures.length, 9);
  assert.ok(news.words > 1500);
});

test('the Word file has the words and the pictures', async () => {
  const r = await read('SampleBrochure.pub');
  const docx = core.makeDocx('Brochure', r, zip);
  const names = zipNames(docx);
  for (const n of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels']) assert.ok(names.includes(n), n);
  assert.equal(names.filter((n) => n.startsWith('word/media/')).length, 8);
  const doc = zipFile(docx, 'word/document.xml').toString('utf8');
  assert.match(doc, /Contoso Art Gallery/);
  assert.match(doc, /<w:tab\/>/);
  assert.equal((doc.match(/<a:blip r:embed=/g) || []).length, 8);
  assert.doesNotMatch(doc, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  const rels = zipFile(docx, 'word/_rels/document.xml.rels').toString('utf8');
  assert.match(rels, /media\/image2\.gif/);
});

test('the zip has the Word file, the words and every picture; two files with one name get a number', async () => {
  const r = await read('SampleBrochure.pub');
  const names = zipNames(core.makeBundle('My Brochure.pub', r, zip));
  assert.ok(names.includes('My Brochure/My Brochure.docx'));
  assert.ok(names.includes('My Brochure/My Brochure (words only).txt'));
  assert.ok(names.includes('My Brochure/pictures/picture 02.gif'));
  assert.equal(names.filter((n) => n.includes('/pictures/')).length, 8);
  const s = await read('Sample.pub');
  const both = zipNames(core.makeBundles([{ fileName: 'a.pub', result: s }, { fileName: 'A.pub', result: s }], zip));
  assert.ok(both.includes('a/a.docx') && both.includes('A (2)/A.docx'), both.join(', '));
});

test('names are safe as file names', () => {
  assert.equal(core.baseName('../../etc/passwd.pub'), 'etc passwd');
  assert.equal(core.baseName('Church: Newsletter?.PUB'), 'Church Newsletter');
  assert.equal(core.baseName(''), 'publication');
  assert.equal(core.baseName('...pub'), 'publication');
});

test("things that aren't Publisher files are refused kindly, and damaged ones don't hang", async () => {
  await assert.rejects(core.readPublisher(new TextEncoder().encode('hello'), inflate), (e) => e.code === 'not-pub');
  await assert.rejects(core.readPublisher(new Uint8Array(600), inflate), (e) => e.code === 'not-pub');
  const r = await read('damaged.pub');
  assert.equal(r.words, 0);
  // Random damage anywhere in a real file: always an answer or a clean error, never a crash or a hang.
  const good = fs.readFileSync(path.join(FIX, 'SampleBrochure.pub'));
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 300; i++) {
    const bad = Buffer.from(good);
    for (let k = 0; k < 20; k++) bad[Math.floor(rand() * bad.length)] = Math.floor(rand() * 256);
    try {
      await core.readPublisher(bad, inflate);
    } catch (e) {
      assert.ok(e.code || e instanceof RangeError || /incorrect header|invalid/i.test(e.message), `unexpected error: ${e.stack}`);
    }
  }
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`ok   ${t.name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${t.name}\n     ${String(e.stack || e).split('\n').slice(0, 4).join('\n     ')}`);
    }
  }
  console.log(`\n${tests.length - failed} of ${tests.length} tests passed.`);
  process.exit(failed ? 1 : 0);
})();
