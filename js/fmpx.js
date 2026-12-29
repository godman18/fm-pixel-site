/* FM 像素動畫主頁面。
   全域只有 window.FMPX（和建置程式寫的 window.FMPX_DATA）。class 一律 fmpx- 開頭。
   寫法刻意用舊式 JavaScript（var、function），舊 iPad 的 Safari 也跑得動。 */
(function () {
  'use strict';

  /* 開關：影片播完時要不要在畫面下半部跳出「想多看一點」連結。false＝不出連結（老闆看過才開） */
  var SHOW_END_LINKS = false;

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
  /* 全版面試作 */
  var FULLMODE = 'a'; /* 全版面：a＝按播放自動佔滿；b＝多一顆「全版面」按鈕、記住選擇 */
  var FULLKEY = 'fmpx-fullpage';
  st.dismissed = true; /* 按了播放才進全版面 */
  function prefFull() {
    try { return localStorage.getItem(FULLKEY) === '1'; } catch (e) { return false; }
  }
  function fullActive() {
    if (!st.cur || st.dismissed || st.level === 'quiz' || st.level === 'games') { return false; }
    return FULLMODE === 'a' || (FULLMODE === 'b' && prefFull());
  }

  /* ---------------- 播放速度 ----------------
     一顆鈕輪著換；選的存在這台裝置，換片、重新整理都照舊 */
  var RATES = [1, 0.75, 0.5, 0.25, 2];
  var RATEKEY = 'fmpx-speed';
  try { st.rate = parseFloat(localStorage.getItem(RATEKEY)); } catch (e) { /* 存不了就每次從 ×1 開始 */ }
  if (RATES.indexOf(st.rate) < 0) { st.rate = 1; }

  /* 換片會讓速度回到 defaultPlaybackRate；iPhone、iPad 可能連這個都不理：載入好、開始播時各補設一遍 */
  function applyRate() {
    video.defaultPlaybackRate = st.rate;
    if (video.playbackRate !== st.rate) {
      video.playbackRate = st.rate;
    }
  }

  /* 鈕上的像素字：用小方格拼，* 是要塗色的格子 */
  var RATEFONT = {
    '\u00d7': ['', '', '*...*', '.*.*.', '..*..', '.*.*.', '*...*', '', ''],
    '.': ['.', '.', '.', '.', '.', '.', '.', '*', '*'],
    '0': ['.**.', '*..*', '*..*', '*..*', '*..*', '*..*', '*..*', '*..*', '.**.'],
    '1': ['..*.', '.**.', '..*.', '..*.', '..*.', '..*.', '..*.', '..*.', '.***'],
    '2': ['.**.', '*..*', '...*', '...*', '..*.', '.*..', '*...', '*...', '****'],
    '5': ['****', '*...', '*...', '***.', '...*', '...*', '...*', '*..*', '.**.'],
    '7': ['****', '...*', '...*', '..*.', '..*.', '.*..', '.*..', '.*..', '.*..']
  };

  function renderRate() {
    var txt = '\u00d7' + st.rate;
    var c = document.createElement('canvas');
    var g = c.getContext('2d');
    var x = 0;
    c.width = txt.split('').reduce(function (sum, ch) { return sum + RATEFONT[ch][4].length + 1; }, -1);
    c.height = 9;
    g.fillStyle = st.rate === 1 ? '#D4CEC7' : '#FFD84A';
    txt.split('').forEach(function (ch) {
      RATEFONT[ch].forEach(function (line, y) {
        for (var i = 0; i < line.length; i++) {
          if (line.charAt(i) === '*') {
            g.fillRect(x + i, y, 1, 1);
          }
        }
      });
      x += RATEFONT[ch][4].length + 1;
    });
    ui.speedText.src = c.toDataURL();
    ui.speedText.style.width = 'calc(' + c.width + ' * var(--fmpx-p))';
    ui.speed.setAttribute('aria-label', '播放速度 ' + txt + '，按一下換下一種');
    ui.speed.classList.toggle('fmpx-hot', st.rate !== 1);
  }

  function nextRate() {
    st.rate = RATES[(RATES.indexOf(st.rate) + 1) % RATES.length];
    try { localStorage.setItem(RATEKEY, String(st.rate)); } catch (e) { /* 私密瀏覽等情況存不了，沒關係 */ }
    applyRate();
    renderRate();
  }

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

  /* ---- card pictures ----
     Locked site: every picture is its own locked file (e.tenc). It is fetched when its card comes near the
     visible part of the list, at most 4 at a time, one at a time while a film is loading.
     Plain site, or an older pack that still holds the pictures: used directly, as before. */
  var thumbGot = {};   /* file -> address of the opened picture, kept until the page is closed */
  var thumbOn = {};    /* files being fetched now, or waiting for their second try */
  var thumbFail = {};  /* files whose first try could not be fetched: one more try is due */
  var thumbBusy = 0;
  var thumbWant = [];  /* waiting, in order: { e: film, img: card picture (null: the poster), put: function (url) } */
  var thumbLate = null;
  var posterSeq = 0;

  function thumbNow(e) {
    return e.tenc && !PACK.files[e.thumb] ? thumbGot[e.tenc] : R(e.thumb);
  }

  function thumbNext() {
    while (thumbBusy < (st.loadingId ? 1 : 4)) {
      var w = thumbWant.filter(function (x) { return !thumbOn[x.e.tenc]; })[0];
      if (!w) {
        return;
      }
      thumbFetch(w.e);
    }
  }

  function thumbFetch(e) {
    var f = e.tenc;
    var again = false;
    thumbOn[f] = true;
    thumbBusy++;
    /* the address carries the content number, so the browser may keep the file */
    fetch(f + '?v=' + e.tv + encodeURIComponent(GATE.salt.slice(0, 8))).then(function (r) {
      if (!r.ok) {
        throw new Error('fetch ' + r.status);
      }
      return r.arrayBuffer();
    }).catch(function (err) {
      again = !thumbFail[f];
      throw err;
    }).then(function (buf) {
      return decryptBuf(KEY, buf);
    }).then(function (plain) {
      thumbGot[f] = URL.createObjectURL(new Blob([plain], { type: 'image/png' }));
    }).catch(function () {
      /* the card keeps its plain color; asked for again the next time it is scrolled into view */
    }).then(function () {
      thumbBusy--;
      thumbFail[f] = again;
      if (again) {
        /* once more in 2 seconds, through the same line; not fetched if nothing waits for it by then */
        setTimeout(function () {
          thumbOn[f] = false;
          thumbFail[f] = thumbWant.some(function (w) { return w.e.tenc === f; });
          thumbNext();
        }, 2000);
        thumbNext();
        return;
      }
      thumbOn[f] = false;
      thumbWant = thumbWant.filter(function (w) {
        if (w.e.tenc !== f) {
          return true;
        }
        if (thumbGot[f]) {
          w.put(thumbGot[f]);
        }
        return false;
      });
      thumbNext();
    });
  }

  /* a card came near the visible part, or left it: then it no longer has to wait in line */
  function thumbNear(img, e, near) {
    thumbWant = thumbWant.filter(function (w) { return w.img !== img; });
    if (!near || img.getAttribute('src')) {
      return;
    }
    var url = thumbNow(e);
    if (url) {
      img.src = url;
      return;
    }
    thumbWant.push({ e: e, img: img, put: function (u) { img.src = u; } });
    thumbNext();
  }

  /* box: the element that really scrolls */
  function lazyThumb(img, e, box) {
    var url = thumbNow(e);
    if (url) {
      if (!e.tenc) {
        img.setAttribute('loading', 'lazy');
      }
      img.src = url;
      return;
    }
    if (window.IntersectionObserver) {
      if (!box.fmpxSpy) {
        box.fmpxSpy = new IntersectionObserver(function (list) {
          list.forEach(function (x) { thumbNear(x.target, x.target.fmpxFilm, x.isIntersecting); });
        }, { root: box, rootMargin: '300px 0px' });
      }
      img.fmpxFilm = e;
      box.fmpxSpy.observe(img);
      return;
    }
    /* very old browsers: look every half second */
    if (!thumbLate) {
      thumbLate = [];
      setInterval(thumbLook, 500);
    }
    thumbLate.push({ img: img, e: e, box: box, near: false });
  }

  function thumbLook() {
    thumbLate = thumbLate.filter(function (x) { return document.body.contains(x.img) && !x.img.getAttribute('src'); });
    thumbLate.forEach(function (x) {
      var a = x.img.getBoundingClientRect();
      var b = x.box.getBoundingClientRect();
      var near = a.height > 0 && a.bottom > b.top - 300 && a.top < b.bottom + 300;
      if (near !== x.near) {
        x.near = near;
        thumbNear(x.img, x.e, near);
      }
    });
  }

  /* the picture behind the player; e null: none. A late picture is used only if the film is still the same */
  function setPoster(e) {
    var my = ++posterSeq;
    var url = e && thumbNow(e);
    thumbWant = thumbWant.filter(function (w) { return w.img; });
    if (url) {
      video.poster = url;
      return;
    }
    video.removeAttribute('poster');
    if (e) {
      thumbWant.unshift({
        e: e, img: null, put: function (u) {
          if (my === posterSeq) {
            video.poster = u;
          }
        }
      });
      thumbNext();
    }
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
    ui.select = sel;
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
    /* folding tabs (D.groups): one big button in the row, its small tabs in a strip under the row */
    ui.groups = (D.groups || []).map(function (g) {
      var sub = el('div', 'fmpx-px fmpx-subtabs', { id: 'fmpx-sub-' + g.id });
      sub.hidden = true;
      var gb = el('button', 'fmpx-btn fmpx-px fmpx-tab fmpx-tab-group', {
        type: 'button', role: 'tab', id: 'fmpx-tabg-' + g.id,
        'aria-controls': 'fmpx-sub-' + g.id, 'aria-selected': 'false', 'aria-expanded': 'false'
      }, timg(g.tab));
      gb.addEventListener('click', function () {
        if (st.fold === g.id) {
          fold(null);
          return;
        }
        if (g.levels.indexOf(st.level) < 0) {
          /* quiz and games are never remembered; while picking films there is no practice list */
          var pick = root.classList.contains('fmpx-m-pick');
          setLevel(tabMem(g.id, g.levels.filter(function (id) {
            return ui.panels[id] && !(pick && id === 'play') && !(id === 'lin' && (pick || !KEY2));
          })) || g.levels[0]);
        }
        fold(g.id);
      });
      return { id: g.id, levels: g.levels, btn: gb, sub: sub };
    });
    D.levels.forEach(function (lv) {
      var g = groupOf(lv.id);
      var host = g ? g.sub : tabs;
      if (g) {
        tabs.appendChild(g.btn);
      }
      var b = el('button', 'fmpx-btn fmpx-px fmpx-tab', {
        type: 'button', role: 'tab', id: 'fmpx-tab-' + lv.id,
        'aria-controls': 'fmpx-level-' + lv.id, 'aria-selected': 'false'
      }, timg(lv.text.tab));
      b.addEventListener('click', function () {
        setLevel(lv.id);
      });
      host.appendChild(b);
      ui.tabs[lv.id] = b;
    });
    /* all the practice pages in one list */
    var pracs = [];
    D.levels.forEach(function (lv) {
      pracs = pracs.concat(lv.practice || []);
    });
    if (pracs.length && groupOf('play')) {
      var pt = el('button', 'fmpx-btn fmpx-px fmpx-tab fmpx-tab-play', {
        type: 'button', role: 'tab', id: 'fmpx-tab-play',
        'aria-controls': 'fmpx-level-play', 'aria-selected': 'false'
      }, timg('tab_play'));
      pt.addEventListener('click', function () {
        setLevel('play');
      });
      ui.tabs.play = pt;
    }
    if (CL) {
      var ct = CL.tab();
      ct.addEventListener('click', function () {
        fold(null);
      });
      tabs.appendChild(ct);
    }
    /* 「測驗」分頁（綜合題庫）：和階的分頁同一排、放最後 */
    if (quizOn()) {
      var qt = el('button', 'fmpx-btn fmpx-px fmpx-tab fmpx-tab-quiz', {
        type: 'button', role: 'tab', id: 'fmpx-tab-quiz',
        'aria-controls': 'fmpx-level-quiz', 'aria-selected': 'false'
      }, timg('tab_quiz'));
      qt.addEventListener('click', function () {
        setLevel('quiz');
      });
      tabs.appendChild(qt);
      ui.tabs.quiz = qt;
    }
    /* games tab: only when the data has a games entry */
    if (gamesOn()) {
      var gt = el('button', 'fmpx-btn fmpx-px fmpx-tab fmpx-tab-games', {
        type: 'button', role: 'tab', id: 'fmpx-tab-games',
        'aria-controls': 'fmpx-level-games', 'aria-selected': 'false'
      }, timg('tab_games'));
      gt.addEventListener('click', function () {
        setLevel('games');
      });
      tabs.appendChild(gt);
      ui.tabs.games = gt;
    }
    row.appendChild(tabs);
    ui.tabrow = row;
    /* inside a strip the order is the one in D.groups */
    ui.groups.forEach(function (g) {
      g.levels.forEach(function (id) {
        if (ui.tabs[id]) {
          g.sub.appendChild(ui.tabs[id]);
        }
      });
      row.appendChild(g.sub);
    });
    ui.count = el('div', 'fmpx-count', { 'aria-live': 'polite' });
    row.appendChild(ui.count);
    head.appendChild(row);
    sel.appendChild(head);

    var levels = el('div', 'fmpx-levels');
    D.levels.forEach(function (lv) {
      var p = el('div', 'fmpx-level', { role: 'tabpanel', id: 'fmpx-level-' + lv.id, 'aria-labelledby': 'fmpx-tab-' + lv.id });
      p.hidden = true;
      if (lv.text.banner) {
        p.appendChild(el('div', 'fmpx-banner', null, timg(lv.text.banner)));
      }
      if (!lv.seasons.length && lv.id !== 'lin') {
        p.appendChild(el('div', 'fmpx-notyet-box fmpx-px', null, timg('ui_level_notyet')));
      }
      fillLevel(p, lv);
      if (lv.practice) {
        p.appendChild(buildPractice(lv.practice));
      }
      levels.appendChild(p);
      ui.panels[lv.id] = p;
    });
    if (ui.tabs.play) {
      var pp = el('div', 'fmpx-level', { role: 'tabpanel', id: 'fmpx-level-play', 'aria-labelledby': 'fmpx-tab-play' }, buildPractice(pracs));
      pp.hidden = true;
      levels.appendChild(pp);
      ui.panels.play = pp;
    }
    if (quizOn()) {
      var qp = el('div', 'fmpx-level fmpx-qpanel', { role: 'tabpanel', id: 'fmpx-level-quiz', 'aria-labelledby': 'fmpx-tab-quiz' });
      qp.hidden = true;
      /* 左欄只放簡短說明；選題數和做題在右邊那一大塊（ui.qbank，橫式蓋在播放區上、直式蓋在頁首下面） */
      qp.appendChild(el('div', 'fmpx-qintro', null,
        timg('quiz_ui_bank_title'), timg('quiz_ui_count'), timg('quiz_ui_pick_hint'), timg('quiz_ui_intro')));
      levels.appendChild(qp);
      ui.panels.quiz = qp;
      ui.qbank = el('div', 'fmpx-qbank', { role: 'region', 'aria-label': '綜合題庫' });
      ui.qbank.hidden = true;
      bankQ = newQuiz('bank', ui.qbank);
    }
    if (gamesOn()) {
      var gp = el('div', 'fmpx-level fmpx-gpanel', { role: 'tabpanel', id: 'fmpx-level-games', 'aria-labelledby': 'fmpx-tab-games' });
      gp.hidden = true;
      levels.appendChild(gp);
      ui.panels.games = gp;
      ui.gbank = el('div', 'fmpx-qbank fmpx-gbank', { role: 'region', 'aria-label': 'games' });
      ui.gbank.hidden = true;
    }
    sel.appendChild(levels);
    return sel;
  }

  function fillLevel(p, lv) {
    lv.seasons.forEach(function (s) {
      var sec = el('section', 'fmpx-season', { 'aria-label': s.name });
      sec.appendChild(el('h2', '', null, timg(s.text.name)));
      var grid = el('div', 'fmpx-grid');
      s.episodes.forEach(function (e) {
        levelOf[e.id] = lv.id;
        grid.appendChild(buildCard(e));
      });
      sec.appendChild(grid);
      p.appendChild(sec);
    });
  }

  /* isTop：放在頂端「可以看的」那一區的卡（捲動定位、回選關時的焦點都用它） */
  function buildCard(e, isTop) {
    var card;
    if (e.done) {
      films[e.id] = e;
      var secs = e.versions.map(function (v) {
        return v.label + ' ' + Math.round(v.sec) + ' 秒';
      }).join('，');
      card = el('button', 'fmpx-card fmpx-px', {
        type: 'button', 'data-ep': e.id, 'aria-label': (e.no || e.id) + ' ' + e.title + '，' + secs
      });
      var th = el('img', 'fmpx-thumb', { alt: '', draggable: 'false' });
      lazyThumb(th, e, ui.select);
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
        role: 'img', 'aria-label': (e.no || e.id) + ' ' + e.title + '，還沒做'
      });
      card.appendChild(el('div', 'fmpx-card-top', null, timg(e.text.no, 1, ''), timg(e.text.title, 1, '')));
      card.appendChild(el('div', 'fmpx-card-bot', null, timg('ui_notyet', 1, '')));
    }
    return card;
  }

  function groupOf(id) {
    return ui.groups.filter(function (g) { return g.levels.indexOf(id) >= 0; })[0] || null;
  }

  /* open the strip of this group (null: put all strips away); the list stays as it is */
  function fold(gid) {
    st.fold = gid;
    ui.tabrow.classList.toggle('fmpx-unfold', !!gid);
    ui.groups.forEach(function (g) {
      g.btn.setAttribute('aria-expanded', g.id === gid ? 'true' : 'false');
      g.sub.hidden = g.id !== gid;
    });
    /* the quiz and games blocks start right under the header */
    if (st.level === 'quiz' || st.level === 'games') {
      layout();
    }
  }

  /* which tab was used last, this device only. name: a group id, or 'at' (used again only after a reload) */
  function tabMem(name, ids, val) {
    var k = 'fmpx-tab-' + name;
    try {
      if (val) {
        localStorage.setItem(k, val);
      }
      var v = localStorage.getItem(k);
      return ids.indexOf(v) >= 0 ? v : null;
    } catch (err) {
      return null;
    }
  }

  function isReload() {
    var p = window.performance;
    var n = p && p.getEntriesByType && p.getEntriesByType('navigation')[0];
    return n ? n.type === 'reload' : !!(p && p.navigation && p.navigation.type === 1);
  }

  function setLevel(id) {
    if (id === 'quiz' && !ui.tabs.quiz) {
      return;
    }
    if (id === 'games' && !ui.tabs.games) {
      return;
    }
    if (id === 'play' && !ui.tabs.play) {
      return;
    }
    if (id === 'lin' && !KEY2) {
      openLin();
      return;
    }
    var g = groupOf(id);
    if (id !== 'quiz' && id !== 'games') {
      st.lastLevel = id;
      if (id !== 'play' && id !== 'lin') {
        st.lastList = id;
      }
      tabMem('at', [], id);
      if (g) {
        tabMem(g.id, [], id);
      }
    }
    /* st.fold is undefined only while the site is starting */
    var same = g && st.fold !== undefined && g === groupOf(st.level);
    st.level = id;
    ui.groups.forEach(function (x) {
      x.btn.setAttribute('aria-selected', x === g ? 'true' : 'false');
    });
    /* moving inside one group leaves its strip as it is, open or put away */
    if (!same) {
      fold(g && g.id);
    }
    if (ui.tabs.play) {
      var pon = id === 'play';
      ui.tabs.play.setAttribute('aria-selected', pon ? 'true' : 'false');
      ui.panels.play.hidden = !pon;
      if (pon) {
        ui.count.innerHTML = '';
        ui.select.scrollTop = 0;
      }
    }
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
    if (ui.tabs.quiz) {
      var qon = id === 'quiz';
      ui.tabs.quiz.setAttribute('aria-selected', qon ? 'true' : 'false');
      ui.panels.quiz.hidden = !qon;
      ui.qbank.hidden = !qon;
      root.classList.toggle('fmpx-qmode', qon);
      if (!qon) {
        root.classList.remove('fmpx-qfull');
      } else if (bankQ.card) {
        root.classList.toggle('fmpx-qfull', !!bankQ.wide);
      }
      if (qon) {
        ui.count.innerHTML = '';
        if (TX.quiz_ui_count && quizTotal() > 0) {
          ui.count.appendChild(timg('quiz_ui_count'));
        }
        ui.select.scrollTop = 0;
        /* 右邊那一塊蓋住播放區：正在播就先停 */
        if (video && !video.paused) {
          video.pause();
        }
        if (!bankQ.card) {
          renderQuiz(bankQ);
        }
        layout();
      }
    }
    if (ui.tabs.games) {
      var gon = id === 'games';
      ui.tabs.games.setAttribute('aria-selected', gon ? 'true' : 'false');
      ui.panels.games.hidden = !gon;
      ui.gbank.hidden = !gon;
      root.classList.toggle('fmpx-qmode', gon || id === 'quiz');
      root.classList.toggle('fmpx-gmode', gon);
      if (gon) {
        ui.count.innerHTML = '';
        ui.select.scrollTop = 0;
        if (video && !video.paused) {
          video.pause();
        }
        mountGames();
        layout();
      }
    }
  }

  /* the games iframe is created the first time the tab is opened */
  function mountGames() {
    if (ui.gMounted || !window.FMPX_GAMES) {
      return;
    }
    ui.gMounted = true;
    clearGFail();
    var g = D.games;
    var opts = g.enc ? {
      load: function () {
        return getBuf(g.enc + '?v=' + encodeURIComponent(GATE.salt.slice(0, 8))).then(function (buf) {
          return decryptBuf(KEY, buf);
        });
      }
    } : { src: g.src };
    window.FMPX_GAMES.mount(ui.gbank, opts).catch(function () {
      ui.gMounted = false;
      showGFail();
    });
  }

  /* 遊戲包載入失敗：不留空框，顯示現有的「載入失敗，請再點一次」字圖；再點遊戲分頁會重試 */
  function clearGFail() {
    var old = ui.gbank.querySelector('.fmpx-gfail');
    if (old) {
      ui.gbank.removeChild(old);
    }
  }

  function showGFail() {
    clearGFail();
    if (TX.gate_loadfail) {
      ui.gbank.appendChild(el('div', 'fmpx-gfail', null, timg('gate_loadfail', 2)));
    }
  }

  /* ---------------- practice pages (bottom of a level tab) ----------------
     No page content here. The page is fetched and unlocked only when its start button is pressed. */
  var prac = null;

  function buildPractice(list) {
    var sec = el('section', 'fmpx-season', { 'aria-label': TX.prac_title.alt });
    sec.appendChild(el('h2', '', null, timg('prac_title')));
    list.forEach(function (p) {
      var card = el('div', 'fmpx-pcard fmpx-px', null, timg(p.text.name), timg(p.text.desc));
      if (p.teach.length) {
        card.appendChild(timg('prac_teach'));
        p.teach.forEach(function (id) {
          var b = el('button', 'fmpx-btn fmpx-px fmpx-pteach', { type: 'button', 'data-teach': id },
            timg('icon_play', 1, ''), timg('prac_film_' + id));
          b.addEventListener('click', function () {
            selectFilm(id, { play: true, from: b });
          });
          card.appendChild(b);
        });
      }
      var go = el('button', 'fmpx-btn fmpx-px fmpx-hot fmpx-pgo', { type: 'button', 'data-practice': p.id }, timg('prac_go'));
      go.addEventListener('click', function () {
        openPractice(p, go);
      });
      card.appendChild(go);
      sec.appendChild(card);
    });
    return sec;
  }

  function openPractice(p, btn) {
    if (prac) {
      return;
    }
    video.pause();
    /* two label shapes: one line for the top bar, two lines for the side rail (phone held sideways) */
    var back = el('button', 'fmpx-btn fmpx-px fmpx-pback', { type: 'button', 'aria-label': TX.prac_back.alt },
      timg('icon_left', 1, ''), timg('prac_back', 1, ''), timg('prac_back2', 1, ''));
    back.addEventListener('click', closePractice);
    var body = el('div', 'fmpx-pbody');
    var box = el('div', 'fmpx-pover', { role: 'dialog', 'aria-modal': 'true', 'aria-label': TX[p.text.name].alt },
      el('div', 'fmpx-pbar', null, back), body);
    prac = { box: box, btn: btn };
    root.appendChild(box);
    root.classList.add('fmpx-pon');
    back.focus();
    loadPractice(p, body, prac);
  }

  function loadPractice(p, body, me) {
    var f = el('iframe', 'fmpx-pframe', { title: TX[p.text.name].alt });
    body.innerHTML = '';
    if (!p.enc) {
      f.src = p.src;
      body.appendChild(f);
      return;
    }
    body.appendChild(el('div', 'fmpx-pmsg fmpx-blink', null, timg('gate_loading')));
    getBuf(p.enc + '?v=' + p.v).then(function (buf) {
      return decryptBuf(KEY, buf);
    }).then(function (plain) {
      if (prac !== me) {
        return;
      }
      body.innerHTML = '';
      /* the overlay already keeps clear of the notch, so the page must not add the same margins again */
      f.srcdoc = fromUtf8(plain).replace('</head>', '<style>:root{--sl:0px;--sr:0px;--sb:0px;--st:0px}</style></head>');
      body.appendChild(f);
    }).catch(function () {
      if (prac !== me) {
        return;
      }
      body.innerHTML = '';
      var again = el('button', 'fmpx-btn fmpx-px fmpx-pmsg', { type: 'button' }, timg('gate_loadfail'));
      again.addEventListener('click', function () {
        loadPractice(p, body, me);
      });
      body.appendChild(again);
    });
  }

  function closePractice() {
    var me = prac;
    prac = null;
    root.removeChild(me.box);
    root.classList.remove('fmpx-pon');
    if (me.gate) {
      layout();
    }
    focusBack(me.btn);
  }

  /* back to the button that was pressed; the list itself never scrolled, "nearest" only matters after a rotation */
  function focusBack(b) {
    try {
      b.focus({ preventScroll: true });
      b.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      b.focus();
    }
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
    ui.ccText = el('div', 'fmpx-cct');
    ui.cc = el('div', 'fmpx-cc', null, ui.ccText);
    ui.cc.hidden = true;
    screen.appendChild(ui.cc);
    ui.empty = el('div', 'fmpx-empty', null,
      el('div', 'fmpx-blink', null, timg('icon_left', 3, '')),
      timg('ui_pick'),
      timg('ui_pick_hint'));
    screen.appendChild(ui.empty);
    ui.bigText = timg('ui_tap_play', 1, '');
    ui.big = el('div', 'fmpx-big', { 'aria-hidden': 'true' },
      el('div', 'fmpx-bigbox fmpx-px', null, timg('icon_play', 4, ''), ui.bigText));
    screen.appendChild(ui.big);
    /* 上鎖版下載、解開影片時的進度（失敗時換成「載入失敗，請再點一次」） */
    ui.wait = waitBox();
    ui.loading = el('div', 'fmpx-big fmpx-loading', { 'aria-live': 'polite' },
      el('div', 'fmpx-bigbox fmpx-px', null, ui.wait.box));
    ui.loading.hidden = true;
    screen.appendChild(ui.loading);
    /* 「想多看一點」：播完才疊在影片下半部，最多兩個，按了跳到那一集 */
    ui.links = el('div', 'fmpx-links', { role: 'group', 'aria-label': '想多看一點' });
    ui.links.hidden = true;
    screen.appendChild(ui.links);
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
    /* 影片後面的選擇題：蓋在播放區上（含左右留邊），做完或跳過才拿掉 */
    ui.qlayer = el('div', 'fmpx-qlayer');
    ui.qlayer.hidden = true;
    stage.appendChild(ui.qlayer);
    pl.appendChild(stage);
    /* one line under a landscape film, phone held upright only (see layout) */
    ui.wideTip = el('div', 'fmpx-widetip', null, timg('ui_wide'));
    ui.wideTip.hidden = true;
    pl.appendChild(ui.wideTip);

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
    r2.appendChild(ui.back);
    r2.appendChild(ui.restart);
    r2.appendChild(ui.prev);
    r2.appendChild(ui.play);
    r2.appendChild(ui.next);
    ui.speedText = el('img', 'fmpx-t', { alt: '', draggable: 'false' });
    ui.speed = el('button', 'fmpx-btn fmpx-px fmpx-speed', { type: 'button' }, ui.speedText);
    ui.speed.addEventListener('click', nextRate);
    renderRate();
    r2.appendChild(ui.speed);
    /* 「做題目」：不用等播完，直接做這一支的題目（這一支沒有題目就不顯示） */
    /* 題庫是空的：這顆鈕就藏起來，也不放字圖 */
    ui.qdo = el('button', 'fmpx-btn fmpx-px fmpx-qdo', { type: 'button' }, quizOn() ? timg('quiz_ui_do') : null);
    ui.qdo.addEventListener('click', openEpQuiz);
    ui.qdo.hidden = true;
    r2.appendChild(ui.qdo);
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

  /* ---------------- 大字幕 ----------------
     v.cc 只在上鎖的 pack 裡，一筆＝[開始秒, 結束秒, 字（\n 分行）, [[第幾行, 起, 迄, 亮, 暗], …]]。
     沒有 v.cc 就不畫、版面照舊。
     cover：蓋住片裡的小字；side：直片右邊的空位；under：橫片下面的空位 */
  var CC_MAX = 72;    /* 字最大幾點 */
  var CC_LINE = 1.36; /* 行高，跟 css 的 .fmpx-cct 一樣；都照兩行留高度 */
  var CC_BAND = 231 / 1920; /* 直片字幕帶的上緣到片子底，佔片高多少 */
  var CC_GAP = 0.3;   /* 兩句中間空不到這麼久就不收 */
  var cc = { list: [], mode: '', size: 0, w: 0, at: -1, marks: [], raf: 0 };

  function ccAt(t) {
    for (var i = cc.list.length - 1; i >= 0; i--) {
      if (t >= cc.list[i][0]) {
        var next = cc.list[i + 1];
        return (t < cc.list[i][1] || (next && next[0] - cc.list[i][1] < CC_GAP)) ? i : -1;
      }
    }
    return -1;
  }

  function ccShow(i) {
    cc.at = i;
    cc.marks = [];
    ui.ccText.innerHTML = '';
    ui.cc.classList.toggle('fmpx-cc-none', i < 0);
    if (i < 0) {
      return;
    }
    cc.list[i][2].split('\n').forEach(function (line, n) {
      var row = el('div');
      var x = 0;
      cc.list[i][3].forEach(function (m) {
        if (m[0] !== n) {
          return;
        }
        row.appendChild(document.createTextNode(line.slice(x, m[1])));
        var b = el('span');
        b.appendChild(document.createTextNode(line.slice(m[1], m[2])));
        row.appendChild(b);
        cc.marks.push([b, m[3], m[4]]);
        x = m[2];
      });
      row.appendChild(document.createTextNode(line.slice(x)));
      ui.ccText.appendChild(row);
    });
    /* 有一行太長：這一句整個縮到剛好放得下 */
    ui.ccText.style.fontSize = cc.size + 'px';
    var w = ui.ccText.offsetWidth + 1;
    if (w > cc.w) {
      ui.ccText.style.fontSize = Math.floor(cc.size * cc.w / w * 10) / 10 + 'px';
    }
  }

  function ccDraw() {
    /* 做題目時也收起來，免得看著字幕作答 */
    var on = cc.mode && !epQ && !st.loadingId && !st.loadFailed;
    var t = video.currentTime || 0;
    var i = on ? ccAt(t) : -1;
    if (i !== cc.at) {
      ccShow(i);
    }
    if (i >= 0) {
      /* 兩句中間的空檔：顏色照上一句結尾 */
      t = Math.min(t, cc.list[i][1] - 0.001);
      cc.marks.forEach(function (m) {
        m[0].className = t >= m[1] && t < m[2] ? 'fmpx-cc-y' : '';
      });
    }
  }

  /* 播放時每一格畫面看一次（timeupdate 一秒只有四次，會慢半拍） */
  function ccTick() {
    cc.raf = 0;
    ccDraw();
    if (cc.mode && !video.paused && !video.ended) {
      cc.raf = window.requestAnimationFrame(ccTick);
    }
  }

  function ccKick() {
    if (cc.raf) {
      ccDraw();
    } else {
      ccTick();
    }
  }

  /* 量版面之前先把大字拿開 */
  function ccOff() {
    cc.mode = '';
    ui.cc.hidden = true;
    ui.stage.style.marginBottom = '';
    root.classList.remove('fmpx-ccs', 'fmpx-ccslim');
  }

  function ccLayout(vw, vh, sw, sh, frame, fullOn, wide) {
    cc.list = (st.cur && verOf(films[st.cur], st.ver).cc) || [];
    cc.at = -2;
    if (!cc.list.length) {
      return;
    }
    var host = ui.screen;
    var h;
    /* 手機直放時螢幕框會被擠窄幾點，影片上下就多出黑邊：照畫面上真的寬度算 */
    var fw = Math.min(sw, video.offsetWidth);
    if (wide) {
      h = vh - sh - frame * 2 - 12 * U;
      if (!fullOn || !st.land) {
        h -= ui.ctrl.offsetHeight + 4 * U + (fullOn ? 0 : ui.top.offsetHeight + 7 * U)
          + (ui.wideTip.hidden ? 0 : ui.wideTip.offsetHeight + 4 * U);
      }
      cc.w = fw;
      cc.size = Math.min(CC_MAX, fw / 12.2, h / 2 / CC_LINE);
      /* 片裡的字是片寬的 1/30；放大不到兩成就不畫 */
      if (cc.size < fw / 30 * 1.2) {
        return;
      }
      cc.mode = 'under';
      h = Math.ceil(cc.size * CC_LINE * 2);
      ui.stage.style.marginBottom = (h + 4 * U) + 'px';
    } else {
      cc.mode = 'cover';
      cc.w = fw * 0.97;
      cc.size = fw * 0.07; /* 片裡的字是片寬的 0.05 */
      h = fw * 16 / 9;
      h = Math.ceil(Math.max(0, (sh - h) / 2) + h * CC_BAND);
      if (fullOn && st.land) {
        root.classList.add('fmpx-ccs');
        var cs = window.getComputedStyle(ui.player);
        var w = vw - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - sw - frame * 2 - 12 * U;
        var room = function () {
          return (vh - ui.ctrl.offsetHeight - 14 * U) / 2 / CC_LINE;
        };
        var most = Math.min(CC_MAX, w / 13);
        if (room() < most) {
          /* 矮螢幕放影片單：先不列「下一段」 */
          root.classList.add('fmpx-ccslim');
        }
        most = Math.min(most, room());
        if (most > cc.size) {
          cc.mode = 'side';
          cc.size = most;
          cc.w = Math.min(w, most * 13);
          h = Math.ceil(most * CC_LINE * 2);
          host = ui.ctrl;
          root.style.setProperty('--fmpx-ccx', Math.max(0, cc.w - parseFloat(root.style.getPropertyValue('--fmpx-cw'))) + 'px');
        } else {
          root.classList.remove('fmpx-ccs', 'fmpx-ccslim');
        }
      }
    }
    if (ui.cc.parentNode !== host || host === ui.ctrl) {
      /* 放在影片裡時要在「載入中」和大播放鈕的下面 */
      host.insertBefore(ui.cc, host === ui.ctrl ? null : ui.empty);
    }
    ui.cc.className = 'fmpx-cc fmpx-cc-' + cc.mode;
    ui.cc.style.width = cc.mode === 'side' ? cc.w + 'px' : '';
    ui.cc.style.height = h + 'px';
    ui.cc.hidden = false;
  }

  /* ---------------- 版面 ---------------- */
  /* landscape film (1920x1080)? all the others are 9:16 */
  function isWide() {
    if (!st.cur) {
      return false;
    }
    var v = verOf(films[st.cur], st.ver);
    return v.w > v.h;
  }

  /* screen size for a landscape film; portrait films never come here. Returns [width, height] */
  function wideSize(vw, vh, pad, frame, fullOn) {
    var w;
    var h;
    if (fullOn && st.land) {
      /* film on the left, a narrow column of buttons on the right; keep clear of the notch (padding is set in css) */
      var cs = window.getComputedStyle(ui.player);
      var col = 90 * U;
      w = vw - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - col - 8 * U - frame * 2;
      h = vh - frame * 2 - 8 * U;
      root.style.setProperty('--fmpx-cw', col + 'px');
    } else {
      w = (st.land ? parseFloat(root.style.getPropertyValue('--fmpx-pw')) : vw) - (fullOn ? 0 : pad * 2) - frame * 2;
      h = Math.max(160, vh - ui.top.offsetHeight - ui.ctrl.offsetHeight - pad * 2 - frame * 2 - 7 * U);
      if (!st.land) {
        root.style.setProperty('--fmpx-cw', (w + frame * 2) + 'px');
      }
    }
    w = Math.floor(Math.min(w, h * 16 / 9));
    return [w, Math.floor(w * 9 / 16)];
  }

  function layout() {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var wasLand = st.land;
    st.land = vw > vh;
    var fullOn = fullActive();
    root.classList.toggle('fmpx-full', fullOn);
    ccOff();
    if (ui.fullBtn) { ui.fullBtn.firstChild.textContent = fullOn ? '縮小' : '全版面'; }
    var newU = prac && prac.gate ? gateU(vw, vh) : pickU(vw, vh);
    root.classList.toggle('fmpx-gate-row', st.land);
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
    if (fullOn) {
      if (st.land) {
        /* 橫放：影片貼滿高度，控制列放右邊 */
        sh = vh - frame * 2 - 8 * U;
        sw = Math.floor(sh * 9 / 16);
        root.style.setProperty('--fmpx-cw', Math.max(ctrlMin, Math.min(208 * U, vw - sw - frame * 2 - 12 * U)) + 'px');
      } else {
        /* 直放：控制列放影片下面、不蓋字幕；先留現在高度，算完寬度再量一次 */
        for (var fp = 0; fp < 2; fp++) {
          sh = Math.min(vh - ui.ctrl.offsetHeight - 10 * U - frame * 2, Math.floor((vw - frame * 2) * 16 / 9));
          sw = Math.floor(sh * 9 / 16);
          root.style.setProperty('--fmpx-cw', (sw + frame * 2) + 'px');
        }
      }
      root.classList.remove('fmpx-gutter');
      root.classList.remove('fmpx-gutter-wide');
    }
    var wide = isWide();
    root.classList.toggle('fmpx-wide', wide);
    ui.wideTip.hidden = !(wide && !st.land && vw < 600);
    if (wide) {
      root.classList.remove('fmpx-gutter');
      root.classList.remove('fmpx-gutter-wide');
      var ws = wideSize(vw, vh, pad, frame, fullOn);
      sw = ws[0];
      sh = ws[1];
    }
    root.style.setProperty('--fmpx-sw', sw + 'px');
    root.style.setProperty('--fmpx-sh', sh + 'px');
    ccLayout(vw, vh, sw, sh, frame, fullOn, wide);
    if (ui.links) {
      updateLinks();
    }
    /* 測驗那一大塊：橫式時從右邊蓋住播放區、比播放區寬（左欄留 4 成給說明和分頁）；
       直式時蓋在頁首下面、整個寬度 */
    if (ui.qbank || ui.gbank) {
      root.style.setProperty('--fmpx-qw', Math.max(pw || 0, Math.round(vw * 0.6)) + 'px');
      root.style.setProperty('--fmpx-headh', (ui.select.firstChild.offsetHeight || 0) + 'px');
    }
    /* 畫面大小變了：題目卡重新算要放大幾倍 */
    if (epQ) {
      epQ.kq = 0;
    }
    if (bankQ) {
      bankQ.kq = 0;
    }
    fitQuiz(epQ);
    if (st.level === 'quiz') {
      if (bankQ.card && bankQ.list && !bankQ.done && bankQ.wide !== st.land) {
        /* 轉向了：做題卡片在兩欄和直排之間換（renderQuiz 會自己算大小） */
        renderQuiz(bankQ);
      } else {
        fitQuiz(bankQ);
      }
    }
    if (CL) {
      CL.layout();
    }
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
    /* fresh：從上課的牆點的；上次沒載成功就重抓 */
    var changed = st.cur !== id || st.ver !== v.key || !!(opts.fresh && st.loadFailed);
    closeEpQuiz();
    /* 同一支在「可以看的」和下面季裡各有一張卡，兩張都標黃 */
    (cardsOf[st.cur] || []).forEach(function (c) {
      c.classList.remove('fmpx-cur');
      c.removeAttribute('aria-current');
    });
    st.cur = id;
    st.ver = v.key;
    /* opts.from: opened from a practice card; stay on this tab and come back to that button */
    st.from = opts.from || null;
    /* 正在「測驗」分頁時不把分頁換走（橫式時右邊播片、左邊照樣做題） */
    if (!(CL && CL.playing()) && !st.from && st.level !== 'quiz' && st.level !== 'games' && levelOf[id] !== st.level) {
      setLevel(levelOf[id]);
    }
    ui.qdo.hidden = !epHasQuiz(id);
    (cardsOf[id] || []).forEach(function (c) {
      c.classList.add('fmpx-cur');
      c.setAttribute('aria-current', 'true');
    });
    var waitLoad = false;
    if (changed) {
      /* the card picture is an upright cut-out, so it cannot be the poster of a wide film */
      setPoster(v.w > v.h ? null : e);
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
    renderLinks(e);
    renderNav();
    renderProgress();
    writeHash();
    if (opts.play) { st.dismissed = false; }
    if (!st.land && st.level !== 'games') {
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
    if (CL && CL.step(d)) {
      return;
    }
    var ord = orderNow();
    var i = ord.indexOf(st.cur);
    var j = i + d;
    if (i < 0 || j < 0 || j >= ord.length) {
      return;
    }
    selectFilm(ord[j], { play: true, scroll: st.land });
  }

  function closeOverlay() {
    video.pause();
    st.open = false;
    st.dismissed = true;
    root.classList.remove('fmpx-open');
    layout();
    ui.links.hidden = true;
    if (CL && CL.playing()) {
      CL.back();
      return;
    }
    if (st.from) {
      focusBack(st.from);
      return;
    }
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

  /* 「想多看一點」只在播完停住時出現；拖時間、做題目、回選關時收起來 */
  function updateLinks() {
    ccKick();
    ui.links.hidden = !(ui.links.firstChild && st.ended && !st.dragging && !epQ && (st.land || st.open));
    if (ui.links.hidden) {
      return;
    }
    /* 影片窄（手機橫放、矮螢幕）：字圖改用 1 倍，按鈕才不會超出影片 */
    var imgs = ui.links.querySelectorAll('img[data-fmpx-k]');
    for (var i = 0; i < imgs.length; i++) {
      var t = TX[imgs[i].getAttribute('data-fmpx-k')];
      var wide = t && (t.w + 10) * U > ui.links.clientWidth;
      imgs[i].setAttribute('data-fmpx-m', String(wide ? 1 / U : 1));
      sizeImg(imgs[i]);
    }
  }

  function setEnded(on) {
    st.ended = on;
    updateLinks();
    var canNext = st.cur && orderNow().indexOf(st.cur) < orderNow().length - 1;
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

  function renderLinks(e) {
    ui.links.innerHTML = '';
    ui.links.hidden = true;
    var ids = SHOW_END_LINKS ? (e.links || []).filter(function (id) { return films[id]; }) : [];
    ids.forEach(function (id) {
      var b = el('button', 'fmpx-btn fmpx-px', { type: 'button', 'data-link': id }, timg(films[id].text.link, 1, null));
      b.addEventListener('click', function (ev) {
        /* 不要讓點擊傳到影片畫面（會變成重播） */
        ev.stopPropagation();
        selectFilm(id, { play: true, scroll: st.land });
      });
      ui.links.appendChild(b);
    });
  }

  function renderNav() {
    var i = orderNow().indexOf(st.cur);
    var hasPrev = i > 0;
    var hasNext = i >= 0 && i < orderNow().length - 1;
    ui.prev.disabled = !hasPrev;
    ui.next.disabled = !hasNext;
    ui.sidePrev.disabled = !hasPrev;
    ui.sideNext.disabled = !hasNext;
    ui.sidePrevT.innerHTML = '';
    ui.sideNextT.innerHTML = '';
    if (hasPrev) {
      var pe = films[orderNow()[i - 1]];
      ui.sidePrevT.appendChild(timg(pe.text.side, 1, ''));
      ui.sidePrev.setAttribute('aria-label', '上一支：' + pe.title);
    }
    if (hasNext) {
      var ne = films[orderNow()[i + 1]];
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
    updateLinks();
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
    applyRate();
    ['loadedmetadata', 'play', 'playing'].forEach(function (n) {
      video.addEventListener(n, applyRate);
    });
    video.addEventListener('play', function () {
      /* 做題途中又按了播放：題目收起來 */
      closeEpQuiz();
      renderPlayState();
    });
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
    ['seeking', 'seeked', 'timeupdate'].forEach(function (n) {
      video.addEventListener(n, ccKick);
    });
    video.addEventListener('seeking', function () {
      if (st.ended) {
        setEnded(false);
      }
    });
    video.addEventListener('ended', function () {
      /* 分成幾段的片：自己接下一段 */
      var e = films[st.cur];
      var nx = e.parts && e.versions[e.versions.indexOf(verOf(e, st.ver)) + 1];
      if (nx && !st.dragging) {
        selectFilm(e.id, { ver: nx.key, play: true });
        return;
      }
      setEnded(true);
      renderProgress(1);
      renderPlayState();
      if (CL && CL.playing()) {
        /* 上課：不出題，等一下自己回按鈕牆 */
        if (!st.dragging) {
          CL.ended();
        }
        return;
      }
      /* 播完：這一支有題目就出題 */
      if (!st.dragging && epHasQuiz(st.cur)) {
        openEpQuiz();
      }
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

  /* ---------------- 選擇題 ----------------
     影片後面：這一支的題目，二選一（mode 'ep'，蓋在播放區上）。
     「測驗」分頁：從做好的片的全部題目隨機抽，四選一（mode 'bank'）。
     出題、抽題的邏輯在 js/fmpx_quiz.js（window.FMPX_QUIZ）。字圖都是 build_site.py 先畫好的。 */
  var QZ = window.FMPX_QUIZ || null;
  var QSTORE = 'fmpx-quiz-v1';
  /* 題目卡寬幾個像素單位（題目一行 13 個字＝156，加邊框和留白） */
  var QW = 176;
  /* 橫式做題時兩欄卡片一共寬幾個單位（左欄題目 158＋間隔 6＋右欄選項 160＋留白） */
  var QW_WIDE = 330;
  var epQ = null;
  var bankQ = null;
  /* 排課選單（js/fmpx_class.js）；沒有那支程式就是 null，其他照舊 */
  var CL = null;

  /* 上一支、下一支照哪個順序：上課時照選單，平常照全站；第二道鎖裡面的片自己一個順序 */
  function orderNow() {
    return (CL && CL.order()) || (levelOf[st.cur] === 'lin' ? D.lin.order : D.order);
  }

  function gamesOn() {
    return !!(D && D.games && (D.games.src || D.games.enc));
  }

  function quizOn() {
    /* 題庫沒有題目（算做好的片）就整個關掉：沒有「測驗」分頁、沒有「做題目」、播完不出題 */
    return !!(QZ && D && D.quiz && D.quiz.episodes && QZ.enabled(D.quiz, D.order));
  }

  function epHasQuiz(id) {
    /* 影片後面要出的題（after !== false、最多 3 題）有 1 題以上才算 */
    return !!id && quizOn() && QZ.hasEpQuiz(D.quiz, id);
  }

  function quizTotal() {
    return quizOn() ? QZ.pool(D.quiz, D.order).length : 0;
  }

  /* 每支上次答對幾題，存在自己裝置的瀏覽器裡（不往外送） */
  function loadScores() {
    try {
      var m = JSON.parse(localStorage.getItem(QSTORE) || '{}');
      return (m && typeof m === 'object') ? m : {};
    } catch (err) {
      return {};
    }
  }

  function saveScore(ep, s, n) {
    try {
      var m = loadScores();
      m[ep] = { s: s, n: n };
      localStorage.setItem(QSTORE, JSON.stringify(m));
    } catch (err) {
      /* 私密瀏覽等情況存不了，沒關係 */
    }
  }

  function newQuiz(mode, host) {
    return { mode: mode, host: host, card: null, list: null, i: 0, score: 0, picked: -1, done: false, k: U };
  }

  function qBtn(cls, key, fn) {
    var b = el('button', 'fmpx-btn fmpx-px' + (cls ? ' ' + cls : ''), { type: 'button' }, timg(key, 1, null));
    b.addEventListener('click', fn);
    return b;
  }

  /* 題目卡裡的字圖一律用 k 倍（k 由 fitQuiz 依可用的寬高決定），邊框也跟著 k */
  function applyQu(S, k) {
    S.k = k;
    S.card.style.setProperty('--fmpx-qu', String(k));
    var list = S.card.querySelectorAll('img[data-fmpx-k]');
    for (var i = 0; i < list.length; i++) {
      list[i].setAttribute('data-fmpx-m', String(k / U));
      sizeImg(list[i]);
    }
  }

  function fitQuiz(S) {
    if (!S || !S.card || !S.host.offsetWidth) {
      return;
    }
    var bank = S.mode === 'bank';
    /* 測驗那一大塊四周留 4 個單位（.fmpx-qbank 的 padding） */
    var pad = bank ? 8 * U : 0;
    var w = S.host.clientWidth - pad;
    var h = S.host.clientHeight - pad;
    var asking = !!(S.list && !S.done);
    /* 先照寬度放到最大（測驗最多比頁面大兩級、影片後面大一級）；橫式做題時兩欄卡片比較寬 */
    var k = Math.max(1, Math.min(U + (bank ? 2 : 1), Math.floor(w / (S.wide ? QW_WIDE : QW))));
    /* 做題途中只縮不放：一題一行、一題兩行時卡片不會忽大忽小 */
    if (asking && S.kq) {
      k = Math.min(k, S.kq);
    }
    applyQu(S, k);
    /* 高度放不下就縮一級（最小 1，再放不下就在框裡捲）；
       做題時多留 20 個單位給答錯時「正確答案」那一行，按下去之後才不會變小 */
    var reserve = asking ? 20 : 0;
    while (k > 1 && S.card.offsetHeight + reserve * k > h) {
      k--;
      applyQu(S, k);
    }
    if (asking) {
      S.kq = k;
    }
  }

  function renderQuiz(S) {
    S.host.innerHTML = '';
    var bankAsking = !!(S.mode === 'bank' && S.list && !S.done);
    /* 橫式（寬大於高）做測驗題：卡片改左右兩欄、蓋滿整個寬度，卡片變矮就能放更大 */
    S.wide = bankAsking && st.land;
    if (S.mode === 'bank') {
      root.classList.toggle('fmpx-qfull', S.wide);
    }
    var card = el('div', 'fmpx-quiz fmpx-px' + (S.wide ? ' fmpx-quiz-wide' : ''));
    S.card = card;
    var head = el('div', 'fmpx-qhead');
    if (bankAsking) {
      /* 測驗做題時：頁首放「第幾題／共幾題」（標題在左欄，省一行高度，字可以放大一級） */
      head.appendChild(timg('quiz_ui_pos_' + (S.i + 1) + '_' + S.list.length, 1, null));
    } else {
      head.appendChild(timg(S.mode === 'ep' ? 'quiz_ui_title_ep' : 'quiz_ui_bank_title', 1, null));
    }
    if (S.mode === 'ep' && !S.done) {
      head.appendChild(qBtn('fmpx-qsmall', 'quiz_ui_skip', closeEpQuiz));
    }
    /* 測驗做題時「不做了，回選單」放在卡片最下面（和頁首的「第幾題／共幾題」擺一行會擠出卡片） */
    card.appendChild(head);
    if (S.mode === 'bank' && !S.list) {
      renderPick(S, card);
    } else if (S.done) {
      renderDone(S, card);
    } else {
      renderQuestion(S, card);
    }
    S.host.appendChild(card);
    card.setAttribute('aria-label', S.mode === 'ep' ? '這一支的題目' : '綜合題庫');
    card.setAttribute('role', 'group');
    fitQuiz(S);
    if (root.classList.contains('fmpx-kbd')) {
      var f = card.querySelector('.fmpx-qopt, .fmpx-qbtns .fmpx-btn, .fmpx-qsizes .fmpx-btn:not([disabled])');
      if (f) {
        f.focus();
      }
    }
  }

  /* 測驗：先選這一輪做幾題（比不同主題數多的畫暗、不能點：一輪同一主題最多一題） */
  function renderPick(S, card) {
    var total = quizTotal();
    var topics = QZ.topicCount(D.quiz, D.order);
    if (!total) {
      /* 題庫空的時候整個「測驗」分頁不顯示，這裡只是保險 */
      return;
    }
    card.appendChild(el('div', 'fmpx-qline', null, timg('quiz_ui_count', 1, null)));
    card.appendChild(el('div', 'fmpx-qline', null, timg('quiz_ui_pick_hint', 1, null)));
    card.appendChild(el('div', 'fmpx-qline fmpx-qgap', null, timg('quiz_ui_pick_n', 1, null)));
    var grid = el('div', 'fmpx-qsizes', { role: 'group', 'aria-label': '這一輪要做幾題' });
    QZ.roundSizes(topics, D.quiz.sizes || [20, 30, 40, 50]).forEach(function (o) {
      var key = 'quiz_ui_n' + o.n;
      if (!TX[key]) {
        return;
      }
      /* 題庫夠才能點；數字字圖沒畫（題庫不夠）也當不能點 */
      var ok = o.ok && !!TX['quiz_ui_pos_1_' + o.n];
      var b = qBtn('', key, function () {
        startBank(S, o.n);
      });
      b.disabled = !ok;
      if (!ok) {
        b.setAttribute('aria-label', TX[key].alt + '（題庫還不夠）');
      }
      grid.appendChild(b);
    });
    card.appendChild(grid);
  }

  function startBank(S, n) {
    S.list = QZ.drawRound(D.quiz, D.order, n);
    S.i = 0;
    S.score = 0;
    S.picked = -1;
    S.done = false;
    renderQuiz(S);
  }

  function renderQuestion(S, card) {
    var it = S.list[S.i];
    var n = S.list.length;
    /* 兩欄時：左欄＝第幾題、出自哪一集、題目；右欄＝選項、答對答錯和下一題、不做了回選單 */
    var left = card;
    var right = card;
    if (S.wide) {
      left = el('div', 'fmpx-qcol fmpx-qcol-l');
      right = el('div', 'fmpx-qcol fmpx-qcol-r');
      left.appendChild(card.firstChild);
      card.appendChild(left);
      card.appendChild(right);
    }
    if (S.mode !== 'bank') {
      left.appendChild(el('div', 'fmpx-qline', null, timg('quiz_ui_pos_' + (S.i + 1) + '_' + n, 1, null)));
    }
    if (S.mode === 'bank' && films[it.ep]) {
      var fe = films[it.ep];
      left.appendChild(el('div', 'fmpx-qsrc', { 'aria-label': '出自 ' + (fe.no || it.ep) + ' ' + fe.title },
        el('div', 'fmpx-qsrc-row', null, timg('quiz_ui_from', 1, ''), timg(fe.text.no, 1, '')),
        timg(fe.text.head, 1, '')));
    }
    left.appendChild(el('div', 'fmpx-qq', null, timg(it.q.q, 1, null)));
    card = right;
    var opts = el('div', 'fmpx-qopts', { role: 'group', 'aria-label': '選項' });
    S.btns = [];
    it.choices.forEach(function (c, ci) {
      var b = el('button', 'fmpx-btn fmpx-px fmpx-qopt', { type: 'button' }, timg(c.key, 1, null));
      b.addEventListener('click', function () {
        answer(S, ci);
      });
      S.btns.push(b);
      opts.appendChild(b);
    });
    card.appendChild(opts);
    S.fbImg = timg('quiz_ui_ok', 1, '');
    S.fbNext = qBtn('', S.i + 1 < n ? 'quiz_ui_next' : 'quiz_ui_result', function () {
      nextQ(S);
    });
    S.fb = el('div', 'fmpx-qfb', { 'aria-live': 'polite' }, S.fbImg, S.fbNext);
    S.fb.style.visibility = 'hidden';
    card.appendChild(S.fb);
    if (S.mode === 'bank') {
      card.appendChild(el('div', 'fmpx-qfoot', null, qBtn('fmpx-qsmall', 'quiz_ui_quit', quitBank)));
    }
    /* 轉向後重畫同一題：已經作答的就照樣標出對錯 */
    if (S.picked >= 0) {
      showAnswer(S, false);
    }
  }

  function answer(S, ci) {
    if (S.picked >= 0) {
      return;
    }
    S.picked = ci;
    if (S.list[S.i].choices[ci].ok) {
      S.score++;
    }
    showAnswer(S, true);
  }

  /* 作答之後才在畫面上標對錯（作答前畫面上不先標示） */
  function showAnswer(S, focusNext) {
    var ci = S.picked;
    var it = S.list[S.i];
    var ok = it.choices[ci].ok;
    it.choices.forEach(function (c, j) {
      var b = S.btns[j];
      b.setAttribute('aria-disabled', 'true');
      if (c.ok) {
        b.classList.add('fmpx-qok');
        if (!ok) {
          /* 選錯：把正確的那個標出來 */
          b.appendChild(timg('quiz_ui_correct', 1, null));
        }
      } else if (j === ci) {
        b.classList.add('fmpx-qng');
      } else {
        b.classList.add('fmpx-qoff');
      }
    });
    setImgKey(S.fbImg, ok ? 'quiz_ui_ok' : 'quiz_ui_ng');
    S.fbImg.alt = TX[ok ? 'quiz_ui_ok' : 'quiz_ui_ng'].alt;
    S.fb.style.visibility = 'visible';
    if (!focusNext) {
      return;
    }
    fitQuiz(S);
    try {
      S.fbNext.focus({ preventScroll: true });
    } catch (err) {
      S.fbNext.focus();
    }
  }

  function nextQ(S) {
    S.i++;
    S.picked = -1;
    if (S.i >= S.list.length) {
      S.done = true;
      if (S.mode === 'ep') {
        saveScore(S.ep, S.score, S.list.length);
      }
    }
    renderQuiz(S);
    if (S.mode === 'bank') {
      ui.select.scrollTop = 0;
    }
  }

  function renderDone(S, card) {
    var n = S.list.length;
    card.appendChild(el('div', 'fmpx-qbig', null, timg('quiz_ui_done', 1, null)));
    card.appendChild(el('div', 'fmpx-qbig', { 'aria-live': 'polite' }, timg('quiz_ui_score_' + S.score + '_' + n, 1, null)));
    if (S.mode === 'ep' && S.last && TX['quiz_ui_last_' + S.last.s + '_' + S.last.n]) {
      card.appendChild(el('div', 'fmpx-qbig', null, timg('quiz_ui_last_' + S.last.s + '_' + S.last.n, 1, null)));
    }
    var row = el('div', 'fmpx-qbtns');
    if (S.mode === 'ep') {
      row.appendChild(qBtn('', 'quiz_ui_again_watch', function () {
        closeEpQuiz();
        video.currentTime = 0;
        playNow();
      }));
      row.appendChild(qBtn('', 'quiz_ui_menu', function () {
        closeEpQuiz();
        closeOverlay();
      }));
      var i = orderNow().indexOf(S.ep);
      if (i >= 0 && i < orderNow().length - 1) {
        row.appendChild(qBtn('', 'ui_next', function () {
          closeEpQuiz();
          step(1);
        }));
      }
    } else {
      row.appendChild(qBtn('', 'quiz_ui_again_round', function () {
        S.list = null;
        S.done = false;
        renderQuiz(S);
      }));
      row.appendChild(qBtn('', 'quiz_ui_menu', quitBank));
    }
    card.appendChild(row);
  }

  /* 測驗：不做了／做完回選單＝回到原本那一階的分頁；下次進來重新選題數 */
  function quitBank() {
    bankQ.list = null;
    bankQ.done = false;
    bankQ.card = null;
    bankQ.host.innerHTML = '';
    setLevel(st.lastLevel || D.levels[0].id);
  }

  function openEpQuiz() {
    if (!epHasQuiz(st.cur)) {
      return;
    }
    if (!video.paused) {
      video.pause();
    }
    var S = newQuiz('ep', ui.qlayer);
    S.ep = st.cur;
    S.list = QZ.epRound(D.quiz, st.cur);
    S.last = loadScores()[st.cur] || null;
    epQ = S;
    ui.qlayer.hidden = false;
    updateLinks();
    renderQuiz(S);
  }

  function closeEpQuiz() {
    if (!epQ) {
      return;
    }
    epQ = null;
    ui.qlayer.hidden = true;
    ui.qlayer.innerHTML = '';
    updateLinks();
  }

  /* ---------------- 網址 # ---------------- */
  function writeHash() {
    if (CL && CL.playing()) {
      return;
    }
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
    if (CL && CL.hash()) {
      return true;
    }
    if (st.level === 'games') {
      /* 在遊戲分頁：網址 # 改了也不換片、不把人帶離遊戲 */
      return false;
    }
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
    if (prac) {
      if (k === 'Escape' || k === 'Esc') {
        closePractice();
      } else if (prac.gate) {
        onGateKey(ev);
      }
      return;
    }
    if (st.level === 'quiz' || st.level === 'games') {
      /* 測驗、遊戲那一塊蓋住播放區：空白鍵、左右鍵不動後面的影片，也不換片跳走 */
      return;
    }
    if (epQ) {
      /* 影片後面的題目開著：Esc＝跳過題目；空白鍵、左右鍵不動影片 */
      if (k === 'Escape' || k === 'Esc') {
        closeEpQuiz();
      }
      return;
    }
    if (CL && CL.key(ev)) {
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
  var filmCtl = null;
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
    /* getBuf 可能給 Uint8Array：直接用，不再複製一份 */
    var all = buf.subarray ? buf : new Uint8Array(buf);
    return subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, key, all.subarray(12));
  }

  /* pw：外面那道鎖是打的數字；第二道鎖是位元組（見 deriveKey2） */
  function deriveKey(pw) {
    return subtle.importKey('raw', pw.subarray ? pw : utf8(pw), { name: 'PBKDF2' }, false, ['deriveKey']).then(function (base) {
      return subtle.deriveKey({
        name: 'PBKDF2', salt: b64ToBytes(GATE.salt), iterations: GATE.iterations, hash: 'SHA-256'
      }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
    });
  }

  function importRaw(b64) {
    return subtle.importKey('raw', b64ToBytes(b64), { name: 'AES-GCM' }, true, ['decrypt']);
  }

  /* onPart（可不給）：邊收邊回報 0～1；瀏覽器不能邊收、或不知道總量，就不回報、一次抓完 */
  function getBuf(url, onPart, signal) {
    return fetch(url, { cache: 'no-cache', signal: signal }).then(function (r) {
      if (!r.ok) {
        throw new Error('fetch ' + r.status);
      }
      var total = onPart && r.body && r.body.getReader ? Number(r.headers.get('Content-Length')) : 0;
      return total > 0 ? readParts(r.body.getReader(), total, onPart) : r.arrayBuffer();
    });
  }

  /* 先配好一整塊再填，記憶體裡不會有兩份。
     總量只當估計：伺服器有壓縮時，它是壓縮後的大小，跟收到的位元組數會差一些；收完按真正的位元組數截斷 */
  function readParts(reader, total, onPart) {
    var out = new Uint8Array(total);
    var n = 0;
    function next() {
      return reader.read().then(function (part) {
        if (part.done) {
          return out.subarray(0, n);
        }
        if (n + part.value.length > out.length) {
          var bigger = new Uint8Array(Math.max(n + part.value.length, out.length * 2));
          bigger.set(out.subarray(0, n));
          out = bigger;
        }
        out.set(part.value, n);
        n += part.value.length;
        onPart(Math.min(1, n / total));
        return next();
      });
    }
    return next();
  }

  /* 等待提示：字圖＋百分比，下面一條進度 */
  function waitBox() {
    var w = { img: timg('gate_loading', 1, ''), num: el('span', 'fmpx-waitnum', { 'aria-hidden': 'true' }), fill: el('i', 'fmpx-waitfill') };
    w.box = el('div', 'fmpx-wait', null, el('div', 'fmpx-waitrow', null, w.img, w.num),
      el('div', 'fmpx-waitbar', null, w.fill, el('i', 'fmpx-waitrun')));
    /* 「解開中」先抓好：換字時畫面正忙，那時才抓會空一塊 */
    new Image().src = R(TX.gate_busy.src);
    return w;
  }

  /* part：0～1；不給＝不知道幾成，只有光條在跑 */
  function setWait(w, key, part) {
    var known = part !== undefined;
    var pct = known ? Math.floor(part * 100) : 0;
    setImgKey(w.img, key);
    if (w.pct === pct && w.known === known) {
      return;
    }
    w.pct = pct;
    w.known = known;
    w.num.textContent = known ? pct + '%' : '';
    w.fill.style.transform = 'scaleX(' + pct / 100 + ')';
    w.box.classList.toggle('fmpx-waitany', !known);
  }

  /* 抓開站的資料包，進度顯示在鎖門畫面 */
  function getPack() {
    var w = gateUI.wait;
    return getBuf('data/pack.enc?v=' + encodeURIComponent(GATE.salt.slice(0, 8)), function (part) {
      setWait(w, 'gate_loading', part);
    }).then(function (buf) {
      setWait(w, 'gate_busy');
      /* 先讓「解開中」畫出來：接下來整理資料時，手機會忙好幾秒 */
      return new Promise(function (done) {
        setTimeout(function () {
          done(buf);
        }, 50);
      });
    });
  }

  /* 用鑰匙試解 pack.enc；成功就回傳裡面的資料 */
  function openPack(key) {
    return getPack().then(function (buf) {
      return decryptBuf(key, buf).catch(function () {
        throw tagged('bad');
      });
    }, function () {
      throw tagged('net');
    }).then(function (plain) {
      return JSON.parse(fromUtf8(plain));
    });
  }

  function storeKey(key, name) {
    return subtle.exportKey('raw', key).then(function (raw) {
      try {
        localStorage.setItem(name || KEY_STORE, bytesToB64(raw));
      } catch (err) {
        /* 私密瀏覽等情況存不了，下次重新輸入即可 */
      }
    });
  }

  function forgetKey() {
    try {
      localStorage.removeItem(KEY_STORE);
      localStorage.removeItem(KEY2_STORE);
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
    /* stop the film that was still coming down: its download would slow this one */
    if (filmCtl) {
      filmCtl.abort();
    }
    filmCtl = window.AbortController ? new AbortController() : null;
    setWait(ui.wait, 'gate_loading');
    ui.wait.box.classList.remove('fmpx-waitoff');
    ui.loading.hidden = false;
    renderPlayState();
    var enc = v.enc || v.src.replace(/\.mp4$/, '.enc');
    var key = levelOf[st.cur] === 'lin' ? KEY2 : KEY;
    /* data.media: where the films are fetched from; empty means they sit next to the page */
    getBuf(((PACK && PACK.data.media) || '') + enc + '?v=' + encodeURIComponent(GATE.salt.slice(0, 8)), function (part) {
      if (my === loadSeq) {
        setWait(ui.wait, 'gate_loading', part);
      }
    }, filmCtl ? filmCtl.signal : undefined).then(function (buf) {
      if (my === loadSeq) {
        setWait(ui.wait, 'gate_busy');
      }
      return decryptBuf(key, buf);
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
      thumbNext();
      ui.loading.hidden = true;
      renderProgress();
      if (wantPlay && !prac && !(CL && CL.wall(my))) {
        /* 下載＋解開之後才播，iOS 可能不算「使用者按的」而擋掉；擋掉就顯示大播放鈕，等他自己點 */
        playNow();
      } else {
        renderPlayState();
      }
    }).catch(function () {
      if (my !== loadSeq) {
        return;
      }
      st.loadingId = 0;
      thumbNext();
      st.loadFailed = true;
      setWait(ui.wait, 'gate_loadfail');
      ui.wait.box.classList.add('fmpx-waitoff');
      ui.loading.hidden = false;
      renderPlayState();
    });
  }

  /* ---------- 鎖門畫面 ---------- */
  function gateMsg(key) {
    setImgKey(gateUI.msg, key);
    gateUI.msg.alt = TX[key] ? TX[key].alt : '';
  }

  /* 等的時候：進度蓋在數字鍵上（gateBusy 時按鍵無效），上面那行提示先收起來 */
  function gateWaiting(on) {
    gateUI.msg.hidden = on;
    gateUI.wait.box.hidden = !on;
    if (on) {
      setWait(gateUI.wait, 'gate_loading');
    }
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

  /* 失敗分三種：net＝抓不到檔；bad＝解不開（密碼不對或鹽對不上）；其他＝別的錯 */
  function tagged(kind) {
    var e = new Error(kind);
    e.gateKind = kind;
    return e;
  }

  /* gate.json 帶時間戳，避免拿到舊的 */
  function fetchGate() {
    return fetch('gate.json?t=' + Date.now(), { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) {
        throw tagged('net');
      }
      return r.json();
    });
  }

  /* 用密碼試開加密包：成功回傳 {key, pack}；失敗丟出帶種類的錯 */
  function tryOpenPack(pw) {
    return deriveKey(pw).then(function (k) {
      return getPack().then(function (buf) {
        return decryptBuf(k, buf).then(function (plain) {
          return { key: k, pack: JSON.parse(fromUtf8(plain)) };
        }, function () {
          throw tagged('bad');
        });
      }, function () {
        throw tagged('net');
      });
    });
  }

  /* 開站的步驟出錯：回到只有一行字的畫面，請他重新整理 */
  function gateOpenFail() {
    gateBusy = false;
    D = null;
    PACK = null;
    KEY = null;
    TX = (window.FMPX_GATE && window.FMPX_GATE.text) || {};
    document.removeEventListener('keydown', onGateKey);
    showGate('gate_reload');
  }

  function gateTry(auto) {
    if (gateBusy || !gateDigits) {
      return;
    }
    if (prac) {
      linTry(deriveKey2.bind(null, gateDigits));
      return;
    }
    auto = auto === true;
    gateBusy = true;
    gateWaiting(true);
    var pw = gateDigits;
    /* 先讓「載入中」畫出來，再開始算（要算一點時間） */
    setTimeout(function () {
      tryOpenPack(pw).catch(function (err) {
        if (!err || err.gateKind !== 'bad') {
          throw err;
        }
        /* 解不開：可能是新的加密包配到舊的 gate.json。重抓一次再試一次（只一次） */
        return fetchGate().then(function (g) {
          if (g && g.salt === GATE.salt) {
            throw tagged('bad');
          }
          GATE = g;
          return tryOpenPack(pw);
        }, function () {
          throw tagged('net');
        });
      }).then(function (r) {
        return storeKey(r.key).then(function () {
          gateBusy = false;
          unlocked(r.key, r.pack);
        }).catch(function () {
          gateOpenFail();
        });
      }, function (err) {
        gateFail(err, auto);
      });
    }, 30);
  }

  function gateFail(err, auto) {
    gateWaiting(false);
    var kind = err && err.gateKind;
    if (kind === 'bad') {
      if (auto) {
        /* 自動試的：顯示「密碼不對」但不清空，他可以再加位數或按清除 */
        gateBusy = false;
        gateMsg('gate_wrong');
      } else {
        gateWrong();
      }
    } else {
      /* 抓不到檔或別的錯：不清空，他可以再按「進入」 */
      gateBusy = false;
      gateMsg(kind === 'net' ? 'gate_netfail' : 'gate_reload');
    }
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

  /* onlyMsg 是 'gate_loading'：頁名下面放進度，沒有數字鍵 */
  function showGate(onlyMsg) {
    root.className = 'fmpx-root fmpx-gating';
    root.innerHTML = '';
    U = gateU(window.innerWidth, window.innerHeight);
    root.style.setProperty('--fmpx-u', String(U));
    var g = el('div', 'fmpx-gate', { role: 'dialog', 'aria-label': '請輸入密碼' });
    var left = el('div', 'fmpx-gate-col');
    left.appendChild(el('h1', 'fmpx-h1', null, timg('page_title')));
    gateUI.wait = waitBox();
    if (onlyMsg === 'gate_loading') {
      setWait(gateUI.wait, 'gate_loading');
      left.appendChild(gateUI.wait.box);
      g.appendChild(left);
      root.appendChild(g);
      gateLayout();
      return;
    }
    gateUI.msg = timg(onlyMsg || 'gate_prompt', 1, null);
    gateUI.msg.setAttribute('aria-live', 'polite');
    left.appendChild(el('div', 'fmpx-gate-msg', { 'aria-live': 'polite' }, gateUI.msg));
    if (onlyMsg) {
      g.appendChild(left);
      root.appendChild(g);
      gateLayout();
      return;
    }
    gateForm(g, left);
    root.appendChild(g);
    gateLayout();
  }

  /* 格子和數字鍵：兩道鎖共用 */
  function gateForm(g, left) {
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
    gateUI.wait.box.hidden = true;
    pad.appendChild(gateUI.wait.box);
    g.appendChild(pad);
    gateCells();
  }

  /* ---------- 分頁裡的第二道鎖 ----------
     鑰匙＝外面那把鑰匙的位元組接上打的數字，再推一遍。進了站、沒打這一組，data/lin.enc 和那幾支片一樣解不開。
     D.lin＝入口要的字（在 pack 裡）；集名、封面、片單都在 data/lin.enc，打開後才併進來。 */
  var KEY2 = null;
  var KEY2_STORE = 'fmpx-key2-v1';

  function deriveKey2(pw) {
    return subtle.exportKey('raw', KEY).then(function (raw) {
      var d = utf8(pw);
      var mix = new Uint8Array(raw.byteLength + d.length);
      mix.set(new Uint8Array(raw));
      mix.set(d, raw.byteLength);
      return deriveKey(mix);
    });
  }

  function linSaved() {
    try {
      return localStorage.getItem(KEY2_STORE);
    } catch (err) {
      return null;
    }
  }

  /* 跟外面那道鎖同一個長相，蓋在選關上面；記住過的就直接開 */
  function openLin() {
    if (prac) {
      return;
    }
    video.pause();
    var back = el('button', 'fmpx-btn fmpx-px fmpx-back', { type: 'button' }, timg('icon_left', 1, ''), timg('ui_back'));
    back.addEventListener('click', closePractice);
    var left = el('div', 'fmpx-gate-col', null, el('h2', 'fmpx-h1', null, timg('lin_title')));
    var g = el('div', 'fmpx-gate', null, left);
    gateUI.wait = waitBox();
    gateUI.msg = timg('gate_prompt', 1, null);
    left.appendChild(el('div', 'fmpx-gate-msg', { 'aria-live': 'polite' }, gateUI.msg));
    gateDigits = '';
    gateBusy = false;
    gateForm(g, left);
    var box = el('div', 'fmpx-pover', { role: 'dialog', 'aria-modal': 'true', 'aria-label': TX.gate_prompt.alt },
      el('div', 'fmpx-pbar', null, back), el('div', 'fmpx-pbody', null, g));
    prac = { box: box, btn: ui.tabs.lin, gate: true };
    root.appendChild(box);
    root.classList.add('fmpx-pon');
    layout();
    back.focus();
    var saved = linSaved();
    if (saved) {
      linTry(function () { return importRaw(saved); });
    }
  }

  function linTry(getKey) {
    var me = prac;
    var w = gateUI.wait;
    var key = null;
    gateBusy = true;
    gateWaiting(true);
    /* 先讓「載入中」畫出來，再開始算（要算一點時間） */
    setTimeout(function () {
      getKey().then(function (k) {
        key = k;
        return getBuf('data/lin.enc?v=' + encodeURIComponent(GATE.salt.slice(0, 8)), function (part) {
          setWait(w, 'gate_loading', part);
        }).catch(function () {
          throw tagged('net');
        });
      }).then(function (buf) {
        setWait(w, 'gate_busy');
        return decryptBuf(key, buf).catch(function () {
          throw tagged('bad');
        });
      }).then(function (plain) {
        var pack = JSON.parse(fromUtf8(plain));
        return storeKey(key, KEY2_STORE).then(function () {
          if (prac === me) {
            linOpen(key, pack);
          }
        });
      }).catch(function (err) {
        if (prac === me) {
          gateFail(err, false);
        }
      });
    }, 30);
  }

  function linOpen(key, pack) {
    var k;
    KEY2 = key;
    for (k in pack.files) {
      PACK.files[k] = pack.files[k];
    }
    for (k in pack.text) {
      TX[k] = pack.text[k];
    }
    D.lin.order = pack.order;
    D.lin.seasons = pack.seasons;
    D.lin.text.count = pack.count;
    fillLevel(ui.panels.lin, D.lin);
    closePractice();
    setLevel('lin');
    /* 網址 # 可能指到這一區的片，打開後再認一次 */
    if (!st.cur) {
      readHash();
    }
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
    gateStart();
  }

  var gateRetryOn = false;
  var gateRetryBusy = false;

  /* 開頁抓不到 gate.json：點畫面、按 Enter 或空白鍵，再抓一次（不自動重試） */
  function armGateRetry() {
    if (gateRetryOn) {
      return;
    }
    gateRetryOn = true;
    function again(ev) {
      if (GATE || gateRetryBusy) {
        return;
      }
      if (ev.type === 'keydown') {
        if (ev.key !== 'Enter' && ev.key !== ' ' && ev.key !== 'Spacebar') {
          return;
        }
        ev.preventDefault();
      }
      gateRetryBusy = true;
      gateStart();
    }
    root.addEventListener('click', again);
    document.addEventListener('keydown', again);
  }

  function gateStart() {
    /* 一打開就先顯示進度；沒記住鑰匙的，抓到 gate.json 就換成數字鍵 */
    showGate('gate_loading');
    fetchGate().then(function (g) {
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
      }, function () {
        throw tagged('bad');
      }).then(function (pack) {
        unlocked(key, pack);
      }).catch(function (err) {
        if (err && err.gateKind === 'bad') {
          /* 記住的鑰匙解不開（多半是換版了）：清掉，回鎖門畫面 */
          forgetKey();
        } else if (err && err.gateKind === 'net') {
          /* only the network failed: keep the key, show the network message, a tap starts over */
          GATE = null;
        }
        throw err;
      });
    }).catch(function () {
      if (D) {
        return;
      }
      gateRetryBusy = false;
      if (!GATE) {
        showGate('gate_netfail');
        armGateRetry();
        return;
      }
      showGate();
      document.addEventListener('keydown', onGateKey);
    });
  }

  /* 給 js/fmpx_class.js 用的東西 */
  function classApi() {
    return {
      el: el, timg: timg, thumb: lazyThumb, ui: ui, st: st, films: films,
      root: function () { return root; },
      data: function () { return D; },
      u: function () { return U; },
      video: function () { return video; },
      select: selectFilm, close: closeOverlay, setLevel: setLevel, layout: layout,
      hasQuiz: epHasQuiz, openQuiz: openEpQuiz, dropQuiz: closeEpQuiz,
      closePractice: function () {
        if (prac) {
          closePractice();
        }
      },
      refresh: function () {
        setEnded(false);
        renderNav();
      }
    };
  }

  /* ---------------- 開始 ---------------- */
  function boot(data) {
    D = data;
    TX = D.text;
    /* 第二道鎖那一區：入口跟其他分頁一起排，內容打開後才有 */
    if (D.lin) {
      D.levels = D.levels.concat(D.lin);
    }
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
    try {
      CL = (window.FMPX_CLASS && D.menu) ? window.FMPX_CLASS(classApi()) : null;
    } catch (err) {
      CL = null;
    }
    root.appendChild(buildSelect());
    root.appendChild(buildPlayer());
    if (CL) {
      CL.mount();
    }
    if (ui.qbank) {
      root.appendChild(ui.qbank);
    }
    if (ui.gbank) {
      root.appendChild(ui.gbank);
    }
    var back = isReload() && tabMem('at', D.levels.map(function (lv) { return lv.id; }).concat(ui.tabs.play ? 'play' : []));
    if (back === 'lin' && !linSaved()) {
      back = null;
    }
    setLevel(back && back !== 'lin' ? back : D.levels[0].id);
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
    if (back) {
      setLevel(back);
    }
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
