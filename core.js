/*
 * Done With Publisher: reads Microsoft Publisher (.pub) files and gets the
 * words and pictures out. No browser APIs here, so the tests run it in Node.
 *
 * A .pub file is a "compound file": a little file system inside one file.
 * The words are in Quill/QuillSub/CONTENTS, and the pictures in
 * Escher/EscherDelayStm (sometimes Escher/EscherStm). Apache POI's HPBF
 * code (Apache-2.0) and Microsoft's [MS-CFB] and [MS-ODRAW] documents
 * describe these parts.
 * MIT licence.
 */
(function (root, factory) {
  var core = factory();
  root.DWP = root.DWP || {};
  root.DWP.core = core;
  if (typeof module === 'object' && module.exports) module.exports = core;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = 2;
  var ENDOFCHAIN = 0xfffffffe;
  var FREESECT = 0xffffffff;
  var MAX_FILE = 200 * 1024 * 1024;

  function problem(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }

  // ---- the compound file ([MS-CFB])

  function readCompoundFile(input) {
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (u8.length > MAX_FILE) throw problem('too-big', 'This file is too big to open here.');
    var SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    if (u8.length < 512 || SIG.some(function (b, i) { return u8[i] !== b; })) {
      throw problem('not-pub', "This isn't a Publisher file.");
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    function u32(o) { return dv.getUint32(o, true); }
    var sectorShift = dv.getUint16(0x1e, true);
    if (sectorShift !== 9 && sectorShift !== 12) throw problem('damaged', 'This file looks damaged.');
    var sectorSize = 1 << sectorShift;
    var miniSize = 1 << dv.getUint16(0x20, true);
    var numFat = u32(0x2c);
    var firstDir = u32(0x30);
    var miniCutoff = u32(0x38);
    var firstMiniFat = u32(0x3c);
    var firstDifat = u32(0x44);
    var numDifat = u32(0x48);
    var sectors = Math.floor((u8.length - sectorSize) / sectorSize);
    function offsetOf(s) { return (s + 1) * sectorSize; }

    var fatSectors = [];
    for (var i = 0; i < 109 && fatSectors.length < numFat; i++) {
      var s = u32(0x4c + i * 4);
      if (s !== FREESECT && s < sectors) fatSectors.push(s);
    }
    var per = sectorSize / 4 - 1;
    for (var d = firstDifat, n = 0; n < numDifat && d < sectors; n++) {
      for (var j = 0; j < per && fatSectors.length < numFat; j++) {
        var t = u32(offsetOf(d) + j * 4);
        if (t !== FREESECT && t < sectors) fatSectors.push(t);
      }
      d = u32(offsetOf(d) + per * 4);
    }
    var fat = new Uint32Array(fatSectors.length * (sectorSize / 4));
    fatSectors.forEach(function (fs, k) {
      for (var m = 0; m < sectorSize / 4; m++) fat[k * (sectorSize / 4) + m] = u32(offsetOf(fs) + m * 4);
    });

    // A chain of sectors, stopping at loops or bad numbers instead of hanging.
    function chain(start, table, limit) {
      var out = [];
      var seen = new Set();
      for (var c = start; c !== ENDOFCHAIN && c < table.length && c < limit && !seen.has(c); c = table[c]) {
        seen.add(c);
        out.push(c);
      }
      return out;
    }
    function readChain(start, size) {
      var list = chain(start, fat, sectors);
      var total = size === undefined ? list.length * sectorSize : Math.min(size, list.length * sectorSize);
      var out = new Uint8Array(total);
      var pos = 0;
      for (var k = 0; k < list.length && pos < total; k++) {
        var take = Math.min(sectorSize, total - pos);
        out.set(u8.subarray(offsetOf(list[k]), offsetOf(list[k]) + take), pos);
        pos += take;
      }
      return out;
    }

    var dir = readChain(firstDir);
    var entries = [];
    for (var off = 0; off + 128 <= dir.length; off += 128) {
      var e = new DataView(dir.buffer, dir.byteOffset + off, 128);
      var nameLen = Math.min(e.getUint16(0x40, true), 64);
      var name = '';
      for (var c = 0; c + 2 < nameLen; c += 2) name += String.fromCharCode(e.getUint16(c, true));
      entries.push({
        name: name,
        type: e.getUint8(0x42),
        left: e.getUint32(0x44, true),
        right: e.getUint32(0x48, true),
        child: e.getUint32(0x4c, true),
        start: e.getUint32(0x74, true),
        size: e.getUint32(0x78, true),
      });
    }
    var rootEntry = entries[0];
    if (!rootEntry || rootEntry.type !== 5) throw problem('damaged', 'This file looks damaged.');
    var mini = readChain(rootEntry.start, rootEntry.size);
    var miniFatBytes = firstMiniFat >= sectors ? new Uint8Array(0) : readChain(firstMiniFat);
    var miniFat = new Uint32Array(Math.floor(miniFatBytes.length / 4));
    var mdv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    for (var q = 0; q < miniFat.length; q++) miniFat[q] = mdv.getUint32(q * 4, true);
    var miniSectors = Math.floor(mini.length / miniSize);

    function readStream(entry) {
      if (entry.size >= miniCutoff) return readChain(entry.start, entry.size);
      var list = chain(entry.start, miniFat, miniSectors);
      var out = new Uint8Array(Math.min(entry.size, list.length * miniSize));
      for (var k = 0, pos = 0; k < list.length && pos < out.length; k++) {
        var take = Math.min(miniSize, out.length - pos);
        out.set(mini.subarray(list[k] * miniSize, list[k] * miniSize + take), pos);
        pos += take;
      }
      return out;
    }

    var streams = new Map();
    var visited = new Set();
    (function walk(id, prefix, depth) {
      if (id >= entries.length || visited.has(id) || depth > 64) return;
      visited.add(id);
      var en = entries[id];
      walk(en.left, prefix, depth + 1);
      var path = prefix ? prefix + '/' + en.name : en.name;
      if (en.type === 2) streams.set(path, en);
      if (en.type === 1) walk(en.child, path, depth + 1);
      walk(en.right, prefix, depth + 1);
    })(rootEntry.child, '', 0);

    return {
      paths: Array.from(streams.keys()),
      read: function (p) { return streams.has(p) ? readStream(streams.get(p)) : null; },
    };
  }

  // ---- the words (Quill)

  // CONTENTS starts "CHNKINK ", then up to 20 entries of 24 bytes saying where
  // each part is. The "TEXT" parts hold the words, in UTF-16.
  function readText(quill) {
    if (!quill || quill.length < 0x20 + 24) return '';
    var dv = new DataView(quill.buffer, quill.byteOffset, quill.byteLength);
    var head = String.fromCharCode.apply(null, quill.subarray(0, 8));
    if (head !== 'CHNKINK ') return '';
    var text = '';
    for (var i = 0; i < 20; i++) {
      var o = 0x20 + i * 24;
      if (o + 24 > quill.length || quill[o] !== 0x18 || quill[o + 1] !== 0) continue;
      var kind = String.fromCharCode.apply(null, quill.subarray(o + 12, o + 16));
      if (kind !== 'TEXT') continue;
      var from = dv.getUint32(o + 16, true);
      var len = dv.getUint32(o + 20, true);
      if (from >= quill.length) continue;
      var bytes = quill.subarray(from, Math.min(quill.length, from + len));
      for (var k = 0; k + 1 < bytes.length; k += 2) text += String.fromCharCode(bytes[k] | (bytes[k + 1] << 8));
    }
    return text;
  }

  // Paragraphs end with \r. \n and \v are line breaks inside one; other control
  // characters (field marks and the like) are dropped.
  function paragraphs(text) {
    var clean = text.replace(/\u000b/g, '\n').replace(/[\u0000-\u0008\u000c\u000e-\u001f￾￿]/g, '');
    var list = clean.split('\r');
    while (list.length && !list[list.length - 1].trim()) list.pop();
    return list;
  }

  // ---- the pictures (Escher BLIPs, [MS-ODRAW])

  var BLIPS = {
    0xf01a: { type: 'emf', metafile: true, one: 0x3d4 },
    0xf01b: { type: 'wmf', metafile: true, one: 0x216 },
    0xf01c: { type: 'pict', metafile: true, one: 0x542 },
    0xf01d: { type: 'jpeg', one: 0x46a, alt: 0x6e2 },
    0xf01e: { type: 'png', one: 0x6e0 },
    0xf01f: { type: 'dib', one: 0x7a8 },
    0xf029: { type: 'tiff', one: 0x6e4 },
    0xf02a: { type: 'jpeg', one: 0x6e2 },
  };

  function findPictures(stream, out, seen) {
    if (!stream) return;
    var dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    (function scan(start, end, depth) {
      for (var o = start; o + 8 <= end;) {
        var verInst = dv.getUint16(o, true);
        var type = dv.getUint16(o + 2, true);
        var len = dv.getUint32(o + 4, true);
        var bodyEnd = o + 8 + len;
        if (bodyEnd > end || len > end) break;
        var inst = verInst >> 4;
        if ((verInst & 0xf) === 0xf && depth < 8) {
          scan(o + 8, bodyEnd, depth + 1); // a container: look inside
        } else if (type === 0xf007 && len > 36) {
          scan(o + 8 + 36, bodyEnd, depth + 1); // a BSE record can hold its BLIP right after it
        } else if (BLIPS[type] && !seen.has(o)) {
          seen.add(o);
          var info = BLIPS[type];
          var uids = inst === info.one || inst === info.alt ? 1 : 2;
          var at = o + 8 + 16 * uids;
          if (info.metafile) {
            if (at + 34 > bodyEnd) { o = bodyEnd; continue; }
            out.push({
              type: info.type,
              metafile: true,
              size: dv.getUint32(at, true),
              bounds: [dv.getInt32(at + 4, true), dv.getInt32(at + 8, true), dv.getInt32(at + 12, true), dv.getInt32(at + 16, true)],
              emu: [dv.getInt32(at + 20, true), dv.getInt32(at + 24, true)],
              compressed: stream[at + 32] === 0,
              data: stream.subarray(at + 34, Math.min(bodyEnd, at + 34 + dv.getUint32(at + 28, true))),
            });
          } else {
            out.push({ type: info.type, data: stream.subarray(at + 1, bodyEnd) });
          }
        }
        o = bodyEnd;
      }
    })(0, stream.length, 0);
  }

  // What a picture really is, from its first bytes: Publisher sometimes keeps
  // a GIF in a record that says PNG.
  function sniff(b, fallback) {
    if (b.length > 4) {
      if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
      if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
      if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
      if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
      if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 0x2a)) return 'tiff';
    }
    return fallback;
  }

  // Width and height in pixels, for the formats browsers can show.
  function pixelSize(type, b) {
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    try {
      if (type === 'png' && b.length > 24) return [dv.getUint32(16), dv.getUint32(20)];
      if (type === 'gif' && b.length > 10) return [dv.getUint16(6, true), dv.getUint16(8, true)];
      if (type === 'bmp' && b.length > 26) return [Math.abs(dv.getInt32(18, true)), Math.abs(dv.getInt32(22, true))];
      if (type === 'jpeg') {
        for (var o = 2; o + 9 < b.length;) {
          if (b[o] !== 0xff) { o++; continue; }
          var marker = b[o + 1];
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return [dv.getUint16(o + 7), dv.getUint16(o + 5)];
          }
          if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
          o += 2 + dv.getUint16(o + 2);
        }
      }
    } catch (e) { /* fall through */ }
    return null;
  }

  // A DIB is a BMP file without its first 14 bytes.
  function dibToBmp(dib) {
    if (dib.length < 40) return null;
    var dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
    var headerSize = dv.getUint32(0, true);
    var bits = dv.getUint16(14, true);
    var compression = headerSize >= 20 ? dv.getUint32(16, true) : 0;
    var used = headerSize >= 36 ? dv.getUint32(32, true) : 0;
    var colors = bits <= 8 ? (used || 1 << bits) : used;
    var masks = headerSize === 40 && (compression === 3 || compression === 6) ? (compression === 3 ? 12 : 16) : 0;
    var out = new Uint8Array(14 + dib.length);
    var o = new DataView(out.buffer);
    out[0] = 0x42; out[1] = 0x4d;
    o.setUint32(2, out.length, true);
    o.setUint32(10, 14 + headerSize + masks + colors * 4, true);
    out.set(dib, 14);
    return out;
  }

  // Windows apps want a WMF to start with a "placeable" header saying its size.
  function placeableWmf(wmf, bounds, emu) {
    var left = bounds[0], top = bounds[1], right = bounds[2], bottom = bounds[3];
    var width = Math.max(1, right - left);
    var inch = emu[0] > 0 ? Math.max(1, Math.min(0xffff, Math.round(width * 914400 / emu[0]))) : 1440;
    var head = new Uint8Array(22);
    var dv = new DataView(head.buffer);
    dv.setUint32(0, 0x9ac6cdd7, true);
    dv.setInt16(6, Math.max(-32768, Math.min(32767, left)), true);
    dv.setInt16(8, Math.max(-32768, Math.min(32767, top)), true);
    dv.setInt16(10, Math.max(-32768, Math.min(32767, right)), true);
    dv.setInt16(12, Math.max(-32768, Math.min(32767, bottom)), true);
    dv.setUint16(14, inch, true);
    var sum = 0;
    for (var i = 0; i < 20; i += 2) sum ^= dv.getUint16(i, true);
    dv.setUint16(20, sum, true);
    var out = new Uint8Array(22 + wmf.length);
    out.set(head, 0);
    out.set(wmf, 22);
    return out;
  }

  var KINDS = {
    jpeg: { ext: 'jpg', mime: 'image/jpeg', shows: true, word: 'jpeg' },
    png: { ext: 'png', mime: 'image/png', shows: true, word: 'png' },
    gif: { ext: 'gif', mime: 'image/gif', shows: true, word: 'gif' },
    bmp: { ext: 'bmp', mime: 'image/bmp', shows: true, word: 'bmp' },
    wmf: { ext: 'wmf', mime: 'image/x-wmf', shows: false, word: 'wmf' },
    emf: { ext: 'emf', mime: 'image/x-emf', shows: false, word: 'emf' },
    tiff: { ext: 'tif', mime: 'image/tiff', shows: false, word: 'tiff' },
    pict: { ext: 'pct', mime: 'image/pict', shows: false, word: null },
  };

  /**
   * Opens a .pub file. inflate(bytes) -> Promise<Uint8Array> undoes zlib
   * compression (DecompressionStream in browsers, zlib in Node).
   * options.toSvg(wmfBytes) -> { svg } | null draws WMF clip art (wmf.js).
   * Returns { paragraphs, words, pictures: [{ type, ext, mime, shows, word, data, emu, svg }] }.
   */
  async function readPublisher(input, inflate, options) {
    var toSvg = options && options.toSvg;
    var cf = readCompoundFile(input);
    var quill = cf.read('Quill/QuillSub/CONTENTS');
    var hasPublisherParts = cf.read('Contents') || quill;
    if (!hasPublisherParts) throw problem('not-pub', "This isn't a Publisher file. It may be another kind of Office file.");
    var paras = paragraphs(readText(quill));

    var found = [];
    var seen = new Set();
    findPictures(cf.read('Escher/EscherDelayStm'), found, seen);
    findPictures(cf.read('Escher/EscherStm'), found, new Set());

    var pictures = [];
    var skipped = 0;
    for (var i = 0; i < found.length; i++) {
      var f = found[i];
      try {
        var type = f.type;
        var data = f.data;
        var emu = null;
        if (f.metafile) {
          if (f.compressed) data = await inflate(data);
          if (type === 'wmf') data = placeableWmf(data, f.bounds, f.emu);
          if (f.emu[0] > 0 && f.emu[1] > 0) emu = f.emu;
        } else if (type === 'dib') {
          data = dibToBmp(data);
          type = 'bmp';
          if (!data) throw new Error('bad dib');
        } else {
          type = sniff(data, type);
        }
        var px = pixelSize(type, data);
        if (!emu && px) emu = [px[0] * 9525, px[1] * 9525]; // 96 pixels to the inch
        var k = KINDS[type];
        var svg = null;
        if (type === 'wmf' && toSvg) {
          try { svg = (toSvg(data) || {}).svg || null; } catch (e) { svg = null; }
        }
        pictures.push({ type: type, ext: k.ext, mime: k.mime, shows: k.shows || !!svg, word: k.word, data: data, emu: emu, pixels: px, svg: svg });
      } catch (e) {
        skipped++;
      }
    }
    var words = paras.join(' ').split(/\s+/).filter(Boolean).length;
    return { paragraphs: paras, words: words, pictures: pictures, skipped: skipped };
  }

  // ---- what you take away

  function baseName(fileName) {
    var n = String(fileName || 'publication').replace(/\.pub$/i, '');
    n = n.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ');
    n = n.split(' ').filter(function (w) { return !/^\.+$/.test(w); }).join(' ');
    n = n.replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
    return (n || 'publication').slice(0, 80);
  }

  function textFile(paras) {
    return paras.map(function (p) { return p.replace(/\n/g, '\r\n'); }).join('\r\n') + '\r\n';
  }

  function xml(s) {
    return String(s).replace(/[^\u0009\u000a\u000d -퟿-�\ud800-􏰀-\udfff]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function runs(p) {
    var out = '';
    var parts = p.split(/(\t|\n)/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '\t') out += '<w:r><w:tab/></w:r>';
      else if (parts[i] === '\n') out += '<w:r><w:br/></w:r>';
      else if (parts[i]) out += '<w:r><w:t xml:space="preserve">' + xml(parts[i]) + '</w:t></w:r>';
    }
    return out;
  }

  // Fits a picture on the page: at most 6 by 8 inches.
  function fit(emu) {
    var w = emu ? emu[0] : 914400 * 3;
    var h = emu ? emu[1] : 914400 * 2;
    var scale = Math.min(1, (914400 * 6) / w, (914400 * 8) / h);
    return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  }

  function join(parts) {
    var total = parts.reduce(function (n, p) { return n + p.length; }, 0);
    var out = new Uint8Array(total);
    var at = 0;
    parts.forEach(function (p) { out.set(p, at); at += p.length; });
    return out;
  }

  /** A Word document: the title, the words, then the pictures. */
  function makeDocx(title, result, zip) {
    var body = '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>' + runs(title) + '</w:p>';
    result.paragraphs.forEach(function (p) { body += '<w:p>' + runs(p) + '</w:p>'; });
    var rels = '';
    var media = [];
    var pics = result.pictures.filter(function (p) { return p.word; });
    if (pics.length) body += '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' + runs('Pictures') + '</w:p>';
    pics.forEach(function (p, i) {
      var n = i + 1;
      var file = 'image' + n + '.' + p.word;
      var size = fit(p.emu);
      media.push({ path: 'word/media/' + file, data: p.data });
      rels += '<Relationship Id="rIdImage' + n + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + file + '"/>';
      body += '<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
        '<wp:extent cx="' + size[0] + '" cy="' + size[1] + '"/><wp:docPr id="' + n + '" name="Picture ' + n + '"/>' +
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
        '<pic:nvPicPr><pic:cNvPr id="' + n + '" name="' + file + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
        '<pic:blipFill><a:blip r:embed="rIdImage' + n + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + size[0] + '" cy="' + size[1] + '"/></a:xfrm>' +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>' +
        '</wp:inline></w:drawing></w:r></w:p>';
    });
    var head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    var files = [
      { path: '[Content_Types].xml', data: head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Default Extension="gif" ContentType="image/gif"/>' +
        '<Default Extension="bmp" ContentType="image/bmp"/><Default Extension="wmf" ContentType="image/x-wmf"/>' +
        '<Default Extension="emf" ContentType="image/x-emf"/><Default Extension="tiff" ContentType="image/tiff"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '</Types>' },
      { path: '_rels/.rels', data: head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>' },
      { path: 'word/_rels/document.xml.rels', data: head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        rels + '</Relationships>' },
      { path: 'word/styles.xml', data: head + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>' +
        '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:sz w:val="48"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>' +
        '</w:styles>' },
      { path: 'word/document.xml', data: head + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
        ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
        ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
        ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
        ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' + body +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>' +
        '</w:body></w:document>' },
    ].concat(media);
    return join(zip.makeZip(files));
  }

  /** The files for one publication, in a folder of its own. */
  function bundleFiles(fileName, result, zip, folder) {
    var name = baseName(fileName);
    var dir = folder || name;
    var files = [
      { path: dir + '/' + name + '.docx', data: makeDocx(name, result, zip) },
      { path: dir + '/' + name + ' (words only).txt', data: textFile(result.paragraphs) },
    ];
    result.pictures.forEach(function (p, i) {
      var base = dir + '/pictures/picture ' + String(i + 1).padStart(2, '0');
      files.push({ path: base + '.' + p.ext, data: p.data });
      if (p.svg) files.push({ path: base + '.svg', data: p.svg }); // drawings also as SVG, which any browser opens
    });
    return files;
  }

  /** Everything in one zip: the Word file, the words as text, and each picture. */
  function makeBundle(fileName, result, zip) {
    return join(zip.makeZip(bundleFiles(fileName, result, zip)));
  }

  /** Several publications in one zip, each in its own folder (two called the same get a number). */
  function makeBundles(items, zip) {
    var used = new Set();
    var files = [];
    items.forEach(function (it) {
      var base = baseName(it.fileName);
      var dir = base;
      for (var n = 2; used.has(dir.toLowerCase()); n++) dir = base + ' (' + n + ')';
      used.add(dir.toLowerCase());
      files = files.concat(bundleFiles(it.fileName, it.result, zip, dir));
    });
    return join(zip.makeZip(files));
  }

  return {
    VERSION: VERSION,
    readCompoundFile: readCompoundFile,
    readText: readText,
    paragraphs: paragraphs,
    readPublisher: readPublisher,
    baseName: baseName,
    textFile: textFile,
    makeDocx: makeDocx,
    makeBundle: makeBundle,
    makeBundles: makeBundles,
    pixelSize: pixelSize,
  };
});
