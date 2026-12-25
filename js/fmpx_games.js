/* Games panel loader. Contains no game content: only the mechanics of putting a page in an iframe.
   plain mode : iframe src = a normal URL.
   locked mode: the caller hands over the already-decrypted pack (ArrayBuffer). Every file in it is turned
                into a blob URL; the iframe document is built from a string, and image / script src
                assignments inside it are mapped to those blob URLs. Nothing is written to any storage. */
(function () {
  'use strict';

  var MIME = { png: 'image/png', js: 'text/javascript', json: 'application/json' };

  function frame() {
    var f = document.createElement('iframe');
    f.className = 'fmpx-gframe';
    f.setAttribute('title', 'games');
    f.setAttribute('scrolling', 'no');
    f.setAttribute('allowtransparency', 'false');
    return f;
  }

  /* pack layout: 4 bytes big-endian header length, header JSON {files: {path: [offset, length]}}, data */
  function parsePack(buf) {
    var dv = new DataView(buf);
    var hl = dv.getUint32(0, false);
    var hdr = JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(buf, 4, hl)));
    var base = 4 + hl;
    var map = {};
    Object.keys(hdr.files).forEach(function (p) {
      var e = hdr.files[p];
      var ext = p.slice(p.lastIndexOf('.') + 1).toLowerCase();
      map[p] = URL.createObjectURL(new Blob([new Uint8Array(buf, base + e[0], e[1])], { type: MIME[ext] || 'application/octet-stream' }));
    });
    return { map: map, entry: hdr.entry };
  }

  function docFor(map, entry) {
    /* the inline script patches src setters of images and scripts so relative paths hit the blob map */
    var patch = '(function(){var M=' + JSON.stringify(map).replace(/</g, '\\u003c') + ';'
      + 'function pat(P){var d=Object.getOwnPropertyDescriptor(P,"src");'
      + 'Object.defineProperty(P,"src",{configurable:true,enumerable:d.enumerable,get:d.get,'
      + 'set:function(v){var k=String(v).split("?")[0];d.set.call(this,Object.prototype.hasOwnProperty.call(M,k)?M[k]:v);}});}'
      + 'pat(HTMLImageElement.prototype);pat(HTMLScriptElement.prototype);})();';
    var scripts = entry.scripts.map(function (p) {
      return '<script src="' + map[p] + '"><\/script>';
    }).join('');
    return '<!doctype html><html><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">'
      + '<style>html,body{margin:0;height:100%;background:#14121E;overflow:hidden}'
      + 'body{display:flex;align-items:center;justify-content:center}'
      + 'canvas{display:block;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;image-rendering:auto}</style>'
      + '</head><body><canvas id="g" width="270" height="480"></canvas>'
      + '<script>' + patch + '<\/script>' + scripts + '</body></html>';
  }

  /* box: container element. opts.src: plain URL.  opts.load: function returning a Promise of the decrypted pack. */
  function mount(box, opts) {
    var f = frame();
    box.appendChild(f);
    if (opts.src) {
      f.src = opts.src;
      return Promise.resolve(f);
    }
    return opts.load().then(function (buf) {
      var p = parsePack(buf);
      f.srcdoc = docFor(p.map, p.entry);
      return f;
    }).catch(function (err) {
      /* load failed: take the empty frame away so the next try does not leave a second one */
      if (f.parentNode) {
        f.parentNode.removeChild(f);
      }
      throw err;
    });
  }

  window.FMPX_GAMES = { mount: mount };
})();
