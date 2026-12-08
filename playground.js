/* Playground widgets: chess vs GM Ryska, oscilloscope, local clock. */
(function () {
  function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* =====================================================================
   * CHESS
   * ===================================================================== */
  var boardEl = document.getElementById('board');
  if (boardEl && window.Chess) (function () {
    var game = new Chess();
    var FILES = 'abcdefgh';
    var engine = null, engineReady = false, started = false;
    var selected = null, legalTargets = [], lastMove = null;
    var busy = false;           // engine is playing a move
    var job = null;             // 'move' | 'eval'
    var jobScore = null, jobFen = null, gameId = 0;
    var queue = [];

    var overlay = document.getElementById('board-overlay');
    var thinkingEl = document.getElementById('thinking');
    var evalNum = document.getElementById('eval-num');
    var evalMsg = document.getElementById('eval-msg');
    var evalFill = document.getElementById('evalfill');
    var listEl = document.getElementById('movelist');

    /* ---- board rendering ---- */
    var squares = {};
    for (var r = 8; r >= 1; r--) for (var f = 0; f < 8; f++) {
      var name = FILES[f] + r;
      var el = document.createElement('div');
      el.className = 'sq ' + ((f + r) % 2 ? 'l' : 'd');
      el.dataset.sq = name;
      if (f === 7) el.insertAdjacentHTML('beforeend', '');
      if (r === 1) el.insertAdjacentHTML('beforeend', '<span class="coord f">' + FILES[f] + '</span>');
      if (f === 0) el.insertAdjacentHTML('beforeend', '<span class="coord r">' + r + '</span>');
      boardEl.appendChild(el);
      squares[name] = el;
    }

    function render() {
      var inCheck = game.in_check();
      var turn = game.turn();
      Object.keys(squares).forEach(function (s) {
        var el = squares[s], p = game.get(s);
        var img = el.querySelector('img');
        var want = p ? 'assets/pieces/' + p.color + p.type.toUpperCase() + '.svg' : null;
        if (want) {
          if (!img) { img = document.createElement('img'); img.alt = ''; img.draggable = false; el.appendChild(img); }
          if (img.getAttribute('src') !== want) img.setAttribute('src', want);
        } else if (img) img.remove();
        el.classList.toggle('mine', !!(p && p.color === 'w' && turn === 'w' && started && !busy && !game.game_over()));
        el.classList.toggle('last', !!(lastMove && (lastMove.from === s || lastMove.to === s)));
        el.classList.toggle('sel', selected === s);
        el.classList.toggle('check', !!(inCheck && p && p.type === 'k' && p.color === turn));
        var t = legalTargets.indexOf(s) > -1;
        el.classList.toggle('dot', t && !p);
        el.classList.toggle('cap', t && !!p);
      });
      renderMoves();
    }

    function renderMoves() {
      var h = game.history();
      if (!h.length) { listEl.innerHTML = '<span class="meta">no moves yet</span>'; return; }
      var out = '';
      for (var i = 0; i < h.length; i++) {
        if (i % 2 === 0) out += '<span class="mn">' + (i / 2 + 1) + '.</span> ';
        out += '<span class="mv' + (i === h.length - 1 ? ' cur' : '') + '">' + h[i] + '</span> ';
      }
      listEl.innerHTML = out;
      listEl.scrollTop = listEl.scrollHeight;
    }

    /* ---- evaluation display ---- */
    function showEval(cp, mate) {
      // cp / mate are from WHITE's point of view
      var msg, num, pct;
      if (mate != null) {
        var side = mate > 0 ? 'White' : 'Black';
        num = (mate > 0 ? '+' : '-') + 'M' + Math.abs(mate);
        msg = side + ' has a forced mate';
        pct = mate > 0 ? 100 : 0;
      } else {
        var e = cp / 100;
        num = (e > 0 ? '+' : '') + e.toFixed(1);
        var a = Math.abs(e), who = e > 0 ? 'White' : 'Black';
        if (a >= 2.0) msg = who + ' is clearly winning';
        else if (a >= 0.7) msg = who + ' is winning';
        else if (a >= 0.3) msg = who + ' is slightly better';
        else msg = 'The position is equal';
        pct = 50 + 50 * (2 / (1 + Math.exp(-0.5 * e)) - 1);
      }
      evalNum.textContent = num;
      evalMsg.textContent = msg;
      evalFill.style.height = Math.max(3, Math.min(97, pct)) + '%';
    }

    function showResult() {
      if (!game.game_over()) return false;
      var msg;
      if (game.in_checkmate()) {
        msg = game.turn() === 'w' ? 'Checkmate. GM Ryska wins.' : 'Checkmate. You beat a 3500 GM?!';
        showEval(null, game.turn() === 'w' ? -0 - 1 : 1);
        evalNum.textContent = game.turn() === 'w' ? '0-1' : '1-0';
      } else {
        var why = game.in_stalemate() ? 'stalemate' : game.in_threefold_repetition() ? 'repetition' : game.insufficient_material() ? 'insufficient material' : '50-move rule';
        msg = 'The game is drawn (' + why + ')';
        evalNum.textContent = '½-½';
        evalFill.style.height = '50%';
      }
      evalMsg.textContent = msg;
      return true;
    }

    /* ---- engine ---- */
    function send(cmd) { engine && engine.postMessage(cmd); }

    function loadEngine() {
      try {
        engine = new Worker('vendor/stockfish.asm.js');
      } catch (e) {
        document.getElementById('chess-load-note').textContent = 'could not start the engine in this browser';
        return;
      }
      engine.onmessage = function (ev) { onLine(typeof ev === 'string' ? ev : ev.data); };
      send('uci');
      send('setoption name Hash value 16');
      send('isready');
    }

    function onLine(line) {
      if (typeof line !== 'string') return;
      if (line === 'readyok' && !engineReady) {
        engineReady = true;
        overlay.classList.add('hide');
        started = true;
        newGame();
        return;
      }
      var m = line.match(/score (cp|mate) (-?\d+)/);
      if (m && line.indexOf(' pv ') > -1) jobScore = { kind: m[1], v: parseInt(m[2], 10) };
      if (line.indexOf('bestmove') === 0) {
        var j = job; job = null;
        var best = line.split(' ')[1];
        var myGame = j && j.gameId === gameId;
        if (myGame && j.fen === game.fen()) {
          // score is from side-to-move's view
          if (jobScore) {
            var sign = game.turn() === 'w' ? 1 : -1;
            if (jobScore.kind === 'mate') showEval(null, sign * jobScore.v);
            else showEval(sign * jobScore.v, null);
          }
          if (j.type === 'move' && best && best !== '(none)') {
            var mv = game.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] || 'q' });
            if (mv) lastMove = mv;
            busy = false;
            thinkingEl.classList.remove('on');
            render();
            if (!showResult()) runJob({ type: 'eval' });
          }
        }
        next();
      }
    }

    function runJob(j) { j.gameId = gameId; queue.push(j); if (!job) next(); }
    function next() {
      if (job || !queue.length) return;
      job = queue.shift();
      if (job.gameId !== gameId) { job = null; return next(); }
      job.fen = game.fen();
      jobScore = null;
      send('position fen ' + job.fen);
      send(job.type === 'move' ? 'go movetime 700' : 'go depth 10');
    }

    function engineMove() {
      busy = true;
      thinkingEl.classList.add('on');
      render();
      runJob({ type: 'move' });
    }

    function newGame() {
      gameId++;
      queue = [];
      if (job) send('stop');
      game.reset();
      selected = null; legalTargets = []; lastMove = null; busy = false;
      thinkingEl.classList.remove('on');
      showEval(20, null);
      evalMsg.textContent = 'The position is equal';
      send('ucinewgame');
      render();
    }

    /* ---- input: click or drag ---- */
    function select(s) {
      selected = s;
      legalTargets = s ? game.moves({ square: s, verbose: true }).map(function (m) { return m.to; }) : [];
      render();
    }

    function tryMove(from, to) {
      if (legalTargets.indexOf(to) < 0) return false;
      var mv = game.move({ from: from, to: to, promotion: 'q' });
      if (!mv) return false;
      lastMove = mv; selected = null; legalTargets = [];
      render();
      if (!showResult()) engineMove();
      return true;
    }

    function canMove() { return started && !busy && game.turn() === 'w' && !game.game_over(); }

    var drag = null;
    boardEl.addEventListener('pointerdown', function (e) {
      var sqEl = e.target.closest('.sq'); if (!sqEl || !canMove()) return;
      var s = sqEl.dataset.sq, p = game.get(s);
      if (selected && s !== selected && legalTargets.indexOf(s) > -1) { tryMove(selected, s); return; }
      if (p && p.color === 'w') {
        select(s);
        var img = sqEl.querySelector('img');
        if (img) {
          var g = img.cloneNode(); g.className = 'ghost';
          var size = sqEl.getBoundingClientRect().width;
          g.style.width = g.style.height = size + 'px';
          g.style.left = e.clientX + 'px'; g.style.top = e.clientY + 'px';
          drag = { from: s, ghost: g, img: img, moved: false, x: e.clientX, y: e.clientY };
          boardEl.setPointerCapture(e.pointerId);
        }
      } else select(null);
    });
    boardEl.addEventListener('pointermove', function (e) {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) {
        drag.moved = true; document.body.appendChild(drag.ghost); drag.img.style.opacity = '0.25';
      }
      if (drag.moved) { drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px'; }
    });
    function endDrag(e) {
      if (!drag) return;
      var d = drag; drag = null;
      if (d.ghost.parentNode) d.ghost.remove();
      d.img.style.opacity = '';
      if (!d.moved || !e) return;
      var under = document.elementFromPoint(e.clientX, e.clientY);
      var sqEl = under && under.closest && under.closest('.sq');
      if (sqEl && sqEl.dataset.sq !== d.from) { if (!tryMove(d.from, sqEl.dataset.sq)) render(); }
    }
    boardEl.addEventListener('pointerup', endDrag);
    boardEl.addEventListener('pointercancel', function () { endDrag(null); });

    document.getElementById('chess-start').addEventListener('click', function () {
      this.disabled = true; this.textContent = 'loading engine…';
      loadEngine();
    });
    document.getElementById('chess-new').addEventListener('click', function () { if (started) newGame(); });

    render();
  })();

  /* =====================================================================
   * OSCILLOSCOPE
   * ===================================================================== */
  var scope = document.getElementById('scope');
  if (scope) (function () {
    var ctx = scope.getContext('2d');
    var st = { wave: 'sine', freq: 3, amp: 0.7, noise: 0.02, xy: false, run: true, t: 0 };
    var W, H, dpr;
    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = scope.clientWidth; H = scope.clientHeight;
      scope.width = W * dpr; scope.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    size(); window.addEventListener('resize', size);

    function wave(kind, x) { // x in cycles
      var p = x - Math.floor(x);
      switch (kind) {
        case 'square': return p < 0.5 ? 1 : -1;
        case 'triangle': return 4 * Math.abs(p - 0.5) - 1;
        case 'sawtooth': return 2 * p - 1;
        default: return Math.sin(2 * Math.PI * x);
      }
    }

    function grid() {
      ctx.fillStyle = '#0d0f0e'; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 1;
      for (var i = 1; i < 10; i++) { var x = Math.round(W * i / 10) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (var j = 1; j < 8; j++) { var y = Math.round(H * j / 8) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath(); ctx.moveTo(W / 2 + .5, 0); ctx.lineTo(W / 2 + .5, H); ctx.moveTo(0, H / 2 + .5); ctx.lineTo(W, H / 2 + .5); ctx.stroke();
      // tick marks on center axes
      for (var k = 0; k <= 50; k++) { var tx = W * k / 50; ctx.beginPath(); ctx.moveTo(tx, H / 2 - 3); ctx.lineTo(tx, H / 2 + 3); ctx.stroke(); }
    }

    function trace(pts, color, glow) {
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round';
      ctx.shadowColor = color; ctx.shadowBlur = glow;
      ctx.beginPath();
      pts.forEach(function (p, i) { i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
      ctx.stroke();
      ctx.restore();
    }

    function frame() {
      grid();
      var accent = css('--accent') || '#ff7a45';
      var A = st.amp * H * 0.42, N = 400, pts = [], pts2 = [];
      if (!st.xy) {
        for (var i = 0; i <= N; i++) {
          var x = i / N;
          var v = wave(st.wave, x * st.freq + st.t) + (Math.random() - 0.5) * st.noise * 2;
          pts.push([x * W, H / 2 - v * A]);
          pts2.push([x * W, H / 2 - Math.sin(2 * Math.PI * (x * st.freq + st.t) + Math.PI / 2) * A * 0.35 + H * 0.28]);
        }
        trace(pts2, 'rgba(120, 200, 255, 0.55)', 6);
        trace(pts, accent, 12);
      } else {
        var ratio = Math.max(1, Math.round(st.freq / 1.5));
        for (var k = 0; k <= 1200; k++) {
          var tt = k / 1200;
          var xv = Math.sin(2 * Math.PI * tt + st.t * 2), yv = wave(st.wave, tt * ratio + 0.25);
          pts.push([W / 2 + xv * A * 1.2 + (Math.random() - .5) * st.noise * 20, H / 2 - yv * A]);
        }
        trace(pts, accent, 12);
      }
      ctx.font = '11px JetBrains Mono, monospace';
      ctx.fillStyle = accent; ctx.fillText('CH1', 8, 16);
      if (!st.xy) { ctx.fillStyle = 'rgba(120,200,255,0.8)'; ctx.fillText('CH2', 40, 16); }
      ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.fillText(st.xy ? 'X-Y' : 'TRIG ↑ AUTO', W - 90, 16);
      readout();
      if (st.run && !reduce) st.t -= 0.004 * st.freq;
    }

    var ro = document.getElementById('scope-readout');
    function readout() {
      var hz = Math.round(st.freq * 100);
      ro.textContent = st.xy ? 'lissajous ' + Math.max(1, Math.round(st.freq / 1.5)) + ':1' : 'f = ' + hz + ' Hz · ' + (st.amp * 4).toFixed(1) + ' Vpp';
    }

    function loop() { frame(); requestAnimationFrame(loop); }
    loop();

    // controls
    document.querySelectorAll('#wave-seg button').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('#wave-seg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        st.wave = b.dataset.w; if (osc) osc.type = st.wave;
      });
    });
    document.getElementById('sc-freq').addEventListener('input', function () { st.freq = +this.value; if (osc) osc.frequency.setTargetAtTime(st.freq * 100, actx.currentTime, 0.02); });
    document.getElementById('sc-amp').addEventListener('input', function () { st.amp = +this.value; if (gain) gain.gain.setTargetAtTime(st.amp * 0.06, actx.currentTime, 0.02); });
    document.getElementById('sc-noise').addEventListener('input', function () { st.noise = +this.value; });
    var xyBtn = document.getElementById('sc-xy');
    xyBtn.addEventListener('click', function () { st.xy = !st.xy; xyBtn.classList.toggle('on', st.xy); });
    var runBtn = document.getElementById('sc-run');
    runBtn.addEventListener('click', function () { st.run = !st.run; runBtn.classList.toggle('on', st.run); runBtn.textContent = st.run ? 'run' : 'stop'; });

    // sound: the trace frequency × 100 as an actual tone
    var actx = null, osc = null, gain = null;
    var sndBtn = document.getElementById('sc-sound');
    sndBtn.addEventListener('click', function () {
      if (osc) { osc.stop(); osc = null; sndBtn.textContent = '🔈 listen'; sndBtn.classList.remove('on'); return; }
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      actx = actx || new AC();
      osc = actx.createOscillator(); gain = actx.createGain();
      osc.type = st.wave; osc.frequency.value = st.freq * 100;
      gain.gain.value = st.amp * 0.06;
      osc.connect(gain).connect(actx.destination); osc.start();
      sndBtn.textContent = '🔊 mute'; sndBtn.classList.add('on');
    });
  })();

  /* =====================================================================
   * LOCAL CLOCK
   * ===================================================================== */
  var clock = document.getElementById('clock');
  if (clock) (function () {
    var TZ = 'America/Indiana/Indianapolis';
    var ctx = clock.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 2), S = 150;
    clock.width = S * dpr; clock.height = S * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var digital = document.getElementById('clock-digital');
    var status = document.getElementById('clock-status');
    var diffEl = document.getElementById('clock-diff');

    function parts(d) {
      var f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
      var o = {}; f.formatToParts(d).forEach(function (p) { o[p.type] = p.value; });
      return { h: (+o.hour) % 24, m: +o.minute, s: +o.second, wd: o.weekday };
    }

    function mood(h, wd) {
      var weekend = wd === 'Sat' || wd === 'Sun';
      if (h < 1) return 'probably still coding 🌙';
      if (h < 8) return 'probably asleep 😴';
      if (h < 9) return 'waking up ☕';
      if (h < 12) return weekend ? 'probably playing chess ♟' : 'probably in class 📚';
      if (h < 13) return 'lunch break 🍜';
      if (h < 17) return weekend ? 'probably building something 🔧' : 'probably in the lab 🔬';
      if (h < 19) return 'probably at karate 🥋';
      if (h < 23) return 'probably coding 💻';
      return 'should be asleep, probably isn’t 🌙';
    }

    function offsetText(now) {
      var there = new Date(now.toLocaleString('en-US', { timeZone: TZ }));
      var here = new Date(now.toLocaleString('en-US'));
      var diff = Math.round((there - here) / 36e5 * 2) / 2;
      if (diff === 0) return 'same time zone as you';
      var a = Math.abs(diff);
      return a + ' hour' + (a === 1 ? '' : 's') + (diff > 0 ? ' ahead of' : ' behind') + ' you';
    }

    function draw() {
      var now = new Date(), p = parts(now);
      var ink = css('--ink'), ink3 = css('--ink-3'), acc = css('--accent'), line = css('--line');
      var c = S / 2, R = S / 2 - 6;
      ctx.clearRect(0, 0, S, S);
      ctx.beginPath(); ctx.arc(c, c, R, 0, Math.PI * 2); ctx.strokeStyle = line; ctx.lineWidth = 2; ctx.stroke();
      for (var i = 0; i < 60; i++) {
        var a = i / 60 * Math.PI * 2, big = i % 5 === 0;
        ctx.beginPath();
        ctx.moveTo(c + Math.sin(a) * (R - (big ? 10 : 5)), c - Math.cos(a) * (R - (big ? 10 : 5)));
        ctx.lineTo(c + Math.sin(a) * (R - 2), c - Math.cos(a) * (R - 2));
        ctx.strokeStyle = big ? ink : ink3; ctx.lineWidth = big ? 2 : 1; ctx.stroke();
      }
      function hand(frac, len, w, col) {
        var a = frac * Math.PI * 2;
        ctx.beginPath(); ctx.moveTo(c - Math.sin(a) * 8, c + Math.cos(a) * 8);
        ctx.lineTo(c + Math.sin(a) * len, c - Math.cos(a) * len);
        ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.stroke();
      }
      hand(((p.h % 12) + p.m / 60) / 12, R * 0.5, 4, ink);
      hand((p.m + p.s / 60) / 60, R * 0.75, 3, ink);
      hand(p.s / 60, R * 0.85, 1.5, acc);
      ctx.beginPath(); ctx.arc(c, c, 3.5, 0, Math.PI * 2); ctx.fillStyle = acc; ctx.fill();

      digital.textContent = [p.h, p.m, p.s].map(function (n) { return (n < 10 ? '0' : '') + n; }).join(':');
      status.textContent = mood(p.h, p.wd);
      diffEl.textContent = offsetText(now);
    }
    draw(); setInterval(draw, 1000);
  })();
})();
