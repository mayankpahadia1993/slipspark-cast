(function () {
  "use strict";

  // A new game on the TV (testers only; docs/design/NEW_GAMES.md "The TV"): the match drawn from the phone's drawing
  // operations, the words in HTML over the canvas, a card while the player chooses and sets up, and the result. The page's
  // half of it, the same for every game: receiver-penalties.js and receiver-badminton.js each give it a `spec` and install
  // it. Each game has a channel of its own: cricket's stadium and pickleball's court are untouched, and nothing of a game's
  // is built, fetched or decoded until a phone starts or asks for it.
  //
  // Phone -> TV: hello {v, ops, debug?, x?}, ping {i}, sync {o}, view {v: off|ready|match|result, ready?, match?, result?},
  // f {n, s, o, h?, ...}, end.
  // TV -> phone: ready {<name>, version, canvas, plan, ops, go, weak?}, pong {i, r}, loaded {ms, files, missing, mb}, go
  // {ms, why, shown}, stats {fps, gap, frames, drawMs, drawMax, queue, stale, delay, late, missing, worst, held, skipped},
  // error {where, message}.
  //
  // One opaque canvas draws everything (the plate too), about nine drawImages a frame. A game's pictures (`spec.folder`,
  // small/ for a Chromecast dongle) are few and small enough that every one of them is decoded once, before the match shows,
  // and kept until the player leaves the game: none is decoded during play (`everyPicture`; a game with more than a TV can
  // hold brings its own, `spec.pictures`). The hello's `x` (benches): `weak` 1/0.
  //
  // spec: {name, namespace, label, global (the module on `window`, for tests), prefix (of its CSS classes and data-
  // attributes), core (VERSION, LETTERS, decodeFrame, sceneAt, paint, emptyScene, files, matchWords, hudView, readyView,
  // resultView, gameAfter and what receiver-game-core.js gives), folder, still (the picture under the cards), people,
  // css, hud and result (HTML, in the match's words and under the result's title), renderHUD and renderResult (view, parts,
  // {setText, show}), whilePaused?(scene)}.
  //
  // And what only some games need, so that no game's wants are written here: pictures?(host) (a store of its own, as
  // `everyPicture` is one), ready? (what more it says of itself in `ready`), hear?(message, frame, game) (each message after
  // this has had it, `frame` a decoded one, so a game may have messages of its own), and `still` may be a function of the
  // match's words (a card over another place for another kind of match).
  //
  // The TV apps that carry these pages with them (tools/samsung-tv) give `page.localOptions`: localImages (pictures by their
  // path, where nothing can be fetched), manifest, bitmaps, canvasWidth, weak, base.
  const VERSION_AT = "?v=";

  // The app's own look (iOS StadiumStyle), laid out on a 1280 x 720 stage and scaled to the TV. No blur, and nothing that
  // moves on its own (a Chromecast pays for it every frame). `_game` and `_-` become the game's own.
  const CSS = `
._game { --cream: #fcf5de; --ink: 18, 43, 38; --gold: #ffc252; --green: #1f8a5c; position: fixed; inset: 0; z-index: 15; overflow: hidden; background: #000; color: var(--cream);
  font-family: Nunito, "Varela Round", "Google Sans", system-ui, sans-serif; }
._-stage { position: absolute; left: 50%; top: 50%; width: min(100vw, 177.7778vh); height: min(56.25vw, 100vh); transform: translate(-50%, -50%); overflow: hidden; background: rgb(8, 15, 26); }
._-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
._-over { position: absolute; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; pointer-events: none; }
._-paused { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(8, 15, 26, .45); }
._-paused strong { max-width: 860px; padding: 30px 64px; border-radius: 44px; background: rgba(var(--ink), .94); box-shadow: inset 0 0 0 2px rgba(252,245,222,.16); text-align: center; font-size: 74px; line-height: 1.12; font-weight: 900; }
._-cover { position: absolute; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; display: flex; align-items: center; justify-content: center; background: radial-gradient(ellipse at 50% 42%, rgba(var(--ink), .66), rgba(8, 15, 26, .9)); }
._-card { max-width: 960px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 18px; }
._-card .brand-mark { font-size: 26px; }
._-eyebrow { color: var(--gold); font-size: 18px; line-height: 1.2; font-weight: 900; letter-spacing: 3.4px; text-transform: uppercase; }
._-card h1 { margin: 0; font: 900 70px/1 Nunito, "Varela Round", sans-serif; letter-spacing: -.02em; color: var(--cream); }
._-card p { margin: 0; max-width: 780px; color: rgba(252,245,222,.84); font-size: 25px; line-height: 1.3; font-weight: 650; }
._-score { position: absolute; left: 40px; top: 32px; border-radius: 26px; overflow: hidden; background: var(--cream); color: rgb(var(--ink)); box-shadow: 0 5px 14px rgba(0,0,0,.28); }
._-rows { padding: 12px 23px 10px; display: flex; flex-direction: column; gap: 13px; }
._-row { display: flex; align-items: center; gap: 14px; }
._-turn { flex: none; width: 13px; height: 13px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px rgba(var(--ink), .15); }
._-row.on ._-turn { background: var(--gold); box-shadow: inset 0 0 0 1.5px rgba(var(--ink), .35); }
._-name { font-size: 18px; line-height: 1; font-weight: 900; letter-spacing: 2.2px; color: rgba(var(--ink), .72); white-space: nowrap; }
._-foot { padding: 8px 23px; background: rgba(var(--ink), .08); font-size: 16px; line-height: 1.1; font-weight: 900; letter-spacing: 2.2px; white-space: nowrap; }
._-foot span { color: rgba(var(--ink), .6); margin-right: 10px; }
._-result h1.won { color: var(--gold); }
._-final { display: flex; align-items: center; gap: 34px; margin: 6px 0; }
._-side { min-width: 230px; display: flex; flex-direction: column; align-items: center; gap: 12px; }
._-side strong { font-size: 124px; line-height: .9; font-weight: 900; font-variant-numeric: tabular-nums; color: rgba(252,245,222,.78); }
._-side.won strong { color: var(--gold); }
._-side span { font-size: 18px; line-height: 1; font-weight: 900; letter-spacing: 3px; color: rgba(252,245,222,.74); }
._-dash { font-style: normal; font-size: 64px; font-weight: 900; color: rgba(252,245,222,.42); }
._-chip { z-index: 5; }
._game [hidden] { display: none !important; }
._game[data-weak="1"] ._-over *, ._game[data-weak="1"] ._-over { box-shadow: none; }
`;
  const css = (spec) => (CSS + spec.css).replace(/\._game/g, "." + spec.name).replace(/\._-/g, "." + spec.prefix + "-");

  const HTML = `
<div class="_-stage" data-_="stage">
  <canvas class="_-canvas" data-_="canvas" width="1280" height="720"></canvas>
  <div class="_-over" data-_="hud" hidden>
    <!--hud-->
    <div class="_-paused" data-_="paused" hidden><strong data-_="paused-text"></strong></div>
  </div>
  <div class="_-cover" data-_="ready" hidden><div class="_-card">
    <div class="brand-mark" aria-label="RallyCade"><img class="brand-icon" src="rallycade-icon.png" alt=""><span>RALLYCADE</span></div>
    <span class="_-eyebrow" data-_="ready-eyebrow"></span><h1 data-_="ready-title"></h1><p data-_="ready-detail"></p>
  </div></div>
  <div class="_-cover _-result" data-_="result" hidden><div class="_-card">
    <span class="_-eyebrow" data-_="result-eyebrow"></span><h1 data-_="result-title"></h1>
    <!--result-->
  </div></div>
  <div class="scene-chip _-chip" data-_="chip" hidden></div>
</div>`;
  const html = (spec) => HTML.replace("<!--hud-->", spec.hud).replace("<!--result-->", spec.result).replace(/([" ])_-/g, "$1" + spec.prefix + "-").replace(/data-_=/g, "data-" + spec.prefix + "=");

  function createGame(spec, options) {
    const core = spec.core, name = spec.name;
    const sceneCore = window.RallycadeSceneCore;
    // Cricket's canvas plan, rate watch and warm reports, through the layer every game uses (receiver-tv-game.js).
    const tvGame = window.RallycadeTVGame;
    const pickleballCore = window.RallycadePickleballCore;
    const version = (window.RallycadePickleball && window.RallycadePickleball.RECEIVER_VERSION) || 0;
    const send = options.send || (() => {});
    const now = options.now || (() => performance.now());
    const base = options.base || spec.folder;
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const weakDongle = options.weak !== undefined ? !!options.weak : !!(sceneCore && sceneCore.isWeakDongle && sceneCore.isWeakDongle(ua));
    let weak = weakDongle;
    const playout = core.createPlayout();

    // MARK: The page's own pieces, built when the game is first shown

    let root = null, stage = null, canvas = null, ctx = null;
    const parts = {};
    function build() {
      if (root) return;
      const style = document.createElement("style");
      style.id = name + "-style";
      style.textContent = css(spec);
      document.head.appendChild(style);
      root = document.createElement("section");
      root.id = name;
      root.className = name;
      root.hidden = true;
      root.setAttribute("aria-label", spec.label);
      root.innerHTML = html(spec);
      const after = document.getElementById("pickleball");
      if (after && after.parentNode) after.parentNode.insertBefore(root, after.nextSibling); else document.body.appendChild(root);
      root.querySelectorAll("[data-" + spec.prefix + "]").forEach((node) => { parts[node.dataset[spec.prefix]] = node; });
      stage = parts.stage; canvas = parts.canvas;
      ctx = canvas.getContext("2d", { alpha: false });
      if (weak) root.dataset.weak = "1";
    }
    function setText(node, value) { const text = value == null ? "" : String(value); if (node && node.textContent !== text) node.textContent = text; }
    function show(node, on) { if (node && node.hidden === !!on) node.hidden = !on; }

    // MARK: Pictures

    function currentMemoryPlan() { return core.memoryPlan({ weak, canvas: plannedCanvasWidth() }); }
    const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
    // Fetched, and asked for twice more if it did not come (a Chromecast just after a deploy). In a TV app that cannot fetch
    // its own files a picture is its path.
    function get(url, kind, tries) {
      if (options.localImages && kind === "blob") return Promise.resolve(base + url);
      return fetch(base + url + VERSION_AT + version).then((response) => { if (!response.ok) throw new Error("fetch " + url + " " + response.status); return response[kind](); })
        .catch((error) => { if (tries <= 0) throw error; return later(600).then(() => get(url, kind, tries - 1)); });
    }
    const store = (spec.pictures || everyPicture)({ core, options, now, send, report, get, plan: currentMemoryPlan, came: warm });
    const pictures = store.pictures;
    // Drawn once as soon as it is decoded, under whatever card is up: its pixels are where the canvas draws from before the
    // match needs them, not on the frame that first does.
    function warm(picture) {
      if (!ctx || !canvas.width || (view === "match" && drawn)) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(picture.image, 0, 0, picture.width, picture.height, 0, 0, 8, 8);
      stillKey = "";
      paintStill();
    }

    // Receiver 83's rule: a TV that waits for a game (`waitForGame`) fetches only the one the player is in.
    let wanted = !options.waitForGame, asked = false, releases = 0;
    function preload() { asked = true; if (wanted) store.load(); }
    function selectGame(game) {
      const was = wanted;
      wanted = game === name || !options.waitForGame;
      if (wanted) { if (asked) store.load(); } else if (was) releaseGame();
    }
    // The player left the game: everything it holds goes, as the other games' does (receiver 117), and loads again the
    // next time it is chosen.
    function releaseGame() {
      // The sport can change on the main channel while this sender is disconnected.
      // Retire the overlay even if the court is still loading or "off" never arrived.
      if (view !== "off") setView({ v: "off" });
      if (store.empty) return;
      releases += 1;
      stop();
      letGo();
    }
    function letGo() {
      store.letGo();
      pictures.brushes = null;
      lastPeople = {}; lastKey = ""; stillKey = "";
      freeCanvas();
    }
    function freeCanvas() { if (canvas && canvas.width) { canvas.width = 0; canvas.height = 0; canvasPx = 0; lastKey = ""; stillKey = ""; } }

    // MARK: Canvas

    const storage = (() => { try { return window.localStorage; } catch (error) { return null; } })();
    const perf = tvGame ? tvGame.createPerf({ game: name, ua, storage, pathname: location.pathname }) : null;
    let planned = null, plannedWeak = null, canvasPx = 0, scale = 0;
    function currentPlan() {
      if (perf && perf.narrowed()) return perf.narrowed();
      if (!planned || plannedWeak !== weak) {
        plannedWeak = weak;
        planned = tvGame ? tvGame.plan({ game: name, ua, weak, storage, pathname: location.pathname }) : { width: weak ? 854 : 1280, adaptive: false, why: "fallback" };
      }
      return planned;
    }
    function stageWidth() { return (stage && stage.getBoundingClientRect().width) || window.innerWidth || 1280; }
    function plannedCanvasWidth() { return options.canvasWidth || (tvGame ? tvGame.width(stageWidth(), window.devicePixelRatio, currentPlan()) : 1280); }
    function sizeCanvas() {
      if (!canvas) return;
      const width = plannedCanvasWidth();
      if (width !== canvasPx || canvas.width !== width) {
        canvasPx = width;
        canvas.width = width;
        canvas.height = Math.round(width * 9 / 16);
        lastKey = ""; stillKey = "";
      }
      if (!pictures.brushes) pictures.brushes = core.brushes((w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; });
      const next = stageWidth() / core.STAGE.width;
      if (scale !== next) { scale = next; for (const part of ["hud", "ready", "result"]) parts[part].style.transform = "scale(" + scale + ")"; }
    }

    // MARK: Drawing

    let view = "off", readyWords = null, resultWords = null, words = core.matchWords(null);
    let drawn = false, raf = 0, running = false, debug = false, lastKey = "", stillKey = "", lastPeople = {};
    const stats = { repeats: 0, draws: [], drawMs: [], frames: 0, missing: 0, skipped: 0, since: now(), lastDraw: null, stale: 0, queue: 0 };

    // A person whose picture did not come keeps the last picture drawn of them, where they were: never nobody there.
    function withPeople(scene) {
      let short = false;
      const lacks = {};
      for (const op of scene.ops) if (op.k === "f" && op.alpha > 0.5 && !store.has(op.sheet)) { lacks[op.who] = true; short = true; }
      for (const who of spec.people) {
        const figures = scene.ops.filter((op) => op.k === "f" && op.who === who);
        if (figures.length && !lacks[who]) lastPeople[who] = figures;
      }
      if (!short) return scene;
      const placed = {}, ops = [];
      for (const op of scene.ops) {
        if (op.k !== "f" || !lacks[op.who]) { ops.push(op); continue; }
        if (!placed[op.who]) { placed[op.who] = true; (lastPeople[op.who] || []).forEach((figure) => ops.push(figure)); }
      }
      return Object.assign({}, scene, { ops });
    }

    // Draws the frame for TV time `local`; true when something was drawn.
    function drawAt(local, tick) {
      const shown = core.sceneAt(playout, local, store.manifest);
      if (!shown || !ctx || !canvas.width) return false;
      if (!drawn && store.locker && store.locker.waiting(matchAt, local)) return false;
      renderHUD(shown.hud);
      // What a game shows behind the pause's words may be its own (the shootout's is never black).
      const waits = !!shown.hud && (shown.hud.p === 1 || shown.hud.p === 2);
      const key = shown.key + ":" + store.generation + ":" + canvas.width + (waits ? ":p" : "");
      if (key === lastKey) { if (tick) stats.repeats++; return false; }
      const scene = waits && spec.whilePaused ? spec.whilePaused(shown.scene) : shown.scene;
      const started = now(), missing = core.paint(ctx, withPeople(scene), canvas.width, canvas.height, pictures);
      lastKey = key; stillKey = "";
      stats.missing += missing.length;
      stats.drawMs.push(now() - started);
      if (stats.lastDraw !== null) stats.draws.push(local - stats.lastDraw);
      stats.lastDraw = local; stats.stale = shown.stale; stats.queue = shown.ahead;
      // The match shows once the pictures it begins with are in (or will not come).
      if (!drawn && store.ready) { drawn = true; applyView(); }
      return true;
    }

    // The empty goal, or court, under a card, when no match is on the canvas.
    function paintStill() {
      if (!ctx || view === "off" || (view === "match" && drawn) || (view === "result" && lastKey)) return;
      sizeCanvas();
      const still = typeof spec.still === "function" ? spec.still(words) : spec.still, here = !!store.manifest && store.has(still);
      const key = (here ? still : "dark") + ":" + canvas.width;
      if (key === stillKey) return;
      stillKey = key;
      if (here) core.paint(ctx, core.emptyScene(store.manifest, still), canvas.width, canvas.height, pictures);
      else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = "rgb(" + core.DARK.join(",") + ")"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    }

    // MARK: Words over the picture

    const ui = { setText, show };
    let hudKey = "";
    function renderHUD(h) {
      const key = JSON.stringify(h || {});
      if (key === hudKey) return;
      hudKey = key;
      const v = core.hudView(h, words);
      spec.renderHUD(v, parts, ui);
      setText(parts["paused-text"], v.pause); show(parts.paused, v.pause !== null);
    }
    function renderReady() {
      const r = core.readyView(readyWords, words, view === "match");
      setText(parts["ready-eyebrow"], r.eyebrow); setText(parts["ready-title"], r.title); setText(parts["ready-detail"], r.detail); show(parts["ready-detail"], !!r.detail);
    }
    function renderResult() {
      const r = core.resultView(resultWords);
      setText(parts["result-eyebrow"], r.eyebrow); setText(parts["result-title"], r.title); parts["result-title"].classList.toggle("won", r.won);
      spec.renderResult(r, parts, ui);
    }
    function applyView() {
      if (view !== "off") build();
      if (!root) return;
      root.hidden = view === "off";
      document.body.dataset[name] = view;
      root.dataset.view = view;
      const card = view === "ready" || (view === "match" && !drawn);
      if (card) renderReady();
      if (view === "result") renderResult();
      show(parts.ready, card);
      show(parts.result, view === "result");
      show(parts.hud, view === "match" && drawn);
      if (view === "match") start(); else stop();
      if (view !== "off") { sizeCanvas(); paintStill(); }
    }

    // A match's start: held under the card until every picture is in, then `go` once its frames follow each other closely
    // (or after `steadyCap`). A phone that waits for `go` begins its match then; the phone also has its own safety timeout.
    // New senders can wait 25 s. Leave five seconds for transport and a lost reply.
    // Earlier phones still need the old 3.5 s deadline.
    let canWait = false;
    let matchAt = null, shownAt = null, starting = null, statsEvery = 2000, clockOffset = null;
    function cover(waiting) {
      if (!options.manualClock && window.RallycadeLoading && window.RallycadeLoading.wait) {
        window.RallycadeLoading.wait(name, waiting);
      }
    }
    // From the first picture on the frames are timed: the tip on the cover stops changing (receiver.js).
    function still() {
      if (!options.manualClock && window.RallycadeLoading && window.RallycadeLoading.still) window.RallycadeLoading.still(name);
    }
    function stepStart(t, drew) {
      const s = starting;
      if (!s) return;
      const since = t - s.at;
      if (drawn && s.shown === null) { s.shown = since; shownAt = t; playout.forgetLateness(); resetStats(t); still(); }
      const { steady, settled, expired } = tvGame.opening(s, t, drawn, drew, stats.stale);
      if (!s.told && (steady || settled || expired)) {
        s.told = true;
        cover(false);
        send({ t: "go", ms: Math.round(since), why: steady ? "steady" : "cap", shown: s.shown === null ? null : Math.round(s.shown) });
      }
      if (s.told && drawn) starting = null;
    }
    function resetStats(t) { stats.repeats = 0; stats.draws = []; stats.drawMs = []; stats.frames = 0; stats.missing = 0; stats.skipped = 0; stats.since = t; stats.lastDraw = null; }

    // During the disconnect grace period the last match stays on screen,
    // but a returning phone needs a new go for its own clock and frames.
    let rejoining = false;
    function setView(message) {
      const next = ["off", "ready", "match", "result"].includes(message.v) ? message.v : "off";
      const began = next === "match" && (view !== "match" || rejoining);
      rejoining = false;
      if (next !== "match") cover(false);
      else if (began) cover(true);
      if (message.ready) readyWords = message.ready;
      if (message.result) resultWords = message.result;
      if (message.match) { words = core.matchWords(message.match); hudKey = ""; }
      if (began) {
        playout.reset(); if (clockOffset !== null) playout.setOffset(clockOffset);
        drawn = false; lastKey = ""; lastPeople = {}; hudKey = "";
        matchAt = now(); shownAt = null;
        starting = tvGame.starting(matchAt, canWait);
      } else if (next !== "match") { starting = null; shownAt = null; if (next !== "result") lastKey = ""; }
      if (next !== "off") preload();
      view = next;
      applyView();
      // Off, its canvas lets its pixels go (made again at the next draw).
      if (next === "off") freeCanvas();
    }

    // MARK: Loop and stats

    let lastTick = null, lastTickGap = 0, arrivals = [];
    let armedAt = 0;
    function frame() {
      raf = 0;
      if (!running) return;
      const t = now();
      if (view === "match") {
        const drew = drawAt(t, true);
        stepStart(t, drew);
        if (!starting && perf && !options.canvasWidth && perf.frame(t, drew, currentPlan(), canvas.width)) { sizeCanvas(); drawAt(t); }
      }
      playout.settle(playout.target(averageGap()), lastTick === null ? 33 : t - lastTick);
      lastTickGap = lastTick === null ? 0 : t - lastTick;
      lastTick = t;
      maybeReport();
      raf = requestAnimationFrame(frame);
    }
    function start() { if (running) return; running = true; armedAt = now(); lastTick = null; if (!options.manualClock) raf = requestAnimationFrame(frame); }
    function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
    function averageGap() {
      if (arrivals.length < 3) return 33;
      return Math.max(16, Math.min(70, (arrivals[arrivals.length - 1] - arrivals[0]) / (arrivals.length - 1)));
    }
    const most = (list) => (list.length ? Math.max(...list) : 0);
    function maybeReport(force) {
      const t = now();
      if (!force && t - stats.since < statsEvery) return null;
      // Nothing of the match is drawn yet: no report of a picture that is not there.
      if (!force && !drawn) { stats.since = t; return null; }
      const seconds = Math.max(0.001, (t - stats.since) / 1000);
      const message = {
        t: "stats", fps: Math.round(stats.draws.length / seconds * 10) / 10, gap: Math.round(pickleballCore.percentile(stats.draws, 0.9)), frames: stats.frames,
        drawMs: Math.round(pickleballCore.percentile(stats.drawMs, 0.5) * 10) / 10, drawMax: Math.round(most(stats.drawMs) * 10) / 10, queue: stats.queue || 0,
        stale: Math.round(stats.stale || 0), delay: Math.round(playout.delay), late: playout.counts.late, missing: stats.missing, worst: Math.round(most(stats.draws)),
        held: store.mb, skipped: stats.skipped
      };
      // Cricket's warm reports: one in the match's first 8 s while pictures still load, or with one missing, says `warm`, so
      // no phone paces from the decoding. `weak: 1` on a weak dongle.
      const sent = tvGame ? tvGame.report(message, { sinceOn: shownAt !== null ? t - shownAt : null, loading: !store.ready || (store.locker && store.locker.pending) ? 1 : 0, missing: message.missing }, weak, stats.repeats, seconds)
        : Object.assign(message, weak ? { weak: 1 } : {});
      if (view === "match") send(sent);
      resetStats(t);
      if (debug && parts.chip) { parts.chip.hidden = false; parts.chip.textContent = message.fps + " draws a second · each " + message.drawMs + " ms · " + message.stale + " ms behind · " + message.held + " MB held"; }
      return sent;
    }
    function report(where, error) {
      const receiverCore = typeof globalThis !== "undefined" ? globalThis.SlipSparkReceiverCore : null;
      send(Object.assign({ t: "error", where, message: String((error && error.message) || error) }, receiverCore && receiverCore.failureReport ? receiverCore.failureReport(where, error) : {}));
    }

    // MARK: Messages

    // The phone went and the TV says so. Its next word, whatever it is, takes that down: a phone that comes back to a game it
    // had open says no hello.
    let phoneAway = false;
    function handle(message) {
      if (!message || typeof message !== "object") return;
      if (phoneAway) { phoneAway = false; if (parts.chip) parts.chip.hidden = !debug; }
      const frame = take(message);
      if (spec.hear) spec.hear(message, frame, api);
    }
    // What every game's messages do; the frame, if it was one.
    function take(message) {
      switch (message.t) {
        case "hello": {
          if (perf) perf.reset();
          canWait = message.wait === 1;
          debug = message.debug === 1;
          const x = message.x && typeof message.x === "object" ? message.x : {}, nextWeak = x.weak === 0 || x.weak === 1 ? x.weak === 1 : weakDongle;
          statsEvery = Number(message.stats) >= 500 ? Number(message.stats) : 2000;
          // A bench's other plan: what is held was made for the old one.
          if (nextWeak !== weak) { weak = nextWeak; if (!store.empty) letGo(); canvasPx = 0; }
          if (root) { if (weak) root.dataset.weak = "1"; else delete root.dataset.weak; }
          if (parts.chip) parts.chip.hidden = !debug;
          preload();
          const width = plannedCanvasWidth();
          const ready = Object.assign({ t: "ready" }, { [name]: core.VERSION }, { version, canvas: [width, Math.round(width * 9 / 16)], plan: currentMemoryPlan().name, ops: core.LETTERS, go: 1 }, spec.ready);
          if (weak) ready.weak = 1;
          send(ready);
          break;
        }
        case "ping": send({ t: "pong", i: message.i, r: now() }); break;
        case "sync": if (Number.isFinite(Number(message.o))) { clockOffset = Number(message.o); playout.setOffset(clockOffset); } break;
        case "view": setView(message); break;
        case "f": {
          // A frame with no view before it (the message was lost): the match is on.
          if (view !== "match" || rejoining) setView({ v: "match" });
          const decoded = core.decodeFrame(message);
          if (!decoded) return null;
          const local = now();
          const stalled = running && lastTick !== null && pickleballCore.arrivalStalled(local - lastTick, lastTickGap, weak);
          if (playout.add(decoded, local, stalled)) {
            if (running && view === "match" && !options.manualClock) {
              tvGame.recoverLoop(local, lastTick, armedAt, starting, stop, start);
            }
            if (store.locker) store.locker.select(decoded.scene.wear || null);
            stats.frames += 1; stats.skipped += decoded.skipped;
            arrivals.push(local); if (arrivals.length > 20) arrivals.shift();
          }
          return decoded;
        }
        // The match left the phone's screen: its last picture stays until the view says what is next.
        case "end": cover(false); stop(); break;
      }
      return null;
    }

    // The phone left: the last frame stays a while with a chip, then the overlay goes (as the other games').
    function senderLeft(graceMs) {
      rejoining = view === "match";
      starting = null;
      cover(false);
      if (view === "off") return 0;
      if (parts.chip) { parts.chip.hidden = false; parts.chip.textContent = "Reconnecting…"; }
      phoneAway = true;
      return setTimeout(() => { setView({ v: "off" }); if (parts.chip) parts.chip.hidden = true; }, graceMs || 20000);
    }

    window.addEventListener("resize", () => { if (root && view !== "off") { sizeCanvas(); paintStill(); } });

    const api = {
      NAMESPACE: spec.namespace, handle, drawAt, senderLeft, report, playout, preload, setView, selectGame, sizeCanvas, releaseGame, perf,
      get view() { return view; }, get drawn() { return drawn; }, get weak() { return weak; }, get canvas() { return canvas; }, get root() { return root; },
      get canvasPlan() { return currentPlan(); }, get memoryPlan() { return store.plan || currentMemoryPlan(); }, store, send,
      loaded: () => store.ready, get busy() { return !store.ready && !store.empty; }, get failed() { return store.failed; },
      stats: () => maybeReport(true), held: () => ({ files: store.files, mb: store.mb, plan: store.plan ? store.plan.name : null, releases }),
      release() { cover(false); stop(); letGo(); asked = false; }
    };
    return api;
  }

  // The pictures a game is drawn from, every one of them here and decoded before a match shows (`core.files`), four at a time,
  // what is under the cards first. A game's own store (`spec.pictures`) answers the same: load(), letGo(), has(name), pictures
  // (what the core's `paint` draws from), and as they are now `ready` (a match may show), `empty`, generation (a new number
  // whenever a picture came), manifest, plan, files, failed and mb. `host`: {core, options, now, send, report, get(url, kind,
  // tries), plan() (core.memoryPlan for this TV), came(picture)}.
  function everyPicture(host) {
    const { core, options } = host;
    let manifest = options.manifest || null, plan = null;
    // name -> {image, width, height}, decoded and ready to draw.
    const held = new Map();
    // How loading stands: not asked for, on its way, or done; `epoch` a new number each time everything is let go, so a
    // fetch that finishes after that counts for nothing and keeps nothing.
    let loading = null, loadedAt = null, epoch = 0, bytes = 0, failed = 0, generation = 0;
    const mb = () => Math.round((bytes + (locker ? locker.bytes : 0)) / 1e5) / 10;
    function decode(blob, file) {
      if (typeof window.createImageBitmap === "function" && options.bitmaps !== false && !options.localImages) {
        const wanted = plan.resize === 1 && !file.resize ? window.createImageBitmap(blob) : window.createImageBitmap(blob, { resizeWidth: file.width, resizeHeight: file.height, resizeQuality: "high" });
        return wanted.then((image) => ({ image, width: image.width, height: image.height }));
      }
      return new Promise((ok, no) => {
        const image = new Image(), url = options.localImages ? blob : URL.createObjectURL(blob), done = () => { if (!options.localImages) URL.revokeObjectURL(url); };
        image.onload = () => { done(); ok({ image, width: image.naturalWidth, height: image.naturalHeight }); };
        image.onerror = () => { done(); no(new Error("picture " + file.key)); };
        image.src = url;
      });
    }
    function close(picture) { try { if (picture.image.close) picture.image.close(); } catch (error) { /* gone */ } }
    function load() {
      if (loading) return loading;
      const mine = epoch, started = host.now();
      const wait = Promise.resolve(manifest || host.get("manifest.json", "json", 2)).then((json) => {
        if (mine !== epoch) return;
        manifest = json;
        plan = host.plan();
        if (locker) locker.configure(plan);
        const list = core.files(manifest, plan);
        let next = 0, missing = 0;
        const one = () => {
          if (next >= list.length || mine !== epoch) return Promise.resolve();
          const file = list[next];
          next += 1;
          return host.get(file.url, "blob", 2).then((blob) => (mine === epoch ? decode(blob, file) : null)).then((picture) => {
            if (!picture) return;
            if (mine !== epoch) { close(picture); return; }
            held.set(file.key, picture);
            bytes += picture.width * picture.height * 4;
            generation += 1;
            host.came(picture);
          }).catch((error) => { if (mine === epoch) { missing += 1; host.report("picture", error); } }).then(one);
        };
        return Promise.all([one(), one(), one(), one()]).then(() => {
          if (mine !== epoch) return;
          loadedAt = host.now(); failed = missing;
          host.send({ t: "loaded", ms: Math.round(loadedAt - started), files: list.length, missing, mb: mb(), plan: plan.name });
        });
      }).catch((error) => {
        // Not even the list came: tried again the next time a phone says what to show.
        if (mine === epoch) { loading = null; host.report("manifest", error); }
      });
      loading = wait;
      return wait;
    }
    const locker = core.appearance && window.RallycadeTVGame.createLocker({
      fileFor: core.appearance, get: host.get, decode, close,
      came(picture) { generation += 1; if (picture) host.came(picture); },
      failed(error) { host.report("appearance", error); }
    });
    function letGo() {
      epoch += 1;
      if (locker) locker.release();
      held.forEach(close);
      held.clear();
      bytes = 0; loading = null; loadedAt = null; plan = null;
    }
    const picture = (key) => held.get(key) || null;
    return {
      load, letGo, locker, has: (name) => held.has(name),
      pictures: { appearance: locker && locker.appearance, get manifest() { return manifest; }, get set() { return plan ? plan.set : "small"; }, brushes: null, plate: picture, posts: (key) => picture(key + "Posts"), layer: picture, sheet: picture },
      get ready() { return loadedAt !== null; }, get empty() { return !loading && !held.size; }, get generation() { return generation; }, get manifest() { return manifest; }, get plan() { return plan; },
      get files() { return held.size + (locker && locker.picture ? 1 : 0); }, get failed() { return failed; }, get mb() { return mb(); }
    };
  }

  // ?<name>=<recording.json>: a phone's recorded messages ({messages: [{at, m}]}, `at` on the phone's clock in ms; the game's
  // scripts/<name>/oracle.sh wire writes them) played in real time, or with `film` drawn moment by moment by
  // window.__<name>Film(ms) (the TV's clock is the phone's, the delay fixed; scripts/<name>/cast/frames.mjs).
  function playRecording(spec, game, url, options) {
    return fetch(url).then((r) => r.json()).then((recording) => {
      const messages = recording.messages || [], first = messages.length ? messages[0].at : 0;
      let next = 0;
      const feed = (phoneNow) => {
        while (next < messages.length && messages[next].at <= phoneNow) {
          const message = messages[next].m;
          next += 1;
          try { game.handle(message); } catch (error) { console.error(error); }
        }
      };
      if (options.film) {
        window["__" + spec.name + "Film"] = (ms) => {
          const clock = first + ms;
          options.setClock(clock);
          feed(clock);
          game.playout.setOffset(0);
          game.playout.setDelay(options.delay);
          if (game.view === "match") game.drawAt(clock);
          return { view: game.view, drawn: game.drawn, loaded: game.loaded(), failed: game.failed };
        };
        window["__" + spec.name + "FilmReady"] = true;
        return;
      }
      const startedAt = performance.now();
      const tick = () => {
        feed(first + (performance.now() - startedAt));
        game.playout.setOffset(startedAt - first);
        if (next < messages.length) setTimeout(tick, 5); else window["__" + spec.name + "Played"] = true;
      };
      tick();
    });
  }

  // The page's hooks (receiver.js calls `install` once): the module made, the game's choosing followed, a recording played,
  // and on a TV its channel opened. `page`: {query, waitForGame, select(game), current(), graceMs}.
  function install(spec, page) {
    if (!spec.core || !window.RallycadePickleballCore) return null;
    const query = page.query, recording = query.get(spec.name);
    let filmClock = null, say = () => {};
    const game = createGame(spec, {
      send: (message) => say(message), waitForGame: page.waitForGame, now: () => (filmClock !== null ? filmClock : performance.now()), manualClock: query.get("film") === "1",
      canvasWidth: Number(query.get("canvas")) || undefined, weak: query.get("weak") === "1" ? true : query.get("weak") === "0" ? false : undefined,
      ...page.localOptions
    });
    window[spec.global] = game;
    if (recording) {
      playRecording(spec, game, recording, { film: query.get("film") === "1", delay: Number(query.get("delay") || 100), setClock: (ms) => { filmClock = ms; } });
    }
    return {
      game,
      // On a TV: its own channel, beside the other games'.
      cast(context, options, system, acceptsChannel = () => true) {
        let sender = null, gone = 0;
        say = (message) => { if (sender) context.sendCustomMessage(spec.namespace, sender, message); };
        options.customNamespaces[spec.namespace] = system.MessageType.JSON;
        context.addCustomMessageListener(spec.namespace, (event) => {
          if (!acceptsChannel(event)) return;
          sender = event.senderId;
          window.clearTimeout(gone);
          const next = spec.core.gameAfter(page.current(), event.data);
          if (next !== page.current()) page.select(next);
          try { game.handle(event.data); } catch (error) { game.report("handle", error); }
        });
        context.addEventListener(system.EventType.SENDER_DISCONNECTED, (event) => {
          if (event.senderId !== sender) return;
          sender = null;
          gone = game.senderLeft(page.graceMs);
        });
        context.addEventListener(system.EventType.SHUTDOWN, () => game.release());
        window.addEventListener("error", (event) => game.report("script", event.message + " @" + event.lineno));
      }
    };
  }

  // A game's own module: its `spec`, installed by receiver.js.
  window.RallycadeGame = { createGame, playRecording, install, define: (spec) => ({ NAMESPACE: spec.namespace, spec, install: (page) => install(spec, page) }) };
})();
