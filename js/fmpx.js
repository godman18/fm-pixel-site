/* FM 像素動畫主頁面。
   全域只有 window.FMPX（和建置程式寫的 window.FMPX_DATA）。class 一律 fmpx- 開頭。
   寫法刻意用舊式 JavaScript（var、function），舊 iPad 的 Safari 也跑得動。 */
(function () {
  'use strict';

  var D = null;
  var root = null;
  var video = null;
  var U = 2;
  var films = {};
  var levelOf = {};
  var cardOf = {};
  var cardsOf = {};
  var ui = {};
  var timeSlots = [];
  var glyphW = 7;
  var CELLS = 24;
  var st = {
    level: '1',
    cur: null,
    ver: null,
    open: false,
    ended: false,
    dragging: false,
    land: true
  };

  /* ---------------- 小工具 ---------------- */
  function el(tag, cls, attrs) {
    var e = document.createElement(tag);
    if (cls) {
      e.className = cls;
    }
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          e.setAttribute(k, attrs[k]);
        }
      }
    }
    for (var i = 3; i < arguments.length; i++) {
      if (arguments[i]) {
        e.appendChild(arguments[i]);
      }
    }
    return e;
  }

  /* 上鎖版：解開後的檔（data URI）放在 PACK；沒有就用原本的路徑 */
  var PACK = null;
  /* 字圖對照表：鎖門畫面時是鎖門用的那幾張，解開後換成全部 */
  var TX = {};

  function R(p) {
    if (PACK && PACK.files && PACK.files[p]) {
      return PACK.files[p];
    }
    return p;
  }

  function sizeImg(img) {
    var t = TX[img.getAttribute('data-fmpx-k')];
    var m = parseFloat(img.getAttribute('data-fmpx-m')) || 1;
    if (!t) {
      return;
    }
    img.style.width = (t.w * U * m) + 'px';
    img.style.height = (t.h * U * m) + 'px';
  }

  /* 像素字圖：key＝films.json 裡 text 的名字；mul＝再放大幾倍；alt＝null 表示用圖本身的字 */
  function timg(key, mul, alt) {
    var t = TX[key];
    var img = document.createElement('img');
    img.className = 'fmpx-t';
    img.setAttribute('data-fmpx-k', key);
    img.setAttribute('data-fmpx-m', String(mul || 1));
    img.setAttribute('draggable', 'false');
    img.alt = (alt === null || alt === undefined) ? (t ? t.alt : '') : alt;
    if (t) {
      img.src = R(t.src);
    }
    sizeImg(img);
    return img;
  }

  function setImgKey(img, key) {
    if (img.getAttribute('data-fmpx-k') === key) {
      return;
    }
    var t = TX[key];
    img.setAttribute('data-fmpx-k', key);
    img.src = R(t.src);
    sizeImg(img);
  }

  function resizeAllImgs() {
    var list = root.querySelectorAll('img[data-fmpx-k]');
    for (var i = 0; i < list.length; i++) {
      sizeImg(list[i]);
    }
  }

  function pickU(vw, vh) {
    var m = Math.min(vw, vh);
    if (m >= 1300 && vw >= 2000) {
      return 4;
    }
    if (m >= 1000 && vw >= 1500) {
      return 3;
    }
    return 2;
  }

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  /* ---------------- 選關 ---------------- */
  function buildSelect() {
    var sel = el('section', 'fmpx-select', { 'aria-label': '選關' });
    var head = el('header', 'fmpx-head');
    var h1 = el('h1', 'fmpx-h1', null, timg('page_title'));
    if (LOCKED) {
      /* 上鎖版才有：小的「鎖上」鈕，清掉這台裝置記住的鑰匙、回到鎖門畫面 */
      var lockBtn = el('button', 'fmpx-btn fmpx-px fmpx-lockbtn', { type: 'button', 'aria-label': '鎖上' }, timg('gate_lock', 1, ''));
      lockBtn.addEventListener('click', lockAgain);
      h1.appendChild(lockBtn);
    }
    head.appendChild(h1);
    var row = el('div', 'fmpx-tabrow');
    var tabs = el('div', 'fmpx-tabs', { role: 'tablist', 'aria-label': '階' });
    ui.tabs = {};
    ui.panels = {};
    D.levels.forEach(function (lv) {
      var b = el('button', 'fmpx-btn fmpx-px fmpx-tab', {
        type: 'button', role: 'tab', id: 'fmpx-tab-' + lv.id,
        'aria-controls': 'fmpx-level-' + lv.id, 'aria-selected': 'false'
      }, timg(lv.text.tab));
      b.addEventListener('click', function () {
        setLevel(lv.id);
      });
      tabs.appendChild(b);
      ui.tabs[lv.id] = b;
    });
    row.appendChild(tabs);
    ui.count = el('div', 'fmpx-count', { 'aria-live': 'polite' });
    row.appendChild(ui.count);
    head.appendChild(row);
    sel.appendChild(head);

    var levels = el('div', 'fmpx-levels');
    D.levels.forEach(function (lv) {
      var p = el('div', 'fmpx-level', { role: 'tabpanel', id: 'fmpx-level-' + lv.id, 'aria-labelledby': 'fmpx-tab-' + lv.id });
      p.hidden = true;
      /* 最上面一區「可以看的」：這一階做好的片照編號排；下面各季照舊當全地圖 */
      var epById = {};
      lv.seasons.forEach(function (s) {
        s.episodes.forEach(function (e) {
          epById[e.id] = e;
        });
      });
      var ready = lv.ready || [];
      var rsec = el('section', 'fmpx-season fmpx-ready', { 'aria-label': '可以看的，' + ready.length + ' 支' });
      rsec.appendChild(el('h2', '', null, timg('ui_ready'), lv.text.ready ? timg(lv.text.ready) : null));
      if (ready.length) {
        var rgrid = el('div', 'fmpx-grid');
        ready.forEach(function (id) {
          levelOf[id] = lv.id;
          rgrid.appendChild(buildCard(epById[id], true));
        });
        rsec.appendChild(rgrid);
      } else {
        rsec.appendChild(el('div', 'fmpx-ready-none', null, timg('ui_ready_none')));
      }
      p.appendChild(rsec);
      if (!lv.seasons.length) {
        p.appendChild(el('div', 'fmpx-notyet-box fmpx-px', null, timg('ui_level_notyet')));
      }
      lv.seasons.forEach(function (s) {
        var sec = el('section', 'fmpx-season', { 'aria-label': '第 ' + s.no + ' 季 ' + s.name });
        sec.appendChild(el('h2', '', null, timg(s.text.no), timg(s.text.name)));
        var grid = el('div', 'fmpx-grid');
        s.episodes.forEach(function (e) {
          levelOf[e.id] = lv.id;
          grid.appendChild(buildCard(e));
        });
        sec.appendChild(grid);
        p.appendChild(sec);
      });
      levels.appendChild(p);
      ui.panels[lv.id] = p;
    });
    sel.appendChild(levels);
    ui.select = sel;
    return sel;
  }

  /* isTop：放在最上面「可以看的」那一區的卡（捲動定位、回選關時的焦點都用它） */
  function buildCard(e, isTop) {
    var card;
    if (e.done) {
      films[e.id] = e;
      var secs = e.versions.map(function (v) {
        return v.label + ' ' + Math.round(v.sec) + ' 秒';
      }).join('，');
      card = el('button', 'fmpx-card fmpx-px', {
        type: 'button', 'data-ep': e.id, 'aria-label': e.id + ' ' + e.title + '，' + secs
      });
      var th = el('img', 'fmpx-thumb', { src: R(e.thumb), alt: '', loading: 'lazy', draggable: 'false' });
      card.appendChild(th);
      card.appendChild(el('div', 'fmpx-card-top', null, timg(e.text.no, 1, ''), timg(e.text.title, 1, '')));
      var bot = el('div', 'fmpx-card-bot');
      e.text.sec.forEach(function (k) {
        bot.appendChild(timg(k, 1, ''));
      });
      card.appendChild(bot);
      card.addEventListener('click', function () {
        selectFilm(e.id, { play: true });
      });
      if (isTop || !cardOf[e.id]) {
        cardOf[e.id] = card;
      }
      (cardsOf[e.id] = cardsOf[e.id] || []).push(card);
    } else {
      card = el('div', 'fmpx-card fmpx-px fmpx-off', {
        role: 'img', 'aria-label': e.id + ' ' + e.title + '，還沒做'
      });
      card.appendChild(el('div', 'fmpx-card-top', null, timg(e.text.no, 1, ''), timg(e.text.title, 1, '')));
      card.appendChild(el('div', 'fmpx-card-bot', null, timg('ui_notyet', 1, '')));
    }
    return card;
  }

  function setLevel(id) {
    st.level = id;
    D.levels.forEach(function (lv) {
      var on = lv.id === id;
      ui.tabs[lv.id].setAttribute('aria-selected', on ? 'true' : 'false');
      ui.panels[lv.id].hidden = !on;
      if (on) {
        ui.count.innerHTML = '';
        if (lv.text.count) {
          ui.count.appendChild(timg(lv.text.count));
        }
      }
    });
  }

  /* ---------------- 播放器 ---------------- */
  function iconBtn(cls, icon, label) {
    var b = el('button', 'fmpx-btn fmpx-px ' + cls, { type: 'button', 'aria-label': label });
    var i = timg(icon, 1, '');
    b.appendChild(i);
    b.fmpxIcon = i;
    return b;
  }

  function buildPlayer() {
    var pl = el('section', 'fmpx-player', { 'aria-label': '播放器' });

    var top = el('div', 'fmpx-ptop');
    ui.back = el('button', 'fmpx-btn fmpx-px fmpx-back', { type: 'button' }, timg('icon_left', 1, ''), timg('ui_back'));
    ui.back.addEventListener('click', closeOverlay);
    top.appendChild(ui.back);
    ui.head = el('div', 'fmpx-headtitle');
    top.appendChild(ui.head);
    pl.appendChild(top);

    var stage = el('div', 'fmpx-stage');
    ui.sidePrev = el('button', 'fmpx-btn fmpx-px fmpx-side fmpx-side-prev', { type: 'button' },
      timg('icon_prev', 2, ''), timg('ui_prev'));
    ui.sideNext = el('button', 'fmpx-btn fmpx-px fmpx-side fmpx-side-next', { type: 'button' },
      timg('icon_next', 2, ''), timg('ui_next'));
    ui.sidePrev.fmpxIcon = ui.sidePrev.firstChild;
    ui.sideNext.fmpxIcon = ui.sideNext.firstChild;
    ui.sidePrevT = el('div', 'fmpx-side-title');
    ui.sideNextT = el('div', 'fmpx-side-title');
    ui.sidePrev.appendChild(ui.sidePrevT);
    ui.sideNext.appendChild(ui.sideNextT);
    ui.sidePrev.addEventListener('click', function () { step(-1); });
    ui.sideNext.addEventListener('click', function () { step(1); });

    var screen = el('div', 'fmpx-screen fmpx-px');
    video = el('video', 'fmpx-video', { playsinline: '', 'webkit-playsinline': '', preload: 'metadata' });
    video.playsInline = true;
    video.controls = false;
    screen.appendChild(video);
    ui.empty = el('div', 'fmpx-empty', null,
      el('div', 'fmpx-blink', null, timg('icon_left', 3, '')),
      timg('ui_pick'),
      timg('ui_pick_hint'));
    screen.appendChild(ui.empty);
    ui.bigText = timg('ui_tap_play', 1, '');
    ui.big = el('div', 'fmpx-big', { 'aria-hidden': 'true' },
      el('div', 'fmpx-bigbox fmpx-px', null, timg('icon_play', 4, ''), ui.bigText));
    screen.appendChild(ui.big);
    /* 上鎖版下載、解開影片時的「載入中」（失敗時換成「載入失敗，請再點一次」） */
    ui.loadText = timg('gate_loading', 1, '');
    ui.loading = el('div', 'fmpx-big fmpx-loading', { 'aria-live': 'polite' },
      el('div', 'fmpx-bigbox fmpx-px fmpx-blink', null, ui.loadText));
    ui.loading.hidden = true;
    screen.appendChild(ui.loading);
    screen.addEventListener('click', function () {
      if (LOCKED && st.loadFailed && st.cur) {
        var fe = films[st.cur];
        loadLockedVideo(verOf(fe, st.ver), true);
        return;
      }
      if (LOCKED && st.loadingId) {
        return;
      }
      if (st.cur && !st.dragging) {
        togglePlay();
      }
    });
    ui.screen = screen;
    stage.appendChild(ui.sidePrev);
    stage.appendChild(screen);
    stage.appendChild(ui.sideNext);
    pl.appendChild(stage);

    var ctrl = el('div', 'fmpx-ctrl fmpx-idle');
    var r1 = el('div', 'fmpx-row');
    ui.bar = el('div', 'fmpx-bar', {
      role: 'slider', tabindex: '0', 'aria-label': '進度', 'aria-valuemin': '0',
      'aria-valuemax': '0', 'aria-valuenow': '0'
    });
    var cells = el('div', 'fmpx-cells');
    ui.cells = [];
    for (var i = 0; i < CELLS; i++) {
      var c = el('span', 'fmpx-cell');
      ui.cells.push(c);
      cells.appendChild(c);
    }
    ui.bar.appendChild(cells);
    r1.appendChild(ui.bar);
    ui.time = el('div', 'fmpx-time', { 'aria-hidden': 'true' });
    for (var j = 0; j < 9; j++) {
      var g = el('span', 'fmpx-glyph');
      var gi = timg('d_0', 1, '');
      g.appendChild(gi);
      timeSlots.push({ box: g, img: gi, ch: '' });
      ui.time.appendChild(g);
    }
    r1.appendChild(ui.time);
    ctrl.appendChild(r1);

    var r2 = el('div', 'fmpx-row');
    ui.restart = el('button', 'fmpx-btn fmpx-px', { type: 'button', 'aria-label': '從頭' }, timg('ui_restart', 1, ''));
    ui.prev = iconBtn('', 'icon_prev', '上一支');
    ui.play = iconBtn('', 'icon_play', '播放');
    ui.next = iconBtn('', 'icon_next', '下一支');
    ui.restart.addEventListener('click', function () {
      if (!st.cur) {
        return;
      }
      video.currentTime = 0;
      playNow();
    });
    ui.prev.addEventListener('click', function () { step(-1); });
    ui.next.addEventListener('click', function () { step(1); });
    ui.play.addEventListener('click', togglePlay);
    r2.appendChild(ui.restart);
    r2.appendChild(ui.prev);
    r2.appendChild(ui.play);
    r2.appendChild(ui.next);
    ui.vers = el('div', 'fmpx-vers', { role: 'group', 'aria-label': '版本' });
    ui.vers.hidden = true;
    r2.appendChild(ui.vers);
    ctrl.appendChild(r2);
    ui.ctrl = ctrl;
    pl.appendChild(ctrl);

    ui.player = pl;
    ui.top = top;
    ui.stage = stage;
    bindBar();
    bindVideo();
    return pl;
  }

  /* ---------------- 版面 ---------------- */
  function layout() {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var wasLand = st.land;
    st.land = vw > vh;
    var newU = pickU(vw, vh);
    root.style.setProperty('--fmpx-vh', vh + 'px');
    if (newU !== U) {
      U = newU;
      root.style.setProperty('--fmpx-u', String(U));
      resizeAllImgs();
    }
    root.classList.toggle('fmpx-land', st.land);
    root.classList.toggle('fmpx-port', !st.land);

    /* 直式→橫式、橫式→直式：同一個 <video>，只換版面，不重載 */
    if (wasLand && !st.land && st.cur && !video.paused) {
      st.open = true;
    }
    root.classList.toggle('fmpx-open', !st.land && st.open);

    var pad = 4 * U;
    var frame = 3 * U;
    var ctrlMin = 190 * U;
    var sw;
    var sh;
    var cw;
    if (st.land) {
      var pw = Math.max(ctrlMin, Math.round(vw * 0.36)) + pad * 2;
      for (var pass = 0; pass < 2; pass++) {
        cw = pw - pad * 2;
        root.style.setProperty('--fmpx-pw', pw + 'px');
        root.style.setProperty('--fmpx-cw', cw + 'px');
        var used = ui.top.offsetHeight + ui.ctrl.offsetHeight + pad * 2 + frame * 2 + 7 * U;
        sh = Math.max(160, vh - used);
        sw = Math.floor(sh * 9 / 16);
        var maxW = Math.floor(vw * 0.55) - pad * 2 - frame * 2;
        if (sw > maxW) {
          sw = maxW;
          sh = Math.floor(sw * 16 / 9);
        }
        pw = Math.max(ctrlMin, sw + frame * 2) + pad * 2;
      }
      root.style.setProperty('--fmpx-pw', pw + 'px');
      root.style.setProperty('--fmpx-cw', (pw - pad * 2) + 'px');
      root.classList.remove('fmpx-gutter');
      root.classList.remove('fmpx-gutter-wide');
    } else {
      cw = vw - pad * 2;
      root.style.setProperty('--fmpx-cw', cw + 'px');
      var used2 = ui.top.offsetHeight + ui.ctrl.offsetHeight + pad * 2 + frame * 2 + 7 * U;
      var availH = Math.max(160, vh - used2);
      sw = Math.min(cw - frame * 2, Math.floor(availH * 9 / 16));
      sh = Math.floor(sw * 16 / 9);
      var gutter = Math.floor((cw - sw - frame * 2) / 2) - 2 * U;
      var hasG = gutter >= 60;
      root.classList.toggle('fmpx-gutter', hasG);
      root.classList.toggle('fmpx-gutter-wide', gutter >= 100);
      root.style.setProperty('--fmpx-gw', Math.max(0, gutter) + 'px');
    }
    root.style.setProperty('--fmpx-sw', sw + 'px');
    root.style.setProperty('--fmpx-sh', sh + 'px');
  }

  /* ---------------- 選片、播放 ---------------- */
  function verOf(e, key) {
    for (var i = 0; i < e.versions.length; i++) {
      if (e.versions[i].key === key) {
        return e.versions[i];
      }
    }
    return e.versions[0];
  }

  function selectFilm(id, opts) {
    opts = opts || {};
    var e = films[id];
    if (!e) {
      return;
    }
    var v = verOf(e, opts.ver || (st.cur === id ? st.ver : e.versions[0].key));
    var changed = st.cur !== id || st.ver !== v.key;
    /* 同一支在「可以看的」和下面季裡各有一張卡，兩張都標黃 */
    (cardsOf[st.cur] || []).forEach(function (c) {
      c.classList.remove('fmpx-cur');
      c.removeAttribute('aria-current');
    });
    st.cur = id;
    st.ver = v.key;
    if (levelOf[id] !== st.level) {
      setLevel(levelOf[id]);
    }
    (cardsOf[id] || []).forEach(function (c) {
      c.classList.add('fmpx-cur');
      c.setAttribute('aria-current', 'true');
    });
    var waitLoad = false;
    if (changed) {
      video.poster = R(e.thumb);
      if (LOCKED) {
        /* 上鎖版：下載加密的影片、解開後才放進 <video>；等的時候顯示「載入中」 */
        waitLoad = true;
        loadLockedVideo(v, !!opts.play);
      } else {
        /* ?v= 是影片雜湊的前 8 碼：換新版本時瀏覽器不會拿到舊的快取 */
        video.src = v.src + (v.sha256 ? '?v=' + v.sha256.slice(0, 8) : '');
        try {
          video.load();
        } catch (err) {
          /* 有些瀏覽器換 src 就會自己載入 */
        }
      }
    }
    setEnded(false);
    ui.ctrl.classList.remove('fmpx-idle');
    ui.empty.hidden = true;
    renderHead(e);
    renderVers(e);
    renderNav();
    renderProgress();
    writeHash();
    if (!st.land) {
      st.open = true;
      root.classList.add('fmpx-open');
    }
    layout();
    if (waitLoad) {
      renderPlayState();
    } else if (opts.play) {
      playNow();
    } else {
      renderPlayState();
    }
    if (opts.scroll) {
      try {
        cardOf[id].scrollIntoView({ block: 'center' });
      } catch (err2) {
        cardOf[id].scrollIntoView();
      }
    }
  }

  function playNow() {
    setEnded(false);
    var p = video.play();
    if (p && p.catch) {
      p.catch(function () {
        renderPlayState();
      });
    }
  }

  function togglePlay() {
    if (!st.cur) {
      return;
    }
    if (video.paused || video.ended) {
      playNow();
    } else {
      video.pause();
    }
  }

  function step(d) {
    var i = D.order.indexOf(st.cur);
    var j = i + d;
    if (i < 0 || j < 0 || j >= D.order.length) {
      return;
    }
    selectFilm(D.order[j], { play: true, scroll: st.land });
  }

  function closeOverlay() {
    video.pause();
    st.open = false;
    root.classList.remove('fmpx-open');
    if (st.cur && cardOf[st.cur]) {
      try {
        cardOf[st.cur].focus({ preventScroll: true });
      } catch (err) {
        cardOf[st.cur].focus();
      }
      try {
        cardOf[st.cur].scrollIntoView({ block: 'center' });
      } catch (err2) {
        cardOf[st.cur].scrollIntoView();
      }
    }
  }

  function setEnded(on) {
    st.ended = on;
    var canNext = st.cur && D.order.indexOf(st.cur) < D.order.length - 1;
    var hot = on && canNext;
    [ui.next, ui.sideNext].forEach(function (b) {
      b.classList.toggle('fmpx-hot', !!hot);
      setImgKey(b.fmpxIcon, hot ? 'icon_next_hot' : 'icon_next');
    });
  }

  function renderHead(e) {
    ui.head.innerHTML = '';
    ui.head.appendChild(timg(e.text.no, 1, ''));
    var t = timg(e.text.head, 1, null);
    t.style.marginTop = U + 'px';
    ui.head.appendChild(t);
  }

  function renderVers(e) {
    ui.vers.innerHTML = '';
    if (e.versions.length < 2) {
      ui.vers.hidden = true;
      return;
    }
    ui.vers.hidden = false;
    e.versions.forEach(function (v) {
      var b = el('button', 'fmpx-btn fmpx-px', {
        type: 'button', 'aria-pressed': v.key === st.ver ? 'true' : 'false'
      }, timg('ver_' + v.key, 1, v.label + ' ' + Math.round(v.sec) + ' 秒'));
      b.addEventListener('click', function () {
        if (st.ver === v.key) {
          return;
        }
        selectFilm(st.cur, { ver: v.key, play: true });
      });
      ui.vers.appendChild(b);
    });
  }

  function renderNav() {
    var i = D.order.indexOf(st.cur);
    var hasPrev = i > 0;
    var hasNext = i >= 0 && i < D.order.length - 1;
    ui.prev.disabled = !hasPrev;
    ui.next.disabled = !hasNext;
    ui.sidePrev.disabled = !hasPrev;
    ui.sideNext.disabled = !hasNext;
    ui.sidePrevT.innerHTML = '';
    ui.sideNextT.innerHTML = '';
    if (hasPrev) {
      var pe = films[D.order[i - 1]];
      ui.sidePrevT.appendChild(timg(pe.text.side, 1, ''));
      ui.sidePrev.setAttribute('aria-label', '上一支：' + pe.title);
    }
    if (hasNext) {
      var ne = films[D.order[i + 1]];
      ui.sideNextT.appendChild(timg(ne.text.side, 1, ''));
      ui.sideNext.setAttribute('aria-label', '下一支：' + ne.title);
    }
  }

  function renderPlayState() {
    var playing = st.cur && !video.paused && !video.ended;
    setImgKey(ui.play.fmpxIcon, playing ? 'icon_pause' : 'icon_play');
    ui.play.setAttribute('aria-label', playing ? '暫停' : '播放');
    ui.big.hidden = !st.cur || playing || st.ended || st.dragging || !!st.loadingId || !!st.loadFailed;
    ui.bigText.hidden = (video.currentTime || 0) > 0.05;
  }

  function renderProgress(fr) {
    var dur = video.duration;
    var t = video.currentTime || 0;
    var f = (typeof fr === 'number') ? fr : ((dur > 0 && isFinite(dur)) ? t / dur : 0);
    var on = Math.round(f * CELLS);
    for (var i = 0; i < CELLS; i++) {
      var want = i < on;
      if (ui.cells[i].fmpxOn !== want) {
        ui.cells[i].fmpxOn = want;
        ui.cells[i].className = want ? 'fmpx-cell fmpx-on' : 'fmpx-cell';
      }
    }
    var dd = (dur > 0 && isFinite(dur)) ? dur : 0;
    if (!dd && st.cur) {
      dd = verOf(films[st.cur], st.ver).sec;
    }
    var shown = (typeof fr === 'number') ? fr * dd : t;
    var txt = fmtTime(shown) + '/' + fmtTime(dd);
    while (txt.length < timeSlots.length) {
      txt = ' ' + txt;
    }
    for (var k = 0; k < timeSlots.length; k++) {
      var ch = txt.charAt(k);
      var s = timeSlots[k];
      if (s.ch === ch) {
        continue;
      }
      s.ch = ch;
      if (ch === ' ') {
        s.box.style.display = 'none';
      } else {
        s.box.style.display = '';
        setImgKey(s.img, 'd_' + (ch === ':' ? 'colon' : ch === '/' ? 'slash' : ch));
      }
      s.box.style.width = (ch >= '0' && ch <= '9') ? (glyphW * U) + 'px' : '';
    }
    ui.bar.setAttribute('aria-valuemax', String(Math.round(dd)));
    ui.bar.setAttribute('aria-valuenow', String(Math.round(shown)));
    ui.bar.setAttribute('aria-valuetext', fmtTime(shown) + '，共 ' + fmtTime(dd));
  }

  function bindVideo() {
    video.addEventListener('play', renderPlayState);
    video.addEventListener('playing', renderPlayState);
    video.addEventListener('pause', renderPlayState);
    video.addEventListener('loadedmetadata', function () {
      renderProgress();
      renderPlayState();
    });
    video.addEventListener('timeupdate', function () {
      if (!st.dragging) {
        renderProgress();
      }
      if (!video.paused) {
        ui.bigText.hidden = true;
      }
    });
    video.addEventListener('seeking', function () {
      if (st.ended) {
        setEnded(false);
      }
    });
    video.addEventListener('ended', function () {
      setEnded(true);
      renderProgress(1);
      renderPlayState();
    });
  }

  /* 進度條：可以點、可以拖 */
  function bindBar() {
    var bar = ui.bar;
    function frac(x) {
      var r = bar.getBoundingClientRect();
      return Math.max(0, Math.min(1, (x - r.left) / r.width));
    }
    function seekTo(f) {
      var dur = video.duration;
      if (dur > 0 && isFinite(dur)) {
        video.currentTime = Math.min(dur - 0.05, f * dur);
      }
      renderProgress(f);
    }
    function start(x) {
      if (!st.cur) {
        return;
      }
      st.dragging = true;
      seekTo(frac(x));
      renderPlayState();
    }
    function move(x) {
      if (st.dragging) {
        seekTo(frac(x));
      }
    }
    function end() {
      if (st.dragging) {
        st.dragging = false;
        renderProgress();
        renderPlayState();
      }
    }
    if (window.PointerEvent) {
      bar.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        try {
          bar.setPointerCapture(ev.pointerId);
        } catch (err) {
          /* 沒有也沒關係 */
        }
        start(ev.clientX);
      });
      bar.addEventListener('pointermove', function (ev) { move(ev.clientX); });
      bar.addEventListener('pointerup', end);
      bar.addEventListener('pointercancel', end);
      bar.addEventListener('lostpointercapture', end);
    } else {
      bar.addEventListener('touchstart', function (ev) {
        ev.preventDefault();
        start(ev.touches[0].clientX);
      });
      bar.addEventListener('touchmove', function (ev) {
        ev.preventDefault();
        move(ev.touches[0].clientX);
      });
      bar.addEventListener('touchend', end);
      bar.addEventListener('touchcancel', end);
      bar.addEventListener('mousedown', function (ev) {
        start(ev.clientX);
      });
      window.addEventListener('mousemove', function (ev) { move(ev.clientX); });
      window.addEventListener('mouseup', end);
    }
    bar.addEventListener('keydown', function (ev) {
      if (!st.cur) {
        return;
      }
      var k = ev.key;
      if (k === 'ArrowLeft' || k === 'Left' || k === 'ArrowRight' || k === 'Right') {
        ev.preventDefault();
        ev.stopPropagation();
        var dlt = (k === 'ArrowLeft' || k === 'Left') ? -5 : 5;
        video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.05, video.currentTime + dlt));
        renderProgress();
      }
    });
  }

  /* ---------------- 網址 # ---------------- */
  function writeHash() {
    var e = films[st.cur];
    var h = '#' + st.cur + (st.ver !== e.versions[0].key ? '-' + st.ver : '');
    if (location.hash !== h) {
      try {
        history.replaceState(null, '', h);
      } catch (err) {
        location.replace(h);
      }
    }
  }

  function readHash() {
    var h = (location.hash || '').replace(/^#/, '');
    var m = /^(\d+-\d+)(?:-([a-z]+))?$/.exec(h);
    if (!m || !films[m[1]]) {
      return false;
    }
    if (m[1] === st.cur && (m[2] || films[m[1]].versions[0].key) === st.ver) {
      return true;
    }
    selectFilm(m[1], { play: false, ver: m[2], scroll: true });
    return true;
  }

  /* ---------------- 鍵盤 ---------------- */
  function onKey(ev) {
    var k = ev.key;
    var tg = ev.target || {};
    var tag = (tg.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tg.isContentEditable) {
      return;
    }
    if (k === 'Tab') {
      root.classList.add('fmpx-kbd');
      return;
    }
    if (k === ' ' || k === 'Spacebar') {
      if (tag === 'BUTTON' || !st.cur) {
        return;
      }
      ev.preventDefault();
      togglePlay();
    } else if (k === 'ArrowLeft' || k === 'Left') {
      if (st.cur) {
        ev.preventDefault();
        step(-1);
      }
    } else if (k === 'ArrowRight' || k === 'Right') {
      if (st.cur) {
        ev.preventDefault();
        step(1);
      }
    } else if (k === 'Escape' || k === 'Esc') {
      if (!st.land && st.open) {
        closeOverlay();
      } else if (st.cur && cardOf[st.cur]) {
        cardOf[st.cur].focus();
      }
    }
  }

  /* ================ 上鎖版 ================
     公開頁的 index.html 會先載 data/gate_ui.js（設 window.FMPX_GATE），就是上鎖模式。
     影片、封面、片名資料都先用密碼加密過；這裡輸入密碼後在瀏覽器裡解開。
     密碼對不對，靠「解不解得開」判斷（AES-GCM 驗證失敗＝密碼錯），頁面上沒有任何可以比對的東西。 */
  var LOCKED = !!window.FMPX_GATE;
  var KEY = null;
  var GATE = null;
  var KEY_STORE = 'fmpx-key-v1';
  var blobUrl = null;
  var loadSeq = 0;
  var gateUI = {};
  var gateDigits = '';
  var gateBusy = false;
  var subtle = (window.crypto && window.crypto.subtle) ? window.crypto.subtle : null;

  function b64ToBytes(s) {
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function bytesToB64(buf) {
    var b = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < b.length; i += 8192) {
      s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    }
    return btoa(s);
  }

  function utf8(s) {
    if (window.TextEncoder) {
      return new TextEncoder().encode(s);
    }
    var bin = unescape(encodeURIComponent(s));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function fromUtf8(buf) {
    if (window.TextDecoder) {
      return new TextDecoder('utf-8').decode(buf);
    }
    var b = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < b.length; i += 8192) {
      s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    }
    return decodeURIComponent(escape(s));
  }

  /* 加密檔的格式：前 12 位元組是 IV，後面是密文（含驗證碼） */
  function decryptBuf(key, buf) {
    var all = new Uint8Array(buf);
    return subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, key, all.subarray(12));
  }

  function deriveKey(pw) {
    return subtle.importKey('raw', utf8(pw), { name: 'PBKDF2' }, false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey({
        name: 'PBKDF2', salt: b64ToBytes(GATE.salt), iterations: GATE.iterations, hash: 'SHA-256'
      }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
    });
  }

  function importRaw(b64) {
    return subtle.importKey('raw', b64ToBytes(b64), { name: 'AES-GCM' }, true, ['decrypt']);
  }

  function getBuf(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) {
        throw new Error('fetch ' + r.status);
      }
      return r.arrayBuffer();
    });
  }

  /* 用鑰匙試解 pack.enc；成功就回傳裡面的資料 */
  function openPack(key) {
    return getBuf('data/pack.enc?v=' + encodeURIComponent(GATE.salt.slice(0, 8))).then(function (buf) {
      return decryptBuf(key, buf);
    }).then(function (plain) {
      return JSON.parse(fromUtf8(plain));
    });
  }

  function storeKey(key) {
    return subtle.exportKey('raw', key).then(function (raw) {
      try {
        localStorage.setItem(KEY_STORE, bytesToB64(raw));
      } catch (err) {
        /* 私密瀏覽等情況存不了，下次再輸入一次就好 */
      }
    });
  }

  function forgetKey() {
    try {
      localStorage.removeItem(KEY_STORE);
    } catch (err) {
      /* 沒有也沒關係 */
    }
  }

  function lockAgain() {
    forgetKey();
    try {
      location.reload();
    } catch (err) {
      location.href = location.pathname;
    }
  }

  function unlocked(key, pack) {
    KEY = key;
    PACK = pack;
    document.removeEventListener('keydown', onGateKey);
    boot(pack.data);
  }

  /* 影片：下載加密檔 → 解開 → Blob → 給 <video>；記憶體裡最多留一支 */
  function loadLockedVideo(v, wantPlay) {
    var my = ++loadSeq;
    st.loadingId = my;
    st.loadFailed = false;
    video.pause();
    video.removeAttribute('src');
    try {
      video.load();
    } catch (err) {
      /* 清掉舊的影片 */
    }
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
    setImgKey(ui.loadText, 'gate_loading');
    ui.loading.firstChild.classList.add('fmpx-blink');
    ui.loading.hidden = false;
    renderPlayState();
    var enc = v.enc || v.src.replace(/\.mp4$/, '.enc');
    getBuf(enc + '?v=' + encodeURIComponent(GATE.salt.slice(0, 8))).then(function (buf) {
      return decryptBuf(KEY, buf);
    }).then(function (plain) {
      if (my !== loadSeq) {
        return;
      }
      blobUrl = URL.createObjectURL(new Blob([plain], { type: 'video/mp4' }));
      video.src = blobUrl;
      try {
        video.load();
      } catch (err) {
        /* 換 src 就會自己載入 */
      }
      st.loadingId = 0;
      ui.loading.hidden = true;
      renderProgress();
      if (wantPlay) {
        /* 下載＋解開之後才播，iOS 可能不算「使用者按的」而擋掉；擋掉就顯示大播放鈕讓他再按一下 */
        playNow();
      } else {
        renderPlayState();
      }
    }).catch(function () {
      if (my !== loadSeq) {
        return;
      }
      st.loadingId = 0;
      st.loadFailed = true;
      setImgKey(ui.loadText, 'gate_loadfail');
      ui.loading.firstChild.classList.remove('fmpx-blink');
      ui.loading.hidden = false;
      renderPlayState();
    });
  }

  /* ---------- 鎖門畫面 ---------- */
  function gateMsg(key) {
    setImgKey(gateUI.msg, key);
    gateUI.msg.alt = TX[key] ? TX[key].alt : '';
  }

  function gateCells() {
    var n = Math.max(4, gateDigits.length);
    var box = gateUI.cells;
    while (box.childNodes.length < n) {
      box.appendChild(el('span', 'fmpx-gcell fmpx-px'));
    }
    while (box.childNodes.length > n) {
      box.removeChild(box.lastChild);
    }
    for (var i = 0; i < n; i++) {
      box.childNodes[i].className = 'fmpx-gcell fmpx-px' + (i < gateDigits.length ? ' fmpx-gon' : '');
    }
    box.setAttribute('aria-label', '已輸入 ' + gateDigits.length + ' 位');
  }

  function gateType(d) {
    if (gateBusy || gateDigits.length >= 12) {
      return;
    }
    gateDigits += d;
    gateCells();
    gateMsg('gate_prompt');
    if (gateDigits.length === 4) {
      /* 打到 4 位先自動試一次；不對就留著，讓他繼續加位數或清除 */
      gateTry(true);
    }
  }

  function gateBack() {
    if (gateBusy) {
      return;
    }
    gateDigits = gateDigits.slice(0, -1);
    gateCells();
  }

  function gateClear() {
    if (gateBusy) {
      return;
    }
    gateDigits = '';
    gateCells();
    gateMsg('gate_prompt');
  }

  function gateWrong() {
    gateBusy = false;
    gateDigits = '';
    gateCells();
    gateMsg('gate_wrong');
    var c = gateUI.cells;
    c.classList.remove('fmpx-shake');
    void c.offsetWidth;
    c.classList.add('fmpx-shake');
  }

  function gateTry(auto) {
    if (gateBusy || !gateDigits) {
      return;
    }
    auto = auto === true;
    gateBusy = true;
    gateMsg('gate_busy');
    var pw = gateDigits;
    var key = null;
    /* 先讓「解開中」畫出來，再開始算（要算一點時間） */
    setTimeout(function () {
      deriveKey(pw).then(function (k) {
        key = k;
        return openPack(k);
      }).then(function (pack) {
        return storeKey(key).then(function () {
          gateBusy = false;
          unlocked(key, pack);
        });
      }).catch(function () {
        if (auto) {
          /* 自動試的：顯示「密碼不對」但不清空，他可以再加位數或按清除 */
          gateBusy = false;
          gateMsg('gate_wrong');
        } else {
          gateWrong();
        }
      });
    }, 30);
  }

  function onGateKey(ev) {
    var k = ev.key;
    if (k >= '0' && k <= '9' && k.length === 1) {
      ev.preventDefault();
      gateType(k);
    } else if (k === 'Backspace') {
      ev.preventDefault();
      gateBack();
    } else if (k === 'Enter') {
      ev.preventDefault();
      gateTry();
    } else if (k === 'Escape' || k === 'Esc') {
      gateClear();
    } else if (k === 'Tab') {
      root.classList.add('fmpx-kbd');
    }
  }

  /* 鎖門畫面的像素單位：短邊 700 以上（平板、電腦）比選關大一級，手機照舊 */
  function gateU(vw, vh) {
    var u = pickU(vw, vh);
    if (Math.min(vw, vh) >= 700) {
      u += 1;
    }
    return u;
  }

  function setU(nu) {
    if (nu !== U) {
      U = nu;
      root.style.setProperty('--fmpx-u', String(U));
      resizeAllImgs();
    }
  }

  function gateLayout() {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    root.style.setProperty('--fmpx-vh', vh + 'px');
    /* 橫的畫面：左邊頁名和格子、右邊數字鍵；直的：上下排 */
    root.classList.toggle('fmpx-gate-row', vw > vh);
    setU(gateU(vw, vh));
    /* 放不下（會要捲）就退一級，最小 2 */
    var g = root.querySelector('.fmpx-gate');
    while (g && U > 2 && (g.scrollHeight > g.clientHeight + 1 || g.scrollWidth > g.clientWidth + 1)) {
      setU(U - 1);
    }
  }

  function showGate(onlyMsg) {
    root.className = 'fmpx-root fmpx-gating';
    root.innerHTML = '';
    U = gateU(window.innerWidth, window.innerHeight);
    root.style.setProperty('--fmpx-u', String(U));
    var g = el('div', 'fmpx-gate', { role: 'dialog', 'aria-label': '請輸入密碼' });
    var left = el('div', 'fmpx-gate-col');
    left.appendChild(el('h1', 'fmpx-h1', null, timg('page_title')));
    gateUI.msg = timg(onlyMsg || 'gate_prompt', 1, null);
    gateUI.msg.setAttribute('aria-live', 'polite');
    left.appendChild(el('div', 'fmpx-gate-msg', { 'aria-live': 'polite' }, gateUI.msg));
    if (onlyMsg) {
      g.appendChild(left);
      root.appendChild(g);
      gateLayout();
      return;
    }
    gateUI.cells = el('div', 'fmpx-gcells', { role: 'status' });
    left.appendChild(gateUI.cells);
    g.appendChild(left);
    var pad = el('div', 'fmpx-keypad', { role: 'group', 'aria-label': '數字鍵' });
    var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'enter'];
    keys.forEach(function (k) {
      var b;
      if (k === 'clear') {
        b = el('button', 'fmpx-btn fmpx-px fmpx-key', { type: 'button' }, timg('gate_clear'));
        b.addEventListener('click', gateClear);
      } else if (k === 'enter') {
        b = el('button', 'fmpx-btn fmpx-px fmpx-key', { type: 'button' }, timg('gate_enter'));
        b.addEventListener('click', gateTry);
      } else {
        b = el('button', 'fmpx-btn fmpx-px fmpx-key', { type: 'button' }, timg('gate_d' + k));
        b.addEventListener('click', function () {
          gateType(k);
        });
      }
      pad.appendChild(b);
    });
    g.appendChild(pad);
    root.appendChild(g);
    gateCells();
    gateLayout();
  }

  function startLocked() {
    root = document.getElementById('fmpx-root');
    if (!root) {
      return;
    }
    TX = window.FMPX_GATE.text || {};
    window.addEventListener('resize', function () {
      if (!D) {
        gateLayout();
      }
    });
    if (!subtle || !window.fetch || !window.Uint8Array) {
      showGate('gate_https');
      return;
    }
    fetch('gate.json', { cache: 'no-cache' }).then(function (r) {
      return r.json();
    }).then(function (g) {
      GATE = g;
      var saved = null;
      try {
        saved = localStorage.getItem(KEY_STORE);
      } catch (err) {
        saved = null;
      }
      if (!saved) {
        throw new Error('no key');
      }
      var key = null;
      return importRaw(saved).then(function (k) {
        key = k;
        return openPack(k);
      }).then(function (pack) {
        unlocked(key, pack);
      }).catch(function (err) {
        /* 記住的鑰匙解不開（多半是換版了）：清掉，回鎖門畫面 */
        forgetKey();
        throw err;
      });
    }).catch(function () {
      if (D) {
        return;
      }
      if (!GATE) {
        showGate('gate_https');
        return;
      }
      showGate();
      document.addEventListener('keydown', onGateKey);
    });
  }

  /* ---------------- 開始 ---------------- */
  function boot(data) {
    D = data;
    TX = D.text;
    root = document.getElementById('fmpx-root');
    if (!root || !D) {
      return;
    }
    root.className = 'fmpx-root fmpx-land' + (LOCKED ? ' fmpx-locked' : '');
    U = pickU(window.innerWidth, window.innerHeight);
    root.style.setProperty('--fmpx-u', String(U));
    var gw = 0;
    '0123456789'.split('').forEach(function (c) {
      var t = D.text['d_' + c];
      if (t && t.w > gw) {
        gw = t.w;
      }
    });
    glyphW = gw || 7;
    root.innerHTML = '';
    root.appendChild(buildSelect());
    root.appendChild(buildPlayer());
    setLevel(D.levels[0].id);
    renderNav();
    ui.prev.disabled = true;
    ui.next.disabled = true;
    renderPlayState();
    renderProgress();
    layout();

    var timer = null;
    function relayout() {
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(layout, 60);
    }
    window.addEventListener('resize', relayout);
    window.addEventListener('orientationchange', relayout);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', relayout);
    }
    window.addEventListener('hashchange', readHash);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', function () {
      root.classList.remove('fmpx-kbd');
    });
    document.addEventListener('touchstart', function () {
      root.classList.remove('fmpx-kbd');
    }, { passive: true });
    readHash();
  }

  window.FMPX = {
    select: function (id, ver) {
      selectFilm(id, { play: false, ver: ver, scroll: true });
    },
    data: function () {
      return D;
    }
  };

  function start() {
    if (LOCKED) {
      startLocked();
    } else if (window.FMPX_DATA) {
      boot(window.FMPX_DATA);
    } else if (window.fetch) {
      fetch('data/films.json').then(function (r) {
        return r.json();
      }).then(boot);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
