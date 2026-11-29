/* FM 像素動畫：選擇題的出題、抽題（純邏輯，不碰畫面）。
   瀏覽器裡是 window.FMPX_QUIZ；也可以在 Node 用 require 讀來測。
   寫法和 fmpx.js 一樣用舊式 JavaScript，舊 iPad 也跑得動。
   題庫資料（films 資料的 quiz）：episodes[集號] = [{id, q, o: [四個選項字圖], a, w: [錯 1, 錯 2, 錯 3], topic?, after?}]，
   q 是題目字圖；o 的四個字圖名字是隨機編號，看不出對錯；a＝正解在 o 的第幾個、w＝錯的在 o 的第幾個；
   topic＝主題標籤（只給抽題用）；after: false＝不放影片後面、只進總題庫。 */
(function (G) {
  'use strict';

  function rnd(rng) {
    return rng ? rng() : Math.random();
  }

  /* 打亂（不改原本的陣列） */
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd(rng) * (i + 1));
      if (j > i) {
        j = i;
      }
      var t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  /* 一題的選項：n＝2（正確＋第 1 個錯的）或 4（正確＋3 個錯的），位置隨機。
     回傳 [{key: 字圖名字, ok: 是不是正確答案}] */
  function choices(q, n, rng) {
    /* 新格式：o＋位置；舊格式（a、w 直接是字圖名字）也照樣能用 */
    var useO = !!(q.o && typeof q.a === 'number');
    var list = [{ key: useO ? q.o[q.a] : q.a, ok: true }];
    var w = q.w || [];
    for (var i = 0; i < n - 1 && i < w.length; i++) {
      list.push({ key: useO ? q.o[w[i]] : w[i], ok: false });
    }
    return shuffle(list, rng);
  }

  /* 一題四個選項的字圖名字（照 o 的順序；舊格式就是正解＋錯的） */
  function optionKeys(q) {
    if (q.o) {
      return q.o.slice();
    }
    return [q.a].concat(q.w || []);
  }

  function epQuestions(quiz, ep) {
    var e = quiz && quiz.episodes;
    return (e && e[ep]) || [];
  }

  function hasQuiz(quiz, ep) {
    return epQuestions(quiz, ep).length > 0;
  }

  /* 有題目的集（照 eps 的順序；沒有題目的跳過） */
  function quizEps(quiz, eps) {
    var out = [];
    for (var i = 0; i < eps.length; i++) {
      if (hasQuiz(quiz, eps[i])) {
        out.push(eps[i]);
      }
    }
    return out;
  }

  /* 這幾集的全部題目 [{ep, q}]；同一個 id 只收一次 */
  function pool(quiz, eps) {
    var out = [];
    var seen = {};
    var list = quizEps(quiz, eps);
    for (var i = 0; i < list.length; i++) {
      var qs = epQuestions(quiz, list[i]);
      for (var j = 0; j < qs.length; j++) {
        if (seen[qs[j].id]) {
          continue;
        }
        seen[qs[j].id] = true;
        out.push({ ep: list[i], q: qs[j] });
      }
    }
    return out;
  }

  /* 整個選擇題功能開不開：這幾集（做好的片）裡至少有一題才開。
     關的時候頁面不顯示「測驗」分頁、不顯示「做題目」、播完不出題 */
  function enabled(quiz, eps) {
    return pool(quiz, eps || []).length > 0;
  }

  /* 影片後面最多幾題 */
  var EP_MAX = 3;

  /* 影片後面的題目：那一集 after !== false 的題，照陣列順序最多 3 題，二選一。
     （after: false 的題只進總題庫） */
  function epRound(quiz, ep, rng) {
    var qs = epQuestions(quiz, ep);
    var out = [];
    for (var i = 0; i < qs.length && out.length < EP_MAX; i++) {
      if (qs[i].after === false) {
        continue;
      }
      out.push({ ep: ep, q: qs[i], choices: choices(qs[i], 2, rng) });
    }
    return out;
  }

  /* 這一集影片後面有沒有題目（沒有就不顯示「做題目」、播完不出題） */
  function hasEpQuiz(quiz, ep) {
    return epRound(quiz, ep).length > 0;
  }

  /* 主題：同一個 topic 一輪最多一題；沒有 topic 的題自己算一個主題 */
  function topicKey(q) {
    return (q.topic !== undefined && q.topic !== null && q.topic !== '') ? 't:' + q.topic : 'id:' + q.id;
  }

  /* 依主題分組 [{key, items: [{ep, q}]}]（照第一次出現的順序） */
  function topicGroups(quiz, eps) {
    var p = pool(quiz, eps);
    var groups = [];
    var at = {};
    for (var i = 0; i < p.length; i++) {
      var k = topicKey(p[i].q);
      if (at[k] === undefined) {
        at[k] = groups.length;
        groups.push({ key: k, items: [] });
      }
      groups[at[k]].items.push(p[i]);
    }
    return groups;
  }

  /* 這幾集有幾個不同主題（＝一輪最多能出幾題） */
  function topicCount(quiz, eps) {
    return topicGroups(quiz, eps).length;
  }

  /* 「測驗」一輪可以選幾題：total 傳「不同主題數」（topicCount），比它多的 ok＝false（畫暗、不能點） */
  function roundSizes(total, sizes) {
    var out = [];
    for (var i = 0; i < sizes.length; i++) {
      out.push({ n: sizes[i], ok: sizes[i] <= total });
    }
    return out;
  }

  /* 從這幾集抽 n 題、四選一：先隨機選主題，再在那個主題裡隨機選一題；
     同一個主題一輪最多一題（所以也不會重複同一題）；主題不夠就有幾個出幾題 */
  function drawRound(quiz, eps, n, rng) {
    var g = shuffle(topicGroups(quiz, eps), rng);
    var m = Math.min(n, g.length);
    var out = [];
    for (var i = 0; i < m; i++) {
      var items = g[i].items;
      var j = Math.floor(rnd(rng) * items.length);
      if (j >= items.length) {
        j = items.length - 1;
      }
      out.push({ ep: items[j].ep, q: items[j].q, choices: choices(items[j].q, 4, rng) });
    }
    return out;
  }

  var Q = {
    shuffle: shuffle,
    choices: choices,
    optionKeys: optionKeys,
    epQuestions: epQuestions,
    hasQuiz: hasQuiz,
    quizEps: quizEps,
    pool: pool,
    enabled: enabled,
    epRound: epRound,
    hasEpQuiz: hasEpQuiz,
    topicKey: topicKey,
    topicCount: topicCount,
    roundSizes: roundSizes,
    drawRound: drawRound
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Q;
  }
  if (G) {
    G.FMPX_QUIZ = Q;
  }
})(typeof window !== 'undefined' ? window : null);
