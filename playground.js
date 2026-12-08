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
   * OSCILLOSCOPE: function generator → CH1, RC low-pass output → CH2
   * ===================================================================== */
  var scope = document.getElementById('scope');
  if (scope) (function () {
    var ctx = scope.getContext('2d');
    var VDIV = [0.05, 0.1, 0.2, 0.5, 1, 2, 5];                       // volts / div
    var TDIV = [10e-6, 20e-6, 50e-6, 100e-6, 200e-6, 500e-6, 1e-3, 2e-3, 5e-3, 10e-3]; // sec / div
    var WAVES = ['sine', 'square', 'triangle', 'sawtooth'];
    var RC = 1 / (2 * Math.PI * 1000);                               // fc = 1 kHz
    var st = { freq: 440, ampl: 4, vi: 4, ti: 5, trig: 0, wave: 0, ch1: true, ch2: true, run: true, xy: false, drift: 0, frozen: null };
    var W, H, dpr, GX = 10, GY = 8;

    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = scope.clientWidth; H = scope.clientHeight;
      scope.width = W * dpr; scope.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    size(); window.addEventListener('resize', size);

    function wv(kind, ph) { // ph in cycles
      var p = ph - Math.floor(ph);
      switch (WAVES[kind]) {
        case 'square': return p < 0.5 ? 1 : -1;
        case 'triangle': return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
        case 'sawtooth': return 2 * p - 1;
        default: return Math.sin(2 * Math.PI * p);
      }
    }
    function fmtV(v) { return Math.abs(v) < 1 ? (v * 1000).toFixed(0) + ' mV' : v.toFixed(v < 10 ? 2 : 1) + ' V'; }
    function fmtT(t) { return t < 1e-3 ? +(t * 1e6).toFixed(1) + ' µs' : t < 1 ? +(t * 1e3).toFixed(2) + ' ms' : t.toFixed(2) + ' s'; }
    function fmtF(f) { return f >= 1000 ? +(f / 1000).toFixed(2) + ' kHz' : f.toFixed(f < 100 ? 1 : 0) + ' Hz'; }

    /* find the phase where the signal crosses the trigger level going up */
    function trigPhase() {
      var A = st.ampl / 2, lvl = st.trig;
      if (Math.abs(lvl) >= A) return null;                           // can't trigger
      for (var i = 0; i < 400; i++) {
        var p = i / 400, a = A * wv(st.wave, p), b = A * wv(st.wave, p + 1 / 400);
        if (a <= lvl && b > lvl) return p;
      }
      return null;
    }

    function sample() {
      var span = TDIV[st.ti] * GX, N = 700, dt = span / N, A = st.ampl / 2, f = st.freq;
      var tp = trigPhase(), triggered = tp != null;
      var start = triggered ? tp / f : st.drift;                       // seconds
      // CH1 and CH2 (RC filter run with a pre-roll so it reaches steady state)
      var pre = Math.max(6 * RC, 3 / f), steps = Math.ceil(pre / dt), y = 0, a1 = [], a2 = [];
      for (var k = -steps; k <= N; k++) {
        var t = start + k * dt, v = A * wv(st.wave, f * t);
        y += (v - y) * (dt / (RC + dt));
        if (k >= 0) { a1.push(v + (Math.random() - 0.5) * 0.012 * st.ampl); a2.push(y); }
      }
      return { a1: a1, a2: a2, triggered: triggered, N: N };
    }

    function grid() {
      ctx.fillStyle = '#05080a'; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.translate(0, 18); var h = H - 36;
      ctx.fillStyle = 'rgba(160,180,200,0.22)';
      for (var i = 0; i <= GX; i++) for (var j = 0; j <= GY * 5; j++) ctx.fillRect(Math.round(W * i / GX), Math.round(h * j / (GY * 5)), 1, 1);
      for (var j2 = 0; j2 <= GY; j2++) for (var i2 = 0; i2 <= GX * 5; i2++) ctx.fillRect(Math.round(W * i2 / (GX * 5)), Math.round(h * j2 / GY), 1, 1);
      ctx.fillStyle = 'rgba(160,180,200,0.35)';
      for (var k = 0; k <= GX * 5; k++) ctx.fillRect(Math.round(W * k / (GX * 5)), h / 2 - 3, 1, 6);
      for (var k2 = 0; k2 <= GY * 5; k2++) ctx.fillRect(W / 2 - 3, Math.round(h * k2 / (GY * 5)), 6, 1);
      ctx.strokeStyle = 'rgba(160,180,200,0.25)'; ctx.strokeRect(0.5, 0.5, W - 1, h - 1);
      ctx.restore();
      return H - 36;
    }

    function trace(arr, col, h, vdiv, N) {
      ctx.save(); ctx.translate(0, 18);
      ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.shadowColor = col; ctx.shadowBlur = 8; ctx.lineJoin = 'round';
      ctx.beginPath();
      for (var i = 0; i <= N; i++) {
        var x = i / N * W, y = h / 2 - arr[i] / vdiv * (h / GY);
        y = Math.max(-2, Math.min(h + 2, y));
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke(); ctx.restore();
    }

    var blink = 0;
    function draw() {
      var h = grid(), vdiv = VDIV[st.vi];
      var d = st.run || !st.frozen ? sample() : st.frozen;
      if (st.run) st.frozen = d;
      if (!d.triggered && st.run) st.drift += TDIV[st.ti] * 0.37;

      if (st.xy) {
        ctx.save(); ctx.translate(0, 18);
        ctx.strokeStyle = '#7dff9b'; ctx.shadowColor = '#7dff9b'; ctx.shadowBlur = 8; ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (var i = 0; i <= d.N; i++) {
          var x = W / 2 + d.a1[i] / vdiv * (h / GY), y = h / 2 - d.a2[i] / vdiv * (h / GY);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke(); ctx.restore();
      } else {
        if (st.ch2) trace(d.a2, '#4ad8ff', h, vdiv, d.N);
        if (st.ch1) trace(d.a1, '#ffd84a', h, vdiv, d.N);
        var ty = 18 + h / 2 - st.trig / vdiv * (h / GY);
        if (ty > 18 && ty < 18 + h) { ctx.fillStyle = '#ff9f43'; ctx.beginPath(); ctx.moveTo(W - 1, ty); ctx.lineTo(W - 8, ty - 4); ctx.lineTo(W - 8, ty + 4); ctx.fill(); }
      }

      ctx.font = '600 10px JetBrains Mono, monospace'; ctx.textBaseline = 'middle';
      var x0, yy;
      function tag(text, col, bg) {
        if (!text) return;
        var w = ctx.measureText(text).width + 8;
        if (bg) { ctx.fillStyle = bg; ctx.fillRect(x0, yy - 7, w, 14); }
        ctx.fillStyle = col; ctx.fillText(text, x0 + 4, yy); x0 += w + 6;
      }
      x0 = 2; yy = 9;
      tag(st.run ? 'RUN' : 'STOP', '#05080a', st.run ? '#3ddc84' : '#e5484d');
      blink = (blink + 1) % 50;
      tag(d.triggered ? "TRIG'D" : (blink < 25 ? 'NO TRIG' : ''), d.triggered ? '#3ddc84' : '#ff9f43');
      tag(st.xy ? 'X-Y' : 'H ' + fmtT(TDIV[st.ti]) + '/div', '#cfd6dd');
      ctx.fillStyle = '#ff9f43'; ctx.textAlign = 'right'; ctx.fillText('T↑ ' + fmtV(st.trig), W - 4, yy); ctx.textAlign = 'left';

      var vpp2 = Math.max.apply(null, d.a2) - Math.min.apply(null, d.a2);
      x0 = 2; yy = H - 9;
      tag('CH1 ' + fmtV(vdiv) + '/div', '#ffd84a');
      tag('Vpp ' + fmtV(st.ampl), '#ffd84a');
      tag('f ' + fmtF(st.freq), '#ffd84a');
      if (W > 380) tag('CH2 Vpp ' + fmtV(vpp2), '#4ad8ff');
      requestAnimationFrame(draw);
    }
    draw();

    /* ---- knobs ---- */
    var KN = {
      freq: { get: function () { return Math.log(st.freq / 20) / Math.log(250); }, set: function (u) { st.freq = 20 * Math.pow(250, u); toneUpdate(); }, step: 0.02 },
      ampl: { get: function () { return (st.ampl - 0.2) / 7.8; }, set: function (u) { st.ampl = 0.2 + u * 7.8; toneUpdate(); }, step: 0.025 },
      vdiv: { get: function () { return st.vi / (VDIV.length - 1); }, set: function (u) { st.vi = Math.round(u * (VDIV.length - 1)); }, step: 1 / (VDIV.length - 1), discrete: VDIV.length },
      tdiv: { get: function () { return st.ti / (TDIV.length - 1); }, set: function (u) { st.ti = Math.round(u * (TDIV.length - 1)); }, step: 1 / (TDIV.length - 1), discrete: TDIV.length },
      trig: { get: function () { return (st.trig + 4) / 8; }, set: function (u) { st.trig = Math.round((u * 8 - 4) * 20) / 20; }, step: 0.0125 }
    };
    var knobs = document.querySelectorAll('.knob2');
    function paintKnobs() {
      knobs.forEach(function (k) { var u = KN[k.dataset.k].get(); k.querySelector('i').style.transform = 'rotate(' + (-135 + u * 270) + 'deg)'; });
    }
    function nudge(k, dir) {
      var d = KN[k], u = Math.max(0, Math.min(1, d.get() + dir * d.step));
      d.set(u); paintKnobs();
    }
    knobs.forEach(function (k) {
      var key = k.dataset.k, drag = null;
      k.addEventListener('pointerdown', function (e) { drag = { y: e.clientY, u: KN[key].get(), acc: 0 }; k.setPointerCapture(e.pointerId); e.preventDefault(); });
      k.addEventListener('pointermove', function (e) {
        if (!drag) return;
        var dy = drag.y - e.clientY, d = KN[key];
        if (d.discrete) { var steps = Math.trunc(dy / 18); if (steps !== drag.acc) { nudge(key, steps - drag.acc); drag.acc = steps; } }
        else { d.set(Math.max(0, Math.min(1, drag.u + dy / 160))); paintKnobs(); }
      });
      k.addEventListener('pointerup', function () { drag = null; });
      k.addEventListener('wheel', function (e) { e.preventDefault(); nudge(key, e.deltaY < 0 ? 1 : -1); }, { passive: false });
      k.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { nudge(key, 1); e.preventDefault(); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { nudge(key, -1); e.preventDefault(); }
      });
    });
    paintKnobs();

    /* ---- buttons ---- */
    function btn(id, fn) { document.getElementById(id).addEventListener('click', fn); }
    btn('sib-wave', function () { st.wave = (st.wave + 1) % WAVES.length; this.textContent = WAVES[st.wave].replace('sawtooth', 'saw').replace('triangle', 'tri'); if (osc) osc.type = WAVES[st.wave]; });
    btn('sib-ch1', function () { st.ch1 = !st.ch1; this.classList.toggle('on', st.ch1); });
    btn('sib-ch2', function () { st.ch2 = !st.ch2; this.classList.toggle('on', st.ch2); });
    btn('sib-run', function () { st.run = !st.run; this.classList.toggle('on', st.run); this.textContent = st.run ? 'RUN' : 'STOP'; });
    btn('sib-xy', function () { st.xy = !st.xy; this.classList.toggle('on', st.xy); });
    btn('sib-auto', function () {
      // ~2.5 periods across the screen, signal ~6 divisions tall, trigger at 0 V
      var want = 2.5 / st.freq / GX, best = 0;
      TDIV.forEach(function (t, i) { if (Math.abs(Math.log(t / want)) < Math.abs(Math.log(TDIV[best] / want))) best = i; });
      st.ti = best;
      var vb = VDIV.length - 1;
      for (var i = 0; i < VDIV.length; i++) if (st.ampl / VDIV[i] <= 7) { vb = i; break; }
      st.vi = vb; st.trig = 0; st.run = true;
      var r = document.getElementById('sib-run'); r.classList.add('on'); r.textContent = 'RUN';
      paintKnobs();
    });

    /* ---- tone ---- */
    var actx = null, osc = null, gain = null;
    function toneUpdate() { if (osc) { osc.frequency.setTargetAtTime(st.freq, actx.currentTime, 0.02); gain.gain.setTargetAtTime(Math.min(0.08, st.ampl * 0.012), actx.currentTime, 0.02); } }
    btn('sib-sound', function () {
      if (osc) { osc.stop(); osc = null; this.textContent = '🔈 tone'; this.classList.remove('on'); return; }
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      actx = actx || new AC();
      osc = actx.createOscillator(); gain = actx.createGain();
      osc.type = WAVES[st.wave]; osc.frequency.value = st.freq; gain.gain.value = Math.min(0.08, st.ampl * 0.012);
      osc.connect(gain).connect(actx.destination); osc.start();
      this.textContent = '🔊 mute'; this.classList.add('on');
    });
  })();

  /* =====================================================================
   * LOCAL CLOCK
   * ===================================================================== */
  var clock = document.getElementById('clock');
  if (clock) (function () {
    var TZ = 'America/Indiana/Indianapolis';
    var ctx = clock.getContext('2d');
    var dpr = Math.min(window.devicePixelRatio || 1, 2), S = 110;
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
