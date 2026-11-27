/*
 * Done With Publisher: draws Windows Metafile (WMF) clip art as SVG, so
 * browsers can show it. WMF is a list of old Windows drawing commands
 * (pens, brushes, polygons, ellipses, text, bitmaps), described in
 * Microsoft's [MS-WMF]. This covers the commands clip art uses; anything
 * else is skipped. No browser APIs, so the tests run it in Node.
 * MIT licence.
 */
(function (root, factory) {
  var wmf = factory();
  root.DWP = root.DWP || {};
  root.DWP.wmf = wmf;
  if (typeof module === 'object' && module.exports) module.exports = wmf;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_RECORDS = 200000;
  var decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('windows-1252') : null;

  function colour(c) {
    var r = c & 0xff, g = (c >> 8) & 0xff, b = (c >> 16) & 0xff;
    return '#' + [r, g, b].map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
  }
  function esc(s) {
    return String(s).replace(/[^\u0009\u000a\u000d -퟿-�]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function num(n) { return Math.round(n * 100) / 100; }
  function base64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  // A DIB (bitmap without its file header) as a BMP file.
  function dibToBmp(dib) {
    if (dib.length < 12) return null;
    var dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
    var headerSize = dv.getUint32(0, true);
    if (headerSize < 12 || headerSize > dib.length) return null;
    var bits = headerSize === 12 ? dv.getUint16(10, true) : dv.getUint16(14, true);
    var compression = headerSize >= 20 ? dv.getUint32(16, true) : 0;
    var used = headerSize >= 36 ? dv.getUint32(32, true) : 0;
    var entry = headerSize === 12 ? 3 : 4;
    var colours = bits <= 8 ? (used || 1 << bits) : used;
    var masks = headerSize === 40 && (compression === 3 || compression === 6) ? (compression === 3 ? 12 : 16) : 0;
    var out = new Uint8Array(14 + dib.length);
    var o = new DataView(out.buffer);
    out[0] = 0x42; out[1] = 0x4d;
    o.setUint32(2, out.length, true);
    o.setUint32(10, 14 + headerSize + masks + colours * entry, true);
    out.set(dib, 14);
    return { bmp: out, bits: bits };
  }

  /**
   * Turns WMF bytes (with or without the 22-byte placeable header) into
   * { svg, width, height }, or null if it can't.
   */
  function toSvg(input) {
    var b = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (b.length < 18) return null;
    var dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    var pos = 0;
    var box = null;
    if (dv.getUint32(0, true) === 0x9ac6cdd7) {
      box = { x: dv.getInt16(6, true), y: dv.getInt16(8, true) };
      box.w = dv.getInt16(10, true) - box.x;
      box.h = dv.getInt16(12, true) - box.y;
      pos = 22;
    }
    if (pos + 18 > b.length) return null;
    var type = dv.getUint16(pos, true);
    var headerWords = dv.getUint16(pos + 2, true);
    if ((type !== 1 && type !== 2) || headerWords !== 9) return null;
    var slots = dv.getUint16(pos + 10, true);
    pos += 18;

    var objects = new Array(slots).fill(null);
    var st = {
      pen: { style: 0, width: 0, colour: '#000000' },
      brush: { style: 0, colour: '#ffffff' },
      font: { height: 12, weight: 400, italic: false, face: 'Arial', angle: 0 },
      text: '#000000', fillRule: 'evenodd', align: 0, cx: 0, cy: 0,
    };
    var stack = [];
    var win = null;
    var out = [];

    function add(o) {
      for (var i = 0; i < objects.length; i++) if (!objects[i]) { objects[i] = o; return; }
      objects.push(o);
    }
    function stroke() {
      var p = st.pen;
      if (p.style === 5) return ' stroke="none"';
      var w = p.width > 0 ? ' stroke-width="' + p.width + '"' : ' stroke-width="1" vector-effect="non-scaling-stroke"';
      var dash = { 1: ' stroke-dasharray="6 3"', 2: ' stroke-dasharray="1 2"', 3: ' stroke-dasharray="6 2 1 2"', 4: ' stroke-dasharray="6 2 1 2 1 2"' }[p.style] || '';
      return ' stroke="' + p.colour + '"' + w + dash + ' stroke-linejoin="round"';
    }
    function fill() {
      var br = st.brush;
      if (br.style === 1) return ' fill="none"';
      return ' fill="' + br.colour + '" fill-rule="' + st.fillRule + '"';
    }
    function points(at, n) {
      var list = [];
      for (var i = 0; i < n; i++) list.push(dv.getInt16(at + i * 4, true) + ',' + dv.getInt16(at + i * 4 + 2, true));
      return list.join(' ');
    }
    function rectArgs(at) { // stored bottom, right, top, left
      var bottom = dv.getInt16(at, true), right = dv.getInt16(at + 2, true), top = dv.getInt16(at + 4, true), left = dv.getInt16(at + 6, true);
      return { x: Math.min(left, right), y: Math.min(top, bottom), w: Math.abs(right - left), h: Math.abs(bottom - top), l: left, t: top, r: right, b: bottom };
    }
    function arcPath(kind, at) { // yEnd, xEnd, yStart, xStart, then the box
      var ye = dv.getInt16(at, true), xe = dv.getInt16(at + 2, true), ys = dv.getInt16(at + 4, true), xs = dv.getInt16(at + 6, true);
      var r = rectArgs(at + 8);
      var cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2, ry = r.h / 2;
      if (!rx || !ry) return null;
      var a1 = Math.atan2((ys - cy) / ry, (xs - cx) / rx), a2 = Math.atan2((ye - cy) / ry, (xe - cx) / rx);
      var p1 = [cx + rx * Math.cos(a1), cy + ry * Math.sin(a1)], p2 = [cx + rx * Math.cos(a2), cy + ry * Math.sin(a2)];
      // GDI draws counter-clockwise on screen, which is decreasing angle with y pointing down.
      var sweep = a1 - a2;
      while (sweep <= 0) sweep += Math.PI * 2;
      var large = sweep > Math.PI ? 1 : 0;
      var d = 'M' + num(p1[0]) + ',' + num(p1[1]) + ' A' + num(rx) + ',' + num(ry) + ' 0 ' + large + ' 0 ' + num(p2[0]) + ',' + num(p2[1]);
      if (kind === 'pie') d += ' L' + num(cx) + ',' + num(cy) + ' Z';
      if (kind === 'chord') d += ' Z';
      return d;
    }
    function image(at, end, dest) {
      var dib = b.subarray(at, end);
      var made = dibToBmp(dib);
      if (!made || !dest.w || !dest.h) return;
      out.push('<image x="' + Math.min(dest.x, dest.x + dest.w) + '" y="' + Math.min(dest.y, dest.y + dest.h) + '" width="' + Math.abs(dest.w) + '" height="' + Math.abs(dest.h) +
        '" preserveAspectRatio="none" href="data:image/bmp;base64,' + base64(made.bmp) + '"/>');
    }
    function text(x, y, bytes) {
      var s = decoder ? decoder.decode(bytes) : String.fromCharCode.apply(null, bytes);
      s = s.replace(/\u0000.*$/, '');
      if (!s.trim()) return;
      var f = st.font;
      var size = Math.abs(f.height) || 12;
      var anchor = (st.align & 6) === 6 ? 'middle' : (st.align & 2) ? 'end' : 'start';
      var base = (st.align & 24) === 24 ? 'alphabetic' : (st.align & 8) ? 'text-after-edge' : 'text-before-edge';
      var rot = f.angle ? ' transform="rotate(' + num(-f.angle / 10) + ' ' + x + ' ' + y + ')"' : '';
      out.push('<text x="' + x + '" y="' + y + '" font-family="' + esc(f.face) + ', sans-serif" font-size="' + size + '"' +
        (f.weight >= 600 ? ' font-weight="bold"' : '') + (f.italic ? ' font-style="italic"' : '') +
        ' fill="' + st.text + '" text-anchor="' + anchor + '" dominant-baseline="' + base + '"' + rot + ' xml:space="preserve">' + esc(s) + '</text>');
    }

    var count = 0;
    while (pos + 6 <= b.length && count++ < MAX_RECORDS) {
      var words = dv.getUint32(pos, true);
      var fn = dv.getUint16(pos + 4, true);
      var end = pos + words * 2;
      if (words < 3 || end > b.length) break;
      var p = pos + 6; // parameters
      try {
        switch (fn) {
          case 0x0000: pos = b.length; continue; // end of file
          case 0x020b: win = win || {}; win.oy = dv.getInt16(p, true); win.ox = dv.getInt16(p + 2, true); break;
          case 0x020c: win = win || {}; win.ey = dv.getInt16(p, true); win.ex = dv.getInt16(p + 2, true); break;
          case 0x0201: break; // background colour (only matters for opaque text and hatches)
          case 0x0209: st.text = colour(dv.getUint32(p, true)); break;
          case 0x0106: st.fillRule = dv.getUint16(p, true) === 2 ? 'nonzero' : 'evenodd'; break;
          case 0x012e: st.align = dv.getUint16(p, true); break;
          case 0x001e: stack.push(JSON.parse(JSON.stringify(st))); break;
          case 0x0127: if (stack.length) st = stack.pop(); break;
          case 0x02fa: add({ kind: 'pen', style: dv.getUint16(p, true) & 0xf, width: Math.abs(dv.getInt16(p + 2, true)), colour: colour(dv.getUint32(p + 6, true)) }); break;
          case 0x02fc: {
            var style = dv.getUint16(p, true);
            add({ kind: 'brush', style: style === 1 ? 1 : 0, colour: colour(dv.getUint32(p + 2, true)) });
            break;
          }
          case 0x0142: case 0x01f9: add({ kind: 'brush', style: 0, colour: '#9a9a9a' }); break; // pattern brushes: a mid grey
          case 0x02fb: {
            var face = '';
            for (var k = p + 18; k < Math.min(end, p + 50) && b[k]; k++) face += String.fromCharCode(b[k]);
            add({ kind: 'font', height: dv.getInt16(p, true), angle: dv.getInt16(p + 4, true), weight: dv.getInt16(p + 8, true), italic: !!b[p + 10], face: face || 'Arial' });
            break;
          }
          case 0x00f7: case 0x06ff: add({ kind: 'other' }); break; // palettes and regions
          case 0x012d: {
            var o = objects[dv.getUint16(p, true)];
            if (o && o.kind === 'pen') st.pen = o;
            else if (o && o.kind === 'brush') st.brush = o;
            else if (o && o.kind === 'font') st.font = o;
            break;
          }
          case 0x01f0: objects[dv.getUint16(p, true)] = null; break;
          case 0x0214: st.cy = dv.getInt16(p, true); st.cx = dv.getInt16(p + 2, true); break;
          case 0x0213: {
            var y2 = dv.getInt16(p, true), x2 = dv.getInt16(p + 2, true);
            out.push('<line x1="' + st.cx + '" y1="' + st.cy + '" x2="' + x2 + '" y2="' + y2 + '" fill="none"' + stroke() + '/>');
            st.cx = x2; st.cy = y2;
            break;
          }
          case 0x0325: out.push('<polyline points="' + points(p + 2, dv.getUint16(p, true)) + '" fill="none"' + stroke() + '/>'); break;
          case 0x0324: out.push('<polygon points="' + points(p + 2, dv.getUint16(p, true)) + '"' + fill() + stroke() + '/>'); break;
          case 0x0538: {
            var n = dv.getUint16(p, true);
            var at = p + 2 + n * 2;
            var d = '';
            for (var q = 0; q < n; q++) {
              var c = dv.getUint16(p + 2 + q * 2, true);
              if (c) d += 'M' + points(at, c).replace(/ /g, ' L') + ' Z ';
              at += c * 4;
            }
            out.push('<path d="' + d.trim() + '"' + fill() + stroke() + '/>');
            break;
          }
          case 0x041b: { var r = rectArgs(p); out.push('<rect x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '"' + fill() + stroke() + '/>'); break; }
          case 0x061c: {
            var rr = rectArgs(p + 4);
            out.push('<rect x="' + rr.x + '" y="' + rr.y + '" width="' + rr.w + '" height="' + rr.h + '" rx="' + Math.abs(dv.getInt16(p + 2, true)) / 2 + '" ry="' + Math.abs(dv.getInt16(p, true)) / 2 + '"' + fill() + stroke() + '/>');
            break;
          }
          case 0x0418: { var e = rectArgs(p); out.push('<ellipse cx="' + num(e.x + e.w / 2) + '" cy="' + num(e.y + e.h / 2) + '" rx="' + num(e.w / 2) + '" ry="' + num(e.h / 2) + '"' + fill() + stroke() + '/>'); break; }
          case 0x0817: { var a = arcPath('arc', p); if (a) out.push('<path d="' + a + '" fill="none"' + stroke() + '/>'); break; }
          case 0x081a: { var pie = arcPath('pie', p); if (pie) out.push('<path d="' + pie + '"' + fill() + stroke() + '/>'); break; }
          case 0x0830: { var ch = arcPath('chord', p); if (ch) out.push('<path d="' + ch + '"' + fill() + stroke() + '/>'); break; }
          case 0x0521: {
            var len = dv.getUint16(p, true);
            var tp = p + 2 + len + (len & 1);
            text(dv.getInt16(tp + 2, true), dv.getInt16(tp, true), b.subarray(p + 2, p + 2 + len));
            break;
          }
          case 0x0a32: {
            var ty = dv.getInt16(p, true), tx = dv.getInt16(p + 2, true), tl = dv.getUint16(p + 4, true), opts = dv.getUint16(p + 6, true);
            var sp = p + 8 + (opts & 0x6 ? 8 : 0);
            text(tx, ty, b.subarray(sp, Math.min(end, sp + tl)));
            break;
          }
          case 0x0f43: case 0x0b41: case 0x0940: {
            var rop = dv.getUint32(p, true);
            var dest;
            var dibAt;
            if (fn === 0x0f43) { dest = { h: dv.getInt16(p + 14, true), w: dv.getInt16(p + 16, true), y: dv.getInt16(p + 18, true), x: dv.getInt16(p + 20, true) }; dibAt = p + 22; }
            else if (fn === 0x0b41) { dest = { h: dv.getInt16(p + 12, true), w: dv.getInt16(p + 14, true), y: dv.getInt16(p + 16, true), x: dv.getInt16(p + 18, true) }; dibAt = p + 20; }
            else { dest = { h: dv.getInt16(p + 10, true), w: dv.getInt16(p + 12, true), y: dv.getInt16(p + 14, true), x: dv.getInt16(p + 16, true) }; dibAt = p + 18; }
            // Masks drawn with SRCAND make transparent clip art; drawn as they are they'd be black boxes, so skip them.
            if (rop !== 0x008800c6 && dibAt < end) image(dibAt, end, dest);
            break;
          }
          default: break;
        }
      } catch (err) {
        break; // a broken record: keep what's drawn so far
      }
      pos = end;
    }

    if (!out.length) return null;
    var vx, vy, vw, vh, sx = 1, sy = 1;
    if (win && win.ex && win.ey) {
      sx = win.ex < 0 ? -1 : 1;
      sy = win.ey < 0 ? -1 : 1;
      vw = Math.abs(win.ex); vh = Math.abs(win.ey);
      vx = 0; vy = 0;
      var g = '<g transform="matrix(' + sx + ' 0 0 ' + sy + ' ' + (-(win.ox || 0) * sx) + ' ' + (-(win.oy || 0) * sy) + ')">';
      out.unshift(g);
      out.push('</g>');
    } else if (box && box.w && box.h) {
      vx = box.x; vy = box.y; vw = box.w; vh = box.h;
    } else {
      return null;
    }
    var aspect = vw / vh;
    var width = 600, height = Math.round(600 / aspect);
    if (height > 600) { height = 600; width = Math.round(600 * aspect); }
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vx + ' ' + vy + ' ' + vw + ' ' + vh + '" width="' + width + '" height="' + height + '">' + out.join('') + '</svg>';
    return { svg: svg, width: width, height: height };
  }

  return { toSvg: toSvg };
});
