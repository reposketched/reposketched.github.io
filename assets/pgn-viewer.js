/* PGN game viewer for blog posts.
 * Usage:
 *   var v = PGNViewer(document.getElementById('viewer'), pgnText);
 *   v.goTo(ply);           // 0 = start position, 1 = after White's first move, ...
 * Any element with data-ply="N" on the page jumps the viewer to that ply.
 * Needs: vendor/chess.js (0.10.x) and assets/pieces/*.svg
 */
(function () {
  var ROOT = (document.currentScript && document.currentScript.src || '').replace(/assets\/pgn-viewer\.js.*$/, '');

  function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  /* ------------------------------------------------------------ parse */
  function parsePGN(text) {
    var headers = {};
    text = text.replace(/^\s*\[(\w+)\s+"([^"]*)"\]\s*$/gm, function (_, k, v) { headers[k] = v; return ''; });
    var moves = [], i = 0, depth = 0, varBuf = '', n = text.length;
    function last() { return moves[moves.length - 1]; }
    while (i < n) {
      var c = text[i];
      if (c === '{') {
        var j = text.indexOf('}', i); if (j < 0) j = n;
        var body = text.slice(i + 1, j);
        if (depth === 0 && last()) {
          var m = last();
          body = body.replace(/\[%eval\s+([^\]]+)\]/, function (_, e) {
            e = e.trim();
            if (e[0] === '#') m.mate = parseInt(e.slice(1), 10); else m.eval = parseFloat(e);
            return '';
          }).replace(/\[%clk\s+([^\]]+)\]/, function (_, t) { m.clk = t.trim(); return ''; }).replace(/\[%[^\]]*\]/g, '').trim();
          if (body) m.comment = (m.comment ? m.comment + ' ' : '') + body;
        }
        i = j + 1; continue;
      }
      if (c === '(') { depth++; if (depth === 1) varBuf = ''; i++; continue; }
      if (c === ')') {
        depth--;
        if (depth === 0 && last()) { var L = last(); (L.vars = L.vars || []).push(varBuf.replace(/\s+/g, ' ').trim()); }
        i++; continue;
      }
      if (depth > 0) { varBuf += c; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      var tok = text.slice(i).match(/^\S+/)[0];
      i += tok.length;
      if (/^\d+\.+$/.test(tok) || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) continue;
      tok = tok.replace(/^\d+\.+/, '');
      if (!tok) continue;
      if (/^\$\d+$/.test(tok)) { var nag = { '$1': '!', '$2': '?', '$3': '!!', '$4': '??', '$5': '!?', '$6': '?!' }[tok]; if (nag && last()) last().ann = nag; continue; }
      var a = tok.match(/(\?\?|\?!|!\?|!!|\?|!)$/);
      moves.push({ san: tok.replace(/(\?\?|\?!|!\?|!!|\?|!)+$/, ''), ann: a ? a[1] : null });
    }
    return { headers: headers, moves: moves };
  }

  function clkSecs(t) { if (!t) return null; var p = t.split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; }
  function fmtClk(s) {
    if (s == null) return '--:--';
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  function evalOf(m) { if (!m) return 0; if (m.mate != null) return m.mate > 0 ? 20 : -20; return m.eval != null ? m.eval : null; }
  function evalText(m) {
    if (m.mate != null) return (m.mate > 0 ? '+' : '-') + 'M' + Math.abs(m.mate);
    if (m.eval == null) return '';
    return (m.eval > 0 ? '+' : '') + m.eval.toFixed(1);
  }
  function evalMsg(e) {
    if (e == null) return '';
    if (Math.abs(e) >= 15) return (e > 0 ? 'White' : 'Black') + ' is completely winning';
    var a = Math.abs(e), who = e > 0 ? 'White' : 'Black';
    if (a >= 2.0) return who + ' is clearly winning';
    if (a >= 0.7) return who + ' is winning';
    if (a >= 0.3) return who + ' is slightly better';
    return 'The position is equal';
  }
  var ANN_CLASS = { '??': 'blunder', '?': 'mistake', '?!': 'inacc', '!?': 'interesting', '!': 'good', '!!': 'brilliant' };
  var ANN_NAME = { '??': 'Blunder', '?': 'Mistake', '?!': 'Inaccuracy', '!?': 'Interesting', '!': 'Good move', '!!': 'Brilliant' };

  /* ------------------------------------------------------------ viewer */
  window.PGNViewer = function (root, pgnText, opts) {
    opts = opts || {};
    var data = parsePGN(pgnText), H = data.headers, M = data.moves;
    var game = new Chess(), fens = [game.fen()], plays = [null];
    M.forEach(function (m) {
      var r = game.move(m.san, { sloppy: true });
      if (!r) { console.warn('Illegal move in PGN:', m.san); return; }
      plays.push(r); fens.push(game.fen());
    });
    var N = fens.length - 1, ply = opts.start != null ? opts.start : 0, flipped = !!opts.flip, timer = null;

    root.classList.add('pv');
    root.innerHTML =
      '<div class="pv-player pv-top"></div>' +
      '<div class="pv-boardrow"><div class="evalbar"><div class="evalfill"></div><span class="pv-evalnum"></span></div><div class="board pv-board"></div></div>' +
      '<div class="pv-player pv-bottom"></div>' +
      '<div class="pv-controls">' +
        '<button data-a="first" title="Start (Home)">⏮</button><button data-a="prev" title="Back (←)">◀</button>' +
        '<button data-a="play" title="Autoplay (space)">▶ play</button>' +
        '<button data-a="next" title="Forward (→)">▶</button><button data-a="last" title="End (End)">⏭</button>' +
        '<button data-a="flip" title="Flip board (f)">⇅</button>' +
      '</div>' +
      '<div class="pv-status"><span class="pv-msg"></span></div>' +
      '<div class="pv-note"></div>' +
      '<div class="pv-graph-wrap"><div class="pv-graph-label meta">evaluation · click to jump</div><svg class="pv-graph" preserveAspectRatio="none"></svg>' +
      '<div class="pv-graph-label meta">clock</div><svg class="pv-clocks" preserveAspectRatio="none"></svg></div>' +
      '<div class="pv-moves mono"></div>';

    var $ = function (s) { return root.querySelector(s); };
    var boardEl = $('.pv-board'), movesEl = $('.pv-moves');

    // squares
    var sqs = {};
    function buildBoard() {
      boardEl.innerHTML = ''; sqs = {};
      for (var r0 = 0; r0 < 8; r0++) for (var f0 = 0; f0 < 8; f0++) {
        var r = flipped ? r0 + 1 : 8 - r0, f = flipped ? 7 - f0 : f0;
        var name = 'abcdefgh'[f] + r, el = document.createElement('div');
        el.className = 'sq ' + ((f + r) % 2 ? 'l' : 'd');
        if (r0 === 7) el.insertAdjacentHTML('beforeend', '<span class="coord f">' + 'abcdefgh'[f] + '</span>');
        if (f0 === 0) el.insertAdjacentHTML('beforeend', '<span class="coord r">' + r + '</span>');
        boardEl.appendChild(el); sqs[name] = el;
      }
    }

    // move list
    var moveEls = [];
    (function buildMoves() {
      var out = '';
      for (var k = 1; k <= N; k++) {
        var m = M[k - 1];
        if (k % 2 === 1) out += '<span class="mn">' + ((k + 1) / 2) + '.</span>';
        out += '<span class="mv" data-ply="' + k + '">' + esc(m.san) + (m.ann ? '<b class="ann ' + ANN_CLASS[m.ann] + '">' + esc(m.ann) + '</b>' : '') + '</span> ';
      }
      out += '<span class="pv-result">' + esc(H.Result || '') + '</span>';
      movesEl.innerHTML = out;
      moveEls = [null].concat([].slice.call(movesEl.querySelectorAll('.mv')));
      movesEl.addEventListener('click', function (e) { var t = e.target.closest('.mv'); if (t) goTo(+t.dataset.ply); });
    })();

    var startClk = (function () { var m = (H.TimeControl || '').match(/^(\d+)'/) || (H.TimeControl || '').match(/^(\d+)/); if (!m) return null; var v = +m[1]; return /'/.test(H.TimeControl) ? v * 60 : v; })();
    function lastClk(color, upto) { // color 0 = white, 1 = black
      for (var k = upto; k >= 1; k--) if ((k - 1) % 2 === color && M[k - 1].clk) return clkSecs(M[k - 1].clk);
      return startClk;
    }

    function player(color) {
      var name = color ? H.Black : H.White, title = color ? H.BlackTitle : H.WhiteTitle, elo = color ? H.BlackElo : H.WhiteElo;
      var nice = (name || '?').split(', ').reverse().join(' ');
      var c = lastClk(color, ply), low = c != null && c < 300;
      var toMove = (ply % 2 === 0) === (color === 0) && ply < N;
      return '<span class="pv-piece ' + (color ? 'b' : 'w') + '"></span>' +
        (title ? '<span class="title">' + esc(title) + '</span>' : '') + '<span class="pname">' + esc(nice) + '</span>' +
        (elo ? '<span class="prating">' + esc(elo) + '</span>' : '') +
        '<span class="pv-clock' + (low ? ' low' : '') + (toMove ? ' run' : '') + '">' + fmtClk(c) + '</span>';
    }

    function render() {
      var g = new Chess(fens[ply]);
      var mv = plays[ply];
      Object.keys(sqs).forEach(function (s) {
        var el = sqs[s], p = g.get(s), img = el.querySelector('img');
        var want = p ? ROOT + 'assets/pieces/' + p.color + p.type.toUpperCase() + '.svg' : null;
        if (want) { if (!img) { img = document.createElement('img'); img.alt = ''; el.appendChild(img); } if (img.getAttribute('src') !== want) img.setAttribute('src', want); }
        else if (img) img.remove();
        el.classList.toggle('last', !!(mv && (mv.from === s || mv.to === s)));
        el.classList.toggle('check', !!(g.in_check() && p && p.type === 'k' && p.color === g.turn()));
        el.classList.remove('ann-blunder', 'ann-mistake', 'ann-inacc');
      });
      var m = M[ply - 1];
      if (m && m.ann && mv && ANN_CLASS[m.ann]) sqs[mv.to].classList.add('ann-' + ANN_CLASS[m.ann]);

      // players (top = black unless flipped)
      $('.pv-top').innerHTML = player(flipped ? 0 : 1);
      $('.pv-bottom').innerHTML = player(flipped ? 1 : 0);

      // eval
      var e = null; for (var k = ply; k >= 1; k--) { e = evalOf(M[k - 1]); if (e != null) break; }
      if (ply === 0) e = 0.2;
      var pct = 50 + 50 * (2 / (1 + Math.exp(-0.45 * Math.max(-12, Math.min(12, e)))) - 1);
      var fill = $('.evalfill');
      fill.style.height = Math.max(2, Math.min(98, flipped ? 100 - pct : pct)) + '%';
      fill.parentNode.classList.toggle('flip', flipped);
      $('.pv-evalnum').textContent = m ? evalText(m) : '';
      var over = ply === N && /^(1-0|0-1|1\/2-1\/2)$/.test(H.Result || '');
      $('.pv-msg').innerHTML = over ? '<b>' + esc(H.Result) + '</b> · ' + (H.Result === '1-0' ? 'White wins' : H.Result === '0-1' ? 'Black wins' : 'Draw')
        : (ply ? esc(evalMsg(e)) + (m && evalText(m) ? ' <span class="mono meta">' + esc(evalText(m)) + '</span>' : '') : 'Starting position');

      // note
      var note = '';
      if (m) {
        var label = ((ply + 1) >> 1) + (ply % 2 ? '. ' : '... ') + m.san + (m.ann || '');
        if (m.ann) note += '<span class="ann-tag ' + ANN_CLASS[m.ann] + '">' + ANN_NAME[m.ann] + '</span> ';
        note += '<b class="mono">' + esc(label) + '</b>';
        if (m.comment) note += ' <span>' + esc(m.comment.replace(/^(Inaccuracy|Mistake|Blunder)\.\s*/, '')) + '</span>';
        if (m.vars) note += '<div class="pv-var mono">best: ' + esc(m.vars[0]) + '</div>';
        if (opts.notes && opts.notes[ply]) note += '<div class="pv-mynote">' + opts.notes[ply] + '</div>';
      }
      $('.pv-note').innerHTML = note || '<span class="meta">Use the arrows, the move list, or the graph to step through the game.</span>';

      moveEls.forEach(function (el, k) { if (el) el.classList.toggle('cur', k === ply); });
      if (moveEls[ply]) { var me = moveEls[ply]; var top = me.offsetTop - movesEl.offsetTop; if (top < movesEl.scrollTop || top > movesEl.scrollTop + movesEl.clientHeight - 24) movesEl.scrollTop = top - 40; }
      drawGraphs();
      document.querySelectorAll('[data-ply].jump').forEach(function (a) { a.classList.toggle('on', +a.dataset.ply === ply); });
    }

    /* graphs */
    function drawGraphs() {
      var g = $('.pv-graph'), w = 600, h = 90, clampE = 6;
      g.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      var pts = [[0, h / 2]];
      for (var k = 1; k <= N; k++) {
        var e = evalOf(M[k - 1]); if (e == null) e = pts.length ? (h / 2 - pts[pts.length - 1][1]) / (h / 2) * clampE : 0;
        e = Math.max(-clampE, Math.min(clampE, e));
        pts.push([k / N * w, h / 2 - e / clampE * (h / 2 - 3)]);
      }
      var line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
      var area = line + ' L' + w + ' ' + h + ' L0 ' + h + ' Z';
      var marks = '';
      for (var k2 = 1; k2 <= N; k2++) {
        var a = M[k2 - 1].ann; if (!a || !/\?/.test(a)) continue;
        marks += '<circle class="mk ' + ANN_CLASS[a] + '" cx="' + pts[k2][0] + '" cy="' + pts[k2][1] + '" r="3.6"></circle>';
      }
      var x = ply / N * w;
      g.innerHTML = '<rect x="0" y="0" width="' + w + '" height="' + h + '" class="gbg"></rect>' +
        '<path d="' + area + '" class="garea"></path><line x1="0" x2="' + w + '" y1="' + h / 2 + '" y2="' + h / 2 + '" class="gmid"></line>' +
        '<path d="' + line + '" class="gline"></path>' + marks + '<line x1="' + x + '" x2="' + x + '" y1="0" y2="' + h + '" class="gcur"></line>';

      // clocks
      var c = $('.pv-clocks'), ch = 60; c.setAttribute('viewBox', '0 0 ' + w + ' ' + ch);
      var maxC = 1; for (var k3 = 1; k3 <= N; k3++) { var s = clkSecs(M[k3 - 1].clk); if (s > maxC) maxC = s; }
      function series(color) {
        var d = ''; var first = true;
        for (var k4 = 1; k4 <= N; k4++) {
          if ((k4 - 1) % 2 !== color) continue;
          var s2 = clkSecs(M[k4 - 1].clk); if (s2 == null) continue;
          d += (first ? 'M' : 'L') + (k4 / N * w).toFixed(1) + ' ' + (ch - 3 - s2 / maxC * (ch - 6)).toFixed(1) + ' '; first = false;
        }
        return d;
      }
      c.innerHTML = '<rect x="0" y="0" width="' + w + '" height="' + ch + '" class="gbg"></rect>' +
        '<path d="' + series(0) + '" class="cw"></path><path d="' + series(1) + '" class="cb"></path>' +
        '<line x1="' + x + '" x2="' + x + '" y1="0" y2="' + ch + '" class="gcur"></line>';
    }
    function graphClick(e) {
      var r = e.currentTarget.getBoundingClientRect();
      goTo(Math.round((e.clientX - r.left) / r.width * N));
    }
    $('.pv-graph').addEventListener('click', graphClick);
    $('.pv-clocks').addEventListener('click', graphClick);

    /* navigation */
    function goTo(p) { ply = Math.max(0, Math.min(N, p | 0)); render(); }
    function stop() { if (timer) { clearInterval(timer); timer = null; $('[data-a="play"]').textContent = '▶ play'; } }
    function play() {
      if (timer) return stop();
      if (ply >= N) goTo(0);
      $('[data-a="play"]').textContent = '❚❚ pause';
      timer = setInterval(function () { if (ply >= N) return stop(); goTo(ply + 1); }, 900);
    }
    root.querySelector('.pv-controls').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var a = b.dataset.a;
      if (a !== 'play') stop();
      if (a === 'first') goTo(0); else if (a === 'prev') goTo(ply - 1); else if (a === 'next') goTo(ply + 1);
      else if (a === 'last') goTo(N); else if (a === 'play') play();
      else if (a === 'flip') { flipped = !flipped; buildBoard(); render(); }
    });
    document.addEventListener('keydown', function (e) {
      if (/input|textarea/i.test((document.activeElement || {}).tagName)) return;
      var k = e.key;
      if (k === 'ArrowLeft') { stop(); goTo(ply - 1); e.preventDefault(); }
      else if (k === 'ArrowRight') { stop(); goTo(ply + 1); e.preventDefault(); }
      else if (k === 'Home') { stop(); goTo(0); e.preventDefault(); }
      else if (k === 'End') { stop(); goTo(N); e.preventDefault(); }
      else if (k === 'f') { flipped = !flipped; buildBoard(); render(); }
    });
    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-ply].jump'); if (!a) return;
      e.preventDefault(); stop(); goTo(+a.dataset.ply);
      if (window.matchMedia('(max-width: 999px)').matches) root.parentNode.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    buildBoard(); render();
    return { goTo: goTo, get ply() { return ply; }, headers: H, moves: M };
  };
})();
