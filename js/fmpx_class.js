/* Class mode: pick films into a menu, play them from a wall of big buttons, share the menu as a link or QR code.
   js/fmpx.js calls window.FMPX_CLASS(api) once after unlocking; without this file the site works as before.
   No readable text and no web address in here: both come from the locked data (data.menu).
   Films are always loaded and played by the site's own player (api.select); nothing is fetched here. */
(function () {
  'use strict';

  var STORE = 'fmpx-menu-v1';
  var DONE = 'fmpx-menu-done-v1';
  var NAME_MAX = 20;

  /* ---------------- plain logic, no page needed (also used by the unit tests) ---------------- */
  var core = {
    ID: /^\d+-\d+$/,

    cleanName: function (s) {
      return Array.from(String(s === null || s === undefined ? '' : s))
        .filter(function (c) { return !/^[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]$/.test(c); })
        .slice(0, NAME_MAX).join('').trim();
    },

    uniq: function (ids) {
      return ids.filter(function (id, i) { return core.ID.test(id) && ids.indexOf(id) === i; });
    },

    /* whatever was stored (or damaged) -> a usable list of menus. defName(n) gives the default name */
    clean: function (raw, defName) {
      var s = null;
      try {
        s = JSON.parse(raw);
      } catch (e) {
        s = null;
      }
      var seen = {};
      var menus = (s && Array.isArray(s.menus) ? s.menus : []).filter(function (m) {
        var ok = m && typeof m.id === 'number' && m.id > 0 && m.id % 1 === 0 && !seen[m.id] && Array.isArray(m.items);
        if (ok) {
          seen[m.id] = true;
        }
        return ok;
      }).map(function (m) {
        var o = { id: m.id, name: core.cleanName(m.name) || defName(m.id), items: core.uniq(m.items) };
        if (typeof m.src === 'string') {
          o.src = m.src;
        }
        return o;
      });
      if (!menus.length) {
        menus = [{ id: 1, name: defName(1), items: [] }];
      }
      var cur = s && menus.some(function (m) { return m.id === s.cur; }) ? s.cur : menus[0].id;
      return { v: 1, cur: cur, menus: menus };
    },

    current: function (S) {
      return S.menus.filter(function (m) { return m.id === S.cur; })[0] || S.menus[0];
    },

    /* the ids that still exist on the site; everything shown and counted uses this */
    live: function (m, known) {
      return m.items.filter(known);
    },

    add: function (S, name, items, defName) {
      var id = 1 + Math.max.apply(null, [0].concat(S.menus.map(function (m) { return m.id; })));
      var m = { id: id, name: core.cleanName(name) || defName(id), items: items || [] };
      S.menus.push(m);
      S.cur = id;
      return m;
    },

    /* the only menu left is emptied instead */
    remove: function (S, id, defName) {
      S.menus = S.menus.filter(function (m) { return m.id !== id; });
      if (!S.menus.length) {
        S.menus = [{ id: 1, name: defName(1), items: [] }];
      }
      if (S.cur === id) {
        S.cur = S.menus[0].id;
      }
    },

    move: function (ids, a, b) {
      var out = ids.slice();
      out.splice(b, 0, out.splice(a, 1)[0]);
      return out;
    },

    /* chat apps may cut punctuation at the end of a link, so those are escaped too */
    link: function (ids, name) {
      return '#m=' + ids.join('.') + '&n=' + encodeURIComponent(core.cleanName(name)).replace(/[!'()*~.]/g, function (c) {
        return '%' + c.charCodeAt(0).toString(16).toUpperCase();
      });
    },

    /* a link -> {ids, name, src}; null when it is not a menu link */
    parse: function (hash) {
      var h = /^#m=([\d.\-]+)(?:&n=([^&#]*))?/.exec(hash || '');
      if (!h) {
        return null;
      }
      var name = '';
      try {
        name = core.cleanName(decodeURIComponent(h[2] || ''));
      } catch (e) {
        name = '';
      }
      return { ids: core.uniq(h[1].split('.')), name: name, src: h[0].slice(1) };
    },

    /* put a received menu into S, never twice; true when it was added */
    receive: function (S, got, known, defName) {
      var ids = got.ids.filter(known);
      var hit = S.menus.filter(function (m) { return m.src === got.src && m.items.length; })[0] ||
        S.menus.filter(function (m) { return got.name && m.name === got.name && core.live(m, known).join() === ids.join(); })[0];
      if (hit) {
        S.cur = hit.id;
        return false;
      }
      if (S.menus.length === 1 && !S.menus[0].items.length) {
        S.menus = [];
      }
      var used = function (n) { return S.menus.some(function (m) { return m.name === n; }); };
      var name = got.name;
      for (var k = 2; name && used(name); k++) {
        name = Array.from(got.name).slice(0, NAME_MAX - 1 - String(k).length).join('') + ' ' + k;
      }
      var m = core.add(S, name, ids, defName);
      m.src = got.src;
      return true;
    }
  };

  /* ---------------- the page part ---------------- */
  function start(api) {
    var el = api.el;
    var st = api.st;
    var ui = api.ui;
    var films = api.films;
    var MENU = api.data().menu;
    var FONT = MENU.font;
    var C = { text: '#D4CEC7', dim: '#8B8378', green: '#6EC95C', red: '#E85C4C' };

    var S = null;             /* the saved menus */
    var memOnly = false;      /* saving failed: keep what is on this page */
    var doneMem = {};
    var view = 'site';        /* site, pick, edit, wall */
    var playing = -1;         /* which one of the menu is open in the player */
    var cursor = 0;           /* yellow frame on the wall */
    var toNext = false;       /* on the way back to the wall: move the frame on */
    var hush = 0;             /* this download must not start playing by itself */
    var note = null;          /* function that returns the nodes for the bottom line */
    var backTimer = 0;
    var digits = '';
    var digitTimer = 0;
    var sizeKey = '';
    var pickTop = 0;
    var siteTop = 0;
    var siteLevel = null;
    var inFull = false;
    var ready = false;
    var queued = null;
    var bar, wall, side, backText, box = null;
    var bodyEl = null, tiles = [], P = null, cancelDrag = null, dirty = false;

    /* ---- words ---- */
    function w(key, vars) {
      return String(MENU.words[key] || '').replace(/\{(\w)\}/g, function (all, k) {
        return vars && vars[k] !== undefined ? String(vars[k]) : all;
      });
    }
    function defName(n) { return w('defname', { n: n }); }

    /* ---- saving ---- */
    function load() {
      if (S && memOnly) {
        return;
      }
      var raw = null;
      try {
        raw = localStorage.getItem(STORE);
      } catch (e) {
        memOnly = true;
      }
      if (!S || raw) {
        S = core.clean(raw, defName);
      }
    }
    function save() {
      try {
        localStorage.setItem(STORE, JSON.stringify(S));
        memOnly = false;
      } catch (e) {
        memOnly = true;
      }
    }
    /* read the saved menus again, but stay on the menu this page is showing */
    function reread() {
      var id = S.cur;
      load();
      if (S.menus.some(function (m) { return m.id === id; })) {
        S.cur = id;
      }
    }
    /* another tab or window saved something: take it over before this page saves, or it would be lost */
    function synced() {
      if (!S || memOnly || view === 'site') {
        return;   /* enter() reads them anyway */
      }
      var old = S;
      var was = JSON.stringify(menu());
      var at = ids()[playing >= 0 ? playing : cursor];
      reread();
      if (JSON.stringify(S.menus) === JSON.stringify(old.menus)) {
        return;
      }
      var same = JSON.stringify(menu()) === was;
      var i = ids().indexOf(at);
      if (playing >= 0) {
        if (i < 0) {
          S = old;   /* the film on screen was taken out: let it play on, back() reads again */
        } else if (!same) {
          playing = cursor = i;
          dress(i);
          api.layout();
          if (!st.ended) {
            api.refresh();
          }
        }
        return;
      }
      if (box && box.again) {
        box.again();
      }
      if (same) {
        return;
      }
      if (box && !box.again) {
        closeBox();
      }
      note = null;
      if (i >= 0) {
        cursor = i;
      }
      if (view === 'pick') {
        drawPick(true);
      } else if (typing() && !cancelDrag) {
        dirty = true;
      } else {
        drawWall();
      }
    }
    function known(id) { return !!films[id]; }
    function menu() { return core.current(S); }
    function ids() { return core.live(menu(), known); }
    function list() { return ids().map(function (id) { return films[id]; }); }
    function change(newIds) {
      menu().items = newIds;
      save();
    }
    function doneAll() {
      try {
        var d = JSON.parse(sessionStorage.getItem(DONE));
        return d && typeof d === 'object' ? d : doneMem;
      } catch (e) {
        return doneMem;
      }
    }
    function doneOf() {
      var d = doneAll()[S.cur];
      return Array.isArray(d) ? d : [];
    }
    function saveDone(arr) {
      doneMem = doneAll();
      doneMem[S.cur] = arr;
      try {
        sessionStorage.setItem(DONE, JSON.stringify(doneMem));
      } catch (e) {
        /* stays in doneMem */
      }
    }
    function isDone(f) { return doneOf().indexOf(f.id) >= 0; }

    /* the address keeps a received link until another menu or the normal site is opened */
    function clearHash() {
      if (/^#m=/.test(location.hash)) {
        try {
          history.replaceState(null, '', location.pathname + location.search);
        } catch (e) {
          /* harmless */
        }
      }
    }

    /* ---- pixel text drawn on the spot, same look as the site's ready-made text pictures ---- */
    var cache = {};
    var cacheN = 0;
    var pen = document.createElement('canvas').getContext('2d');
    var charAt = {};
    var DEVICE = 'px "PingFang TC","Microsoft JhengHei",sans-serif';
    var NO_START = '\uff0c\u3001\u3002\uff1a\uff1b\uff01\uff1f\uff09\u300d';

    function loadFont(cb) {
      var keys = FONT && FONT.sizes ? Object.keys(FONT.sizes) : [];
      var left = keys.length;
      if (!left) {
        cb();
        return;
      }
      Array.from(FONT.chars).forEach(function (c, i) { charAt[c] = i; });
      keys.forEach(function (k) {
        var im = new Image();
        im.onload = im.onerror = function (ev) {
          FONT.sizes[k].im = ev.type === 'load' ? im : null;
          left--;
          if (!left) {
            cb();
          }
        };
        im.src = FONT.sizes[k].png;
      });
    }

    /* o: size 12, 13, 14 or 16; color; w = widest line in pixels (1 pixel = U css px); lines = at most; mul */
    function T(s, o) {
      o = o || {};
      s = String(s);
      var sz = o.size || 13;
      var maxW = o.w ? Math.max(o.w, 2 * sz) : 0;
      var key = [s, sz, o.color, maxW, o.lines].join('|');
      if (!cache[key]) {
        if (cacheN > 1500) {
          cache = {};
          cacheN = 0;
        }
        cacheN++;
        cache[key] = drawText(s, sz, o.color || C.text, maxW, o.lines);
      }
      var c = cache[key];
      var u = api.u() * (o.mul || 1);
      var im = el('img', 'fmpx-t', { draggable: 'false' });
      im.src = c.src;
      im.alt = s;
      im.pw = c.w * u;
      im.ph = c.h * u;
      im.style.width = im.pw + 'px';
      im.style.height = im.ph + 'px';
      return im;
    }

    function drawText(s, sz, color, maxW, maxLines) {
      var F = FONT && FONT.sizes && FONT.sizes[sz];
      if (F && !F.im) {
        F = null;
      }
      function at(ch) { return F && charAt.hasOwnProperty(ch) ? charAt[ch] : -1; }
      function adv(ch) {
        if (/^[\u200b-\u200f\u2060\ufe00-\ufe0f]$/.test(ch)) {
          return 0;
        }
        if (at(ch) >= 0) {
          return F.adv[at(ch)];
        }
        pen.font = sz + DEVICE;
        return Math.ceil(pen.measureText(ch).width);
      }
      function len(l) { return l.reduce(function (t, ch) { return t + adv(ch); }, 0); }
      var rows = [[]];
      Array.from(s).forEach(function (ch) {
        var last = rows[rows.length - 1];
        if (maxW && last.length && len(last) + adv(ch) > maxW && NO_START.indexOf(ch) < 0) {
          rows.push([ch]);
        } else {
          last.push(ch);
        }
      });
      if (maxLines && rows.length > maxLines) {
        rows = rows.slice(0, maxLines);
        rows[maxLines - 1].splice(-1, 1, '\u2026');
      }
      var lh = sz + 2;
      var W = Math.ceil(Math.max.apply(null, rows.map(len))) + 6;
      var H = lh * rows.length + 6;
      var cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      var g = cv.getContext('2d', { willReadFrequently: true });
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = '#fff';
      g.font = sz + DEVICE;
      rows.forEach(function (l, n) {
        var x = 1;
        l.forEach(function (ch) {
          var q = at(ch);
          if (q >= 0) {
            g.drawImage(F.im, q % FONT.n * F.cw, Math.floor(q / FONT.n) * F.ch, F.cw, F.ch, Math.round(x), n * lh, F.cw, F.ch);
          } else if (adv(ch)) {
            g.fillText(ch, Math.round(x) + 1, n * lh + sz);
          }
          x += adv(ch);
        });
      });
      /* keep only the bright dots, add a dark outline of one pixel, cut the empty border off */
      var d = g.getImageData(0, 0, W, H);
      var p = d.data;
      var on = [];
      var i, x, y, dx, dy;
      for (i = 0; i < W * H; i++) {
        on[i] = p[i * 4 + 3] > 110 && Math.max(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]) > 110;
      }
      var rgb = [1, 3, 5].map(function (n) { return parseInt(color.substr(n, 2), 16); });
      var x0 = W, x1 = 0, y0 = H, y1 = 0;
      for (y = 0; y < H; y++) {
        for (x = 0; x < W; x++) {
          i = y * W + x;
          var near = false;
          for (dy = -1; dy <= 1; dy++) {
            for (dx = -1; dx <= 1; dx++) {
              if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H && on[i + dy * W + dx]) {
                near = true;
              }
            }
          }
          var c = on[i] ? rgb : [13, 10, 21];
          p[i * 4] = c[0];
          p[i * 4 + 1] = c[1];
          p[i * 4 + 2] = c[2];
          p[i * 4 + 3] = near ? 255 : 0;
          if (near) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
          }
        }
      }
      if (x1 < x0) {
        x0 = x1 = y0 = y1 = 0;
      }
      cv.width = x1 - x0 + 1;
      cv.height = y1 - y0 + 1;
      g.putImageData(d, -x0, -y0);
      return { src: cv.toDataURL(), w: cv.width, h: cv.height };
    }

    function btn(kids, fn, cls, label) {
      var b = el('button', 'fmpx-btn fmpx-px ' + (cls || ''), { type: 'button' });
      [].concat(kids).forEach(function (k, i) {
        if (i) {
          k.style.marginLeft = 2 * api.u() + 'px';
        }
        b.appendChild(k);
      });
      if (label) {
        b.setAttribute('aria-label', label);
      }
      if (fn) {
        b.addEventListener('click', fn);
      }
      return b;
    }
    function dim(s, width, lines) { return T(s, { size: 12, color: C.dim, w: width, lines: lines }); }
    function clear(n) {
      while (n.firstChild) {
        n.removeChild(n.firstChild);
      }
      return n;
    }
    function sum(fs) {
      var t = fs.reduce(function (a, f) { return a + (f.sec || 0); }, 0);
      return w('sum', { n: fs.length, m: fs.length ? Math.max(1, Math.round(t / 60)) : 0 });
    }
    function isLand() { return window.innerWidth > window.innerHeight; }
    /* room for text across the screen, in pixels of the pixel font */
    function across(less) { return Math.floor(window.innerWidth / api.u()) - less; }

    /* ---------------- picking: the site's own cards, each with one button under it ---------------- */
    function eachCell(fn) {
      Array.from(ui.select.querySelectorAll('.fmpx-m-cell')).forEach(fn);
    }
    function wrapCards() {
      Array.from(ui.select.querySelectorAll('button.fmpx-card')).forEach(function (card) {
        var cell = el('div', 'fmpx-m-cell');
        card.parentNode.insertBefore(cell, card);
        cell.appendChild(card);
      });
    }
    function unwrapCards() {
      eachCell(function (cell) {
        cell.parentNode.insertBefore(cell.firstChild, cell);
        cell.parentNode.removeChild(cell);
      });
    }
    function drawPick(force) {
      var now = ids();
      eachCell(function (cell) {
        var id = cell.firstChild.getAttribute('data-ep');
        var n = now.indexOf(id);
        if (cell.children[1] && cell.at === n && !force) {
          return;
        }
        var had = cell.children[1] && cell.children[1] === document.activeElement;
        if (cell.children[1]) {
          cell.removeChild(cell.children[1]);
        }
        cell.at = n;
        var label = w(n < 0 ? 'a_add' : 'a_out', { t: films[id].title });
        cell.appendChild(btn(n < 0 ? T(w('join')) : T(w('nth', { n: n + 1 }), { color: C.green }), function () {
          var a = ids();
          var k = a.indexOf(id);
          if (k < 0) {
            a.push(id);
          } else {
            a.splice(k, 1);
          }
          change(a);
          drawPick();
        }, n < 0 ? 'fmpx-m-plus' : 'fmpx-m-in', label));
        if (had) {
          cell.children[1].focus();
        }
      });
      clear(bar);
      bar.appendChild(el('div', '', null, T(now.length ? sum(list()) : w('pick1')), dim(w(now.length ? 'again_out' : 'pick2'))));
      bar.appendChild(btn(T(w('done'), { size: 14 }), function () { go('edit'); }, 'fmpx-m-ok'));
    }

    /* ---------------- the wall: for class (wall) and for arranging (edit) ---------------- */
    /* the same grid as the film list (.fmpx-levels, .fmpx-grid and .fmpx-card in fmpx.css): cards of 80 x 142,
       7 between them, 8 + 5 at the sides; as many in a row as fit, the rest scrolls */
    function plan(n, W) {
      var u = api.u();
      var g = 7 * u;
      var pad = 6 * u;
      var tw = 80 * u;
      var th = 142 * u;
      var c = Math.max(1, Math.floor((W - 26 * u + g) / (tw + g)));
      return {
        c: c, tw: tw, th: th,
        h: 2 * pad + Math.max(1, Math.ceil(n / c)) * (th + g) - g,
        at: function (i) {
          return [13 * u + (i % c) * (tw + g), pad + Math.floor(i / c) * (th + g)];
        }
      };
    }
    function put(t, i) {
      var q = P.at(i);
      t.style.left = q[0] + 'px';
      t.style.top = q[1] + 'px';
      t.style.width = P.tw + 'px';
      t.style.height = P.th + 'px';
    }
    function tile(f, i, edit) {
      var done = !edit && isDone(f);
      var num = T(i + 1, { size: 16 });
      num.classList.add('fmpx-m-num');
      var title = api.timg(f.text.title, 1, '');
      title.classList.add('fmpx-m-title');
      var bot = el('div', 'fmpx-card-bot');
      f.text.sec.forEach(function (k) { bot.appendChild(api.timg(k, 1, '')); });
      var at = { 'data-id': f.id };
      if (!edit) {
        at.type = 'button';
        at['aria-label'] = w('nth', { n: i + 1 }) + ' ' + f.title;
      }
      var pic = el('img', 'fmpx-thumb', { alt: '', draggable: 'false' });
      api.thumb(pic, f, bodyEl);
      var t = el(edit ? 'div' : 'button', 'fmpx-card fmpx-m-tile fmpx-px' + (done ? ' fmpx-m-done' : ''), at,
        pic,
        el('div', 'fmpx-card-top', null,
          el('div', 'fmpx-m-line', null, num, done ? T(w('played'), { size: 12, color: C.green }) : null), title),
        bot);
      put(t, i);
      return t;
    }

    function drawWall() {
      if (cancelDrag) {
        cancelDrag();
      }
      dirty = false;
      var edit = view === 'edit';
      var fs = list();
      var m = menu();
      var land = isLand();
      var oldTop = bodyEl ? bodyEl.scrollTop : 0;
      clear(wall);
      wall.classList.toggle('fmpx-m-edit', edit);
      tiles = [];
      var head = el('header', 'fmpx-m-head');
      var name = el('div', 'fmpx-m-name');
      var foot = el('footer', 'fmpx-m-foot');
      bodyEl = el('div', 'fmpx-m-body');
      head.appendChild(btn([api.timg('icon_left', 1, ''), T(w('home'))], function () { go('site'); }, 'fmpx-m-home'));
      if (edit) {
        var inp = el('input', '', { type: 'text', maxlength: String(NAME_MAX), 'aria-label': w('name'), placeholder: w('name') });
        inp.value = m.name;
        inp.addEventListener('input', function () {
          if (menu().id === m.id) {   /* not when it was deleted in another tab meanwhile */
            menu().name = core.cleanName(inp.value) || defName(m.id);
            save();
          }
        });
        inp.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' && !ev.isComposing) {
            inp.blur();
          }
        });
        /* the screen changed while typing: draw again once he is done (late enough not to eat a tap on a button) */
        inp.addEventListener('blur', function () {
          setTimeout(function () {
            if (dirty && (view === 'edit') && !typing() && !cancelDrag) {
              drawWall();
            }
          }, 350);
        });
        name.appendChild(inp);
      } else {
        name.appendChild(T(m.name, {
          size: 16, mul: land && window.innerWidth >= 1200 && Array.from(m.name).length < 9 ? 2 : 1,
          w: land ? across(300) : across(16), lines: 2
        }));
      }
      name.appendChild(T(sum(fs), { color: C.dim }));
      head.appendChild(name);
      head.appendChild(btn(T(w('switch')), menusBox, 'fmpx-m-switch'));
      if (edit) {
        var go1 = btn(T(w('start'), { size: 14 }), function () {
          note = null;
          cursor = 0;
          full();
          go('wall');
        }, 'fmpx-m-start');
        go1.disabled = !fs.length;
        head.appendChild(go1);
      } else {
        head.appendChild(btn(T(w('arrange')), function () { go('edit'); }, 'fmpx-m-toedit'));
      }
      var sh = btn(T(w('share'), { size: 14 }), shareBox, 'fmpx-m-sharebtn');
      sh.disabled = !fs.length;
      head.appendChild(sh);

      /* bottom line: what just happened, or how to use it */
      var lost = m.items.length - fs.length;
      if (note) {
        note().forEach(function (n) { foot.appendChild(n); });
      } else if (edit) {
        foot.appendChild(dim(w(fs.length > 1 ? 'tip_drag' : 'tip_empty'), across(16)));
      } else if (land) {
        foot.appendChild(dim(w('tip_wall'), across(16)));
      }
      if (lost > 0) {
        foot.appendChild(T(w('lost', { n: lost }), { size: 12, color: C.green, w: across(16) }));
      }
      if (!edit && fs.some(isDone)) {
        foot.appendChild(btn(T(w('bright')), function () {
          saveDone([]);
          cursor = 0;
          note = null;
          drawWall();
        }, 'fmpx-m-reset'));
      }
      foot.hidden = !foot.firstChild;
      wall.appendChild(head);
      wall.appendChild(bodyEl);
      wall.appendChild(foot);

      P = plan(fs.length + (edit ? 1 : 0), bodyEl.clientWidth);
      var inner = el('div');
      inner.style.height = P.h + 'px';
      bodyEl.appendChild(inner);
      fs.forEach(function (f, i) {
        var t = tile(f, i, edit);
        tiles.push(t);
        bodyEl.appendChild(t);
        if (edit) {
          tools(t, f, i);
        } else {
          t.addEventListener('click', function () { play(i); });
          t.addEventListener('focus', function () {
            cursor = i;
            mark();
          });
        }
      });
      if (edit) {
        var add = el('button', 'fmpx-card fmpx-m-tile fmpx-m-add fmpx-px', { type: 'button' }, T(w('addfilm'), { size: 16 }));
        add.addEventListener('click', function () { go('pick'); });
        put(add, fs.length);
        bodyEl.appendChild(add);
      }
      bodyEl.scrollTop = oldTop;
      if (!edit) {
        mark();
      }
    }
    function mark() {
      cursor = Math.max(0, Math.min(cursor, tiles.length - 1));
      tiles.forEach(function (t, i) { t.classList.toggle('fmpx-m-cur', i === cursor); });
      if (!tiles.length) {
        return;
      }
      var top = P.at(cursor)[1] - 6 * api.u();
      var low = top + P.th + 12 * api.u();
      if (top < bodyEl.scrollTop) {
        bodyEl.scrollTop = top;
      } else if (low > bodyEl.scrollTop + bodyEl.clientHeight) {
        bodyEl.scrollTop = Math.min(top, low - bodyEl.clientHeight);   /* a card taller than the screen: show its top */
      }
    }
    function typing() {
      var a = document.activeElement;
      return !!a && a.tagName === 'INPUT' && wall.contains(a);
    }

    /* ---- arranging: take out, drag ---- */
    function tools(t, f, i) {
      var x = btn(T(w('x'), { size: 16 }), function () {
        change(ids().filter(function (id) { return id !== f.id; }));
        note = function () {
          return [T(w('removed', { t: f.title }), { size: 12, w: across(76), lines: 1 }), btn(T(w('undo')), function () {
            var b = ids();
            b.splice(i, 0, f.id);
            change(core.uniq(b));
            note = null;
            drawWall();
          }, 'fmpx-m-undo')];
        };
        drawWall();
      }, 'fmpx-m-x', w('a_out', { t: f.title }));
      var g = btn(T(w('grip'), { size: 16 }), null, 'fmpx-m-grip', w('a_grip', { t: f.title }));
      g.addEventListener('keydown', function (ev) {
        var d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
        if (!d) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (i + d < 0 || i + d >= tiles.length) {
          return;
        }
        move(i, i + d);
        var to = wall.querySelectorAll('.fmpx-m-grip')[i + d];
        if (to) {
          to.focus();
        }
      });
      t.appendChild(el('div', 'fmpx-m-tools', null, x, g));
      /* mouse: the whole tile; finger: only the grip, or the wall could not be scrolled */
      t.addEventListener('pointerdown', function (ev) {
        if (cancelDrag || x.contains(ev.target) || ev.button || (ev.pointerType === 'touch' && !g.contains(ev.target))) {
          return;
        }
        ev.preventDefault();
        drag(t, i, ev);
      });
    }
    function move(a, b) {
      /* the numbers count only while the screen shows what is saved (another tab may have changed it) */
      if (a !== b && tiles.map(function (t) { return t.getAttribute('data-id'); }).join() === ids().join()) {
        change(core.move(ids(), a, b));
        note = null;
      }
      drawWall();
    }
    function drag(t, from, e0) {
      var to = from;
      var area = bodyEl.getBoundingClientRect();
      var r = t.getBoundingClientRect();
      var ox = e0.clientX - r.left;
      var oy = e0.clientY - r.top;
      var px = e0.clientX;
      var py = e0.clientY;
      var raf = 0;
      try {
        t.setPointerCapture(e0.pointerId);
      } catch (e) {
        /* works without it as long as the pointer stays inside */
      }
      t.classList.add('fmpx-m-drag');
      function place() {
        if (py < area.top + 50) {
          bodyEl.scrollTop -= 8;
        } else if (py > area.bottom - 50) {
          /* never past the last row: the dragged card itself hangs out below it */
          bodyEl.scrollTop = Math.max(bodyEl.scrollTop, Math.min(bodyEl.scrollTop + 8, P.h - bodyEl.clientHeight));
        }
        var left = px - area.left - ox;
        var top = py - area.top + bodyEl.scrollTop - oy;
        t.style.left = left + 'px';
        t.style.top = top + 'px';
        var best = Infinity;
        tiles.forEach(function (n, k) {
          var q = P.at(k);
          var d = Math.pow(q[0] - left, 2) + Math.pow(q[1] - top, 2);
          if (d < best) {
            best = d;
            to = k;
          }
        });
        core.move(tiles.map(function (n, k) { return k; }), from, to).forEach(function (k, pos) {
          if (k !== from) {
            put(tiles[k], pos);
          }
        });
      }
      function loop() {
        place();
        raf = requestAnimationFrame(loop);
      }
      function mv(ev) {
        if (ev.pointerId === e0.pointerId) {
          px = ev.clientX;
          py = ev.clientY;
        }
      }
      function stop() {
        cancelAnimationFrame(raf);
        cancelDrag = null;
        t.removeEventListener('pointermove', mv);
        t.removeEventListener('pointerup', end);
        t.removeEventListener('pointercancel', end);
      }
      function end(ev) {
        if (ev.pointerId !== e0.pointerId) {
          return;
        }
        if (ev.type === 'pointerup') {
          mv(ev);
          place();
        }
        stop();
        if (ev.type === 'pointerup') {
          move(from, to);
        } else {
          drawWall();
        }
      }
      cancelDrag = stop;
      t.addEventListener('pointermove', mv);
      t.addEventListener('pointerup', end);
      t.addEventListener('pointercancel', end);
      loop();
    }

    /* ---------------- playing: the site's own player ---------------- */
    /* the block under the controls (number, title, what comes next) and the label of the back button */
    function dress(i) {
      var fs = list();
      var land = isLand();
      var u = api.u();
      /* a landscape film leaves only a narrow column on the right (90, see wideSize in fmpx.js; 6 is for the edge of the letters).
         The buttons above take about 137 of its height (165 with the quiz button); free = lines of 14 that still fit */
      var v = fs[i].versions[0];
      var slim = land && v.w > v.h;
      var free = Math.floor((window.innerHeight / u - (api.hasQuiz(fs[i].id) ? 165 : 137)) / 14);
      var width = slim ? 84 : land ? 190 : across(8);
      var num = T(i + 1, { size: 16, mul: land && !slim ? 2 : 1 });
      undress();
      side.appendChild(el('div', 'fmpx-m-now', null, num,
        T(fs[i].title, { size: slim ? 12 : 16, w: width - Math.ceil(num.pw / u) - 10, lines: slim ? Math.max(1, Math.min(5, free)) : land ? 3 : 1 })));
      /* a phone held sideways has no room for what comes next */
      if (!slim || free >= 10) {
        side.appendChild(dim(fs[i + 1] ? w('next', { t: fs[i + 1].title }) : w('last'), width - 4, slim ? 4 : 2));
      }
      ui.ctrl.appendChild(side);
      backText = T(w('back'));
      ui.back.children[1].hidden = true;
      ui.back.appendChild(backText);
    }
    function undress() {
      clear(side);
      if (side.parentNode) {
        side.parentNode.removeChild(side);
      }
      if (backText) {
        ui.back.removeChild(backText);
        backText = null;
        ui.back.children[1].hidden = false;
      }
    }
    /* the player takes over the page (dress first: the site measures the controls to size the film) */
    function openPlayer(i) {
      stopTimers();
      playing = cursor = i;
      wall.hidden = true;
      api.root().classList.remove('fmpx-m-on');
      dress(i);
    }
    function play(i) {
      var f = list()[i];
      if (!f) {
        return;
      }
      closeBox();
      full();
      note = null;
      toNext = false;
      hush = 0;
      openPlayer(i);
      var v = api.video();
      if (st.cur === f.id && !st.loadFailed && !st.loadingId) {
        try {
          v.currentTime = 0;
        } catch (e) {
          /* not loaded yet: starts at 0 anyway */
        }
      }
      api.select(f.id, { play: true, fresh: true });
    }
    function quizFromWall(i) {
      openPlayer(i);
      toNext = true;
      st.dismissed = false;
      st.open = true;
      api.layout();
      api.openQuiz();
    }
    /* leave the player; js/fmpx.js closes it and then calls back() */
    function leave(next) {
      toNext = next;
      api.close();
    }
    function back() {
      var i = playing;
      var f = list()[i];
      var fin = toNext || st.ended;
      stopTimers();
      toNext = false;
      if (st.loadingId) {
        hush = st.loadingId;
      }
      playing = -1;
      undress();
      api.dropQuiz();
      api.refresh();
      reread();
      var fs = list();
      cursor = i;
      if (fs.indexOf(f) >= 0) {
        cursor = i = fs.indexOf(f);
      } else {
        fin = false;
      }
      if (fin && f) {
        var nx = i + 1;
        while (nx < fs.length && isDone(fs[nx])) {
          nx++;
        }
        if (nx < fs.length) {
          cursor = nx;
        }
        note = function () {
          var a = [T(w('just', { t: f.title }), { size: 12, w: across(16), lines: 1 }),
            btn(T(w('replay')), function () { play(i); }, 'fmpx-m-replay')];
          if (api.hasQuiz(f.id)) {
            a.push(btn(T(w('quiz')), function () { quizFromWall(i); }, 'fmpx-m-quiz'));
          }
          return a;
        };
      }
      show();
    }
    function stopTimers() {
      clearTimeout(backTimer);
      clearTimeout(digitTimer);
      digits = '';
    }

    /* real full screen: only with a mouse (a tablet leaves it with one swipe); phones do not have it */
    function full() {
      var d = document.documentElement;
      if (isLand() && document.fullscreenEnabled && !document.fullscreenElement && window.matchMedia('(pointer: fine)').matches) {
        try {
          d.requestFullscreen().catch(function () { /* not allowed: filling the page is enough */ });
        } catch (e) {
          /* same */
        }
      }
    }

    /* ---------------- small windows ---------------- */
    function closeBox() {
      if (box) {
        box.parentNode.removeChild(box);
        box = null;
      }
    }
    function modal(title, kids) {
      closeBox();
      var col = el('div', 'fmpx-m-col', null, title);
      kids.forEach(function (k) { col.appendChild(k); });
      col.appendChild(btn(T(w('close')), closeBox, 'fmpx-m-close'));
      box = el('div', 'fmpx-m-modal', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title.alt },
        el('div', 'fmpx-m-box fmpx-px', null, col));
      box.addEventListener('click', function (ev) {
        if (ev.target === box) {
          closeBox();
        }
      });
      api.root().appendChild(box);
    }
    function menusBox() {
      var rows = el('div', 'fmpx-m-menus');
      S.menus.forEach(function (m) {
        var n = core.live(m, known).length;
        var b = btn([T(m.name, { w: 110, lines: 1 }), dim(w('count', { n: n }))], function () {
          if (m.id !== S.cur) {
            clearHash();
            S.cur = m.id;
            save();
          }
          cursor = 0;
          note = null;
          closeBox();
          go(n && view === 'wall' ? 'wall' : 'edit');
        });
        b.setAttribute('aria-pressed', String(m.id === S.cur));
        rows.appendChild(b);
      });
      rows.appendChild(btn(T(w('new')), function () {
        clearHash();
        core.add(S, '', [], defName);
        save();
        saveDone([]);
        note = null;
        closeBox();
        go('edit');
      }, 'fmpx-m-new'));
      var sure = false;
      var del = btn(T(w('del', { t: menu().name }), { w: 130, lines: 1, color: C.red }), function () {
        if (!sure) {
          sure = true;
          del.replaceChild(T(w('sure'), { color: C.red }), del.firstChild);
          return;
        }
        clearHash();
        saveDone([]);
        core.remove(S, S.cur, defName);
        save();
        cursor = 0;
        note = null;
        closeBox();
        go(view === 'wall' && list().length ? 'wall' : 'edit');
      }, 'fmpx-m-del');
      modal(T(w('menus'), { size: 16 }), [rows, del]);
      box.again = menusBox;
    }
    function shareBox() {
      var hash = core.link(ids(), menu().name);
      var url = location.href.split('#')[0] + hash;
      var q = window.FMPX_QR ? window.FMPX_QR.make(MENU.site + hash) : null;
      var row = el('div', 'fmpx-m-share');
      if (q) {
        var n = q.length + 8;
        var cv = el('canvas', '', { width: n, height: n, role: 'img', 'aria-label': w('a_qr') });
        var g = cv.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, n, n);
        g.fillStyle = '#000';
        q.forEach(function (r, y) {
          r.forEach(function (on, x) {
            if (on) {
              g.fillRect(x + 4, y + 4, 1, 1);
            }
          });
        });
        cv.style.width = cv.style.height = n * Math.max(3, Math.floor(260 / n)) + 'px';
        row.appendChild(cv);
      }
      var inp = el('input', 'fmpx-m-url', { readonly: '', 'aria-label': w('a_url') });
      inp.value = url;
      var cp = btn(T(w('copy'), { size: 14 }), function () {
        function ok() {
          cp.replaceChild(T(w('copied'), { size: 14, color: C.green }), cp.firstChild);
        }
        function old() {
          inp.focus();
          inp.setSelectionRange(0, url.length);
          if (document.execCommand('copy')) {
            ok();
          }
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(ok, old);
        } else {
          old();
        }
      }, 'fmpx-m-copy');
      var col = el('div', 'fmpx-m-col', null, T(w(q ? 'scan' : 'toolong'), { w: 145 }), inp, cp);
      if (navigator.share) {
        col.appendChild(btn(T(w('sys'), { size: 14 }), function () {
          navigator.share({ title: menu().name, url: url }).catch(function () { /* closed without sending */ });
        }, 'fmpx-m-sys'));
      }
      col.appendChild(dim(w('he'), 145));
      col.appendChild(dim(w('resend'), 145));
      row.appendChild(col);
      modal(T(w('share_t', { t: menu().name }), { size: 16, w: 160, lines: 2 }), [row]);
    }

    /* ---------------- moving between the views ---------------- */
    function whenReady(fn) {
      if (ready) {
        fn();
      } else {
        queued = fn;
      }
    }
    /* put away whatever is open and read the saved menus again (another tab may have changed them) */
    function enter() {
      api.closePractice();
      api.dropQuiz();
      if (st.open || !st.dismissed) {
        api.close();
      }
      api.video().pause();
      hush = st.loadingId || hush;
      if (st.level === 'quiz' || st.level === 'games' || st.level === 'play' || st.level === 'lin') {
        api.setLevel(st.lastList || api.data().levels[0].id);
      }
      if (view === 'site') {
        siteLevel = st.level;
        siteTop = pickTop = ui.select.scrollTop;
      }
      load();
    }
    function go(v) {
      stopTimers();
      if (v !== view && v !== 'wall') {
        note = null;
      }
      api.video().pause();
      if (document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
      if (view === 'pick' && v !== 'pick') {
        pickTop = ui.select.scrollTop;
        unwrapCards();
      }
      if (v === 'pick' && view !== 'pick') {
        wrapCards();
      }
      view = v;
      if (v === 'site' && st.level !== siteLevel) {
        api.setLevel(siteLevel);
      }
      show();
      if (v === 'pick') {
        ui.select.scrollTop = pickTop;
      }
      if (v === 'site') {
        ui.select.scrollTop = siteTop;
        clearHash();
        if (inFull && document.fullscreenElement) {
          document.exitFullscreen();
        }
      }
    }
    function show() {
      var on = view === 'wall' || view === 'edit';
      var cl = api.root().classList;
      cl.toggle('fmpx-m-on', on);
      cl.toggle('fmpx-m-pick', view === 'pick');
      wall.hidden = !on;
      bar.hidden = view !== 'pick';
      if (on) {
        drawWall();
      } else {
        api.layout();
        if (view === 'pick') {
          drawPick(true);
        }
      }
    }

    /* a menu link in the address: on opening the site, or pasted while it is open */
    function hash() {
      var got = core.parse(location.hash);
      if (!got || !got.ids.some(known)) {
        /* a link to one film while class mode is open: back to the normal site first */
        var one = /^#(\d+-\d+)/.exec(location.hash);
        if (view !== 'site' && one && known(one[1])) {
          enter();
          go('site');
        }
        return false;
      }
      whenReady(function () {
        enter();
        if (core.receive(S, got, known, defName)) {
          saveDone([]);
        }
        save();
        var gone = got.ids.length - got.ids.filter(known).length;
        cursor = 0;
        note = function () {
          var a = [T(w('got'), { size: 12, color: C.green, w: across(16) })];
          if (gone) {
            a.push(T(w('lost', { n: gone }), { size: 12, color: C.green, w: across(16) }));
          }
          return a;
        };
        closeBox();
        if (bodyEl) {
          bodyEl.scrollTop = 0;
        }
        go(list().length ? 'wall' : 'edit');
      });
      return true;
    }

    /* ---------------- keyboard and presentation remotes (they send page up / page down) ---------------- */
    function number(n) {
      if (list().length <= 9) {
        play(n - 1);
        return;
      }
      digits += n;
      clearTimeout(digitTimer);
      digitTimer = setTimeout(function () {
        var i = Number(digits);
        digits = '';
        play(i - 1);
      }, digits.length > 1 ? 0 : 900);
    }
    /* true: handled here, js/fmpx.js must leave the key alone */
    function key(ev) {
      var k = ev.key;
      var tg = ev.target || {};
      var cl = api.root().classList;
      if (view === 'site') {
        return false;
      }
      if (box) {
        if (k === 'Escape' || k === 'Esc') {
          closeBox();
        }
        return true;
      }
      if (view === 'pick') {
        /* a film opened from a card behaves as always; otherwise nothing may start behind the list */
        return !(cl.contains('fmpx-full') || cl.contains('fmpx-open'));
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey || (view === 'edit' && playing < 0)) {
        return true;
      }
      /* someone moving with the Tab key presses the button he is on */
      var onBtn = tg.tagName === 'BUTTON' && cl.contains('fmpx-kbd') && !tg.classList.contains('fmpx-m-tile');
      var press = k === ' ' || k === 'Spacebar' || k === 'Enter';
      if (press && (onBtn || (k === 'Enter' && playing >= 0))) {
        return true;
      }
      var left = k === 'ArrowLeft' || k === 'Left';
      var right = k === 'ArrowRight' || k === 'Right';
      var up = k === 'ArrowUp' || k === 'Up';
      var down = k === 'ArrowDown' || k === 'Down';
      var esc = k === 'Escape' || k === 'Esc';
      var num = /^\d$/.test(k);
      if (!(press || left || right || up || down || esc || num || k === 'PageUp' || k === 'PageDown')) {
        return true;
      }
      ev.preventDefault();
      if (ev.repeat && !(playing < 0 && (left || right || up || down))) {
        return true;
      }
      if (press && tg.tagName === 'BUTTON') {
        tg.blur();   /* a button clicked with the mouse must not fire again */
      }
      if (num) {
        number(Number(k));
      } else if (playing >= 0) {
        if (press) {
          ui.screen.click();
        } else if (left || right) {
          play(playing + (left ? -1 : 1));
        } else if (esc || k === 'PageUp') {
          leave(false);
        } else if (k === 'PageDown') {
          leave(true);
        }
      } else if (press || k === 'PageDown') {
        play(cursor);
      } else if (!esc) {
        var d = left || k === 'PageUp' ? -1 : right ? 1 : up ? -P.c : P.c;
        if (!up || cursor >= P.c) {
          cursor += d;
        }
        mark();
      }
      return true;
    }

    /* ---------------- what js/fmpx.js uses ---------------- */
    return {
      /* the extra tab at the end of the row */
      tab: function () {
        var b = el('button', 'fmpx-btn fmpx-px fmpx-tab fmpx-tab-class', { type: 'button', role: 'tab', 'aria-selected': 'false' },
          api.timg('tab_class'));
        b.addEventListener('click', function () {
          whenReady(function () {
            enter();
            go(list().length ? 'wall' : 'edit');
          });
        });
        return b;
      },
      mount: function () {
        bar = el('div', 'fmpx-m-bar');
        wall = el('section', 'fmpx-m-wall', { 'aria-label': w('a_wall') });
        side = el('div', 'fmpx-m-side');
        bar.hidden = wall.hidden = true;
        api.root().appendChild(bar);
        api.root().appendChild(wall);
        /* the practice cards are not films: hidden while picking */
        Array.from(ui.select.querySelectorAll('.fmpx-pcard')).forEach(function (c) {
          c.parentNode.classList.add('fmpx-m-noplay');
        });
        var v = api.video();
        v.addEventListener('playing', function () {
          var f = playing >= 0 && list()[playing];
          clearTimeout(backTimer);
          if (f && f.id === st.cur && !isDone(f)) {
            saveDone(doneOf().concat(f.id));
          }
        });
        ['play', 'seeking'].forEach(function (n) {
          v.addEventListener(n, function () { clearTimeout(backTimer); });
        });
        ui.qdo.addEventListener('click', function () { clearTimeout(backTimer); });
        /* after dragging the progress bar the arrow keys belong to the menu again */
        ui.bar.addEventListener('pointerup', function () {
          if (playing >= 0) {
            ui.bar.blur();
          }
        });
        window.addEventListener('storage', function (ev) {
          if (ev.key === STORE) {
            synced();
          }
        });
        /* a phone may put a tab to sleep and drop the event above: look again when it comes back */
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden) {
            synced();
          }
        });
        document.addEventListener('fullscreenchange', function () {
          var was = inFull;
          inFull = !!document.fullscreenElement;
          if (was && !inFull && playing >= 0) {
            leave(false);
          }
        });
        loadFont(function () {
          ready = true;
          if (queued) {
            queued();
          }
          queued = null;
        });
      },
      /* called at the end of every layout(); only a changed screen needs new pictures */
      layout: function () {
        var k = [window.innerWidth, window.innerHeight, api.u()].join();
        if (k === sizeKey) {
          return;
        }
        sizeKey = k;
        if (playing >= 0) {
          dress(playing);
          api.layout();
        } else if (view === 'pick') {
          drawPick(true);
        } else if (view !== 'site') {
          if (typing()) {
            dirty = true;
          } else {
            drawWall();
          }
        }
      },
      order: function () { return playing >= 0 ? ids() : null; },
      playing: function () { return playing >= 0; },
      /* download number n is ready: must it stay silent? */
      wall: function (n) {
        return playing < 0 && !api.root().classList.contains('fmpx-full') && (view !== 'site' || n === hush);
      },
      step: function (d) {
        if (playing < 0) {
          return false;
        }
        play(playing + d);
        return true;
      },
      back: back,
      ended: function () {
        clearTimeout(backTimer);
        backTimer = setTimeout(function () {
          if (playing >= 0 && st.ended && ui.qlayer.hidden) {
            leave(true);
          }
        }, 2000);
      },
      hash: hash,
      key: key
    };
  }

  window.FMPX_CLASS = start;
  window.FMPX_CLASS.core = core;
})();
