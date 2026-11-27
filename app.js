/* Done With Publisher: the page. Reads the .pub files you choose, shows what's
   in them, and builds the downloads, all inside this browser tab. */
(function () {
  'use strict';
  var core = window.DWP.core;
  var zip = window.DWP.zip;
  var wmf = window.DWP.wmf;
  var $ = function (id) { return document.getElementById(id); };
  var done = []; // { fileName, result }
  var urls = [];

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function say(text, isError) {
    var s = $('status');
    s.textContent = text;
    s.classList.toggle('error', !!isError);
  }
  function blobUrl(bytes, type) {
    var u = URL.createObjectURL(new Blob([bytes], { type: type }));
    urls.push(u);
    return u;
  }
  function download(bytes, name, type) {
    var a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type: type })), download: name });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
  }

  // Browsers undo zlib compression with DecompressionStream.
  async function inflate(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function card(fileName, result) {
    var name = core.baseName(fileName);
    var facts = [plural(result.words, 'word'), plural(result.pictures.length, 'picture')].join(', ');
    var empty = !result.words && !result.pictures.length;

    var docx = el('button', { type: 'button', class: 'button', text: 'Download Word file' });
    docx.addEventListener('click', function () {
      download(core.makeDocx(name, result, zip), name + '.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    });
    var all = el('button', { type: 'button', class: 'button button-quiet', text: 'Download everything (.zip)' });
    all.addEventListener('click', function () { download(core.makeBundle(fileName, result, zip), name + '.zip', 'application/zip'); });
    var copy = el('button', { type: 'button', class: 'button button-quiet', text: 'Copy the words' });
    copy.addEventListener('click', function () {
      var text = result.paragraphs.join('\n');
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('no clipboard')))
        .then(function () { copy.textContent = 'Copied'; setTimeout(function () { copy.textContent = 'Copy the words'; }, 2500); })
        .catch(function () { say("Your browser didn't let this page copy. Open the words below and copy them yourself.", true); });
    });
    if (!result.words) copy.hidden = true;

    var thumbs = el('ul', { class: 'thumbs', 'aria-label': 'Pictures' });
    result.pictures.forEach(function (p, i) {
      var label = 'Picture ' + (i + 1);
      if (p.svg) {
        thumbs.appendChild(el('li', null, [el('img', { src: blobUrl(p.svg, 'image/svg+xml'), alt: label + ' (a drawing)', loading: 'lazy' })]));
      } else if (p.shows) {
        thumbs.appendChild(el('li', null, [el('img', { src: blobUrl(p.data, p.mime), alt: label, loading: 'lazy' })]));
      } else {
        thumbs.appendChild(el('li', null, [el('div', { class: 'drawing' }, [
          el('strong', { text: label }),
          document.createTextNode(p.type === 'wmf' || p.type === 'emf' ? 'A drawing. It shows in the Word file.' : 'Shows in the Word file.'),
        ])]));
      }
    });

    var words = el('div', { class: 'words' });
    result.paragraphs.forEach(function (p) { words.appendChild(el('p', { text: p })); });
    var details = el('details', { class: 'words-box' }, [el('summary', { text: 'See the words' }), words]);

    var article = el('article', { class: 'proof' }, [
      el('h2', { text: fileName }),
      el('p', { class: 'facts', text: empty ? "We couldn't find any words or pictures in this file." : facts }),
      empty ? null : el('div', { class: 'actions' }, [docx, all, copy]),
      result.pictures.length ? thumbs : null,
      result.words ? details : null,
    ]);
    return article;
  }

  function failed(fileName, message) {
    return el('article', { class: 'proof failed' }, [
      el('h2', { text: fileName }),
      el('p', { class: 'facts', text: message }),
    ]);
  }

  async function open(files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var ok = 0;
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      say('Opening ' + f.name + (list.length > 1 ? ' (' + (i + 1) + ' of ' + list.length + ')' : '') + '…');
      try {
        if (!/\.pub$/i.test(f.name)) throw Object.assign(new Error("This isn't a .pub file."), { code: 'not-pub' });
        var result = await core.readPublisher(new Uint8Array(await f.arrayBuffer()), inflate, { toSvg: wmf.toSvg });
        if (result.words || result.pictures.length) done.push({ fileName: f.name, result: result });
        $('results').appendChild(card(f.name, result));
        ok++;
      } catch (e) {
        var message = e && e.code ? e.message : "Something went wrong reading this file. It may be damaged.";
        $('results').appendChild(failed(f.name, message));
      }
    }
    say(ok === list.length
      ? (list.length === 1 ? 'Done. Your file is below.' : 'Done. All ' + list.length + ' files are below.')
      : ok + ' of ' + list.length + ' files opened. The others are marked below.', ok < list.length);
    $('all').hidden = !done.length;
    $('download-all').hidden = done.length < 2;
  }

  function reset() {
    done = [];
    urls.forEach(function (u) { URL.revokeObjectURL(u); });
    urls = [];
    $('results').textContent = '';
    $('all').hidden = true;
    $('files').value = '';
    say('');
  }

  document.addEventListener('DOMContentLoaded', function () {
    var drop = $('drop');
    var input = $('files');
    input.addEventListener('change', function () { open(input.files).finally(function () { input.value = ''; }); });
    ['dragenter', 'dragover'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove('over'); });
    });
    drop.addEventListener('drop', function (e) { open(e.dataTransfer && e.dataTransfer.files); });
    // Dropping a file anywhere else on the page shouldn't open it in the tab instead.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
    $('download-all').addEventListener('click', function () {
      download(core.makeBundles(done, zip), 'Publisher files.zip', 'application/zip');
    });
    $('clear').addEventListener('click', reset);
    if (typeof DecompressionStream === 'undefined') {
      say('This browser is too old for this page. Please try a newer Chrome, Edge, Firefox or Safari.', true);
    }
  });
})();
