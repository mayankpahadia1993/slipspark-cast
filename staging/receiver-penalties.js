(function () {
  "use strict";

  // Penalty Shootout on the TV (testers only; docs/design/NEW_GAMES.md "The TV"): the match drawn from the phone's drawing
  // operations (receiver-penalties-core.js, the twin of iOS PenaltyPainter), the score, the line and the pause in HTML over
  // the canvas, a card while the player chooses and sets up, and the result. Its own channel: cricket's stadium and
  // pickleball's court are untouched, and nothing of the shootout's is built, fetched or decoded until a phone starts or
  // asks for it.
  //
  // Phone -> TV: hello {v, ops, debug?, x?}, ping {i}, sync {o}, view {v: off|ready|match|result, ready?, match?, result?},
  // f {n, s, c, o, h?}, end.
  // TV -> phone: ready {penalties, version, canvas, plan, ops, go, weak?}, pong {i, r}, loaded {ms, files, missing, mb}, go
  // {ms, why, shown}, stats {fps, gap, frames, drawMs, drawMax, queue, stale, delay, late, missing, worst, held, skipped},
  // error {where, message}.
  //
  // One opaque canvas draws everything (the plate too), about nine drawImages a frame. The pictures (CastReceiver/penalties/,
  // small/ for a Chromecast dongle) are few and small enough that every one of them is decoded once, before the match shows,
  // and kept until the player leaves the game: none is decoded during a kick. The hello's `x` (benches): `weak` 1/0.
  const NAMESPACE = "urn:x-cast:com.slipspark.penalties";
  const VERSION_AT = "?v=";

  // The app's own look (iOS PenaltyScoreCard, PenaltyLineCard, StadiumStyle), laid out on a 1280 x 720 stage and scaled to
  // the TV. No blur, and nothing that moves on its own (a Chromecast pays for it every frame).
  const CSS = `
.penalties { --cream: #fcf5de; --ink: 18, 43, 38; --gold: #ffc252; --green: #1f8a5c; position: fixed; inset: 0; z-index: 15; overflow: hidden; background: #000; color: var(--cream);
  font-family: Nunito, "Varela Round", "Google Sans", system-ui, sans-serif; }
.pn-stage { position: absolute; left: 50%; top: 50%; width: min(100vw, 177.7778vh); height: min(56.25vw, 100vh); transform: translate(-50%, -50%); overflow: hidden; background: rgb(8, 15, 26); }
.pn-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.pn-over { position: absolute; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; pointer-events: none; }
.pn-score { position: absolute; left: 40px; top: 32px; border-radius: 26px; overflow: hidden; background: var(--cream); color: rgb(var(--ink)); box-shadow: 0 5px 14px rgba(0,0,0,.28); }
.pn-rows { padding: 12px 23px 10px; display: flex; flex-direction: column; gap: 13px; }
.pn-row { display: flex; align-items: center; gap: 14px; }
.pn-turn { flex: none; width: 13px; height: 13px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px rgba(var(--ink), .15); }
.pn-row.on .pn-turn { background: var(--gold); box-shadow: inset 0 0 0 1.5px rgba(var(--ink), .35); }
.pn-who { min-width: 118px; display: flex; flex-direction: column; gap: 6px; }
.pn-name { font-size: 18px; line-height: 1; font-weight: 900; letter-spacing: 2.2px; color: rgba(var(--ink), .72); white-space: nowrap; }
.pn-goals { min-width: 44px; text-align: right; font-size: 38px; line-height: 1; font-weight: 900; font-variant-numeric: tabular-nums; }
.pn-dots { display: flex; gap: 8px; height: 15px; }
.pn-dots i { position: relative; width: 15px; height: 15px; border-radius: 50%; box-shadow: inset 0 0 0 2.4px rgba(var(--ink), .35); }
.pn-dots i.yes { background: var(--green); box-shadow: none; }
.pn-dots i.no { box-shadow: inset 0 0 0 2.4px rgba(var(--ink), .9); }
.pn-dots i.no::after { content: ""; position: absolute; left: 3px; right: 3px; top: 6.3px; height: 2.4px; background: rgba(var(--ink), .9); transform: rotate(-45deg); }
.pn-foot { padding: 8px 23px; background: rgba(var(--ink), .08); font-size: 16px; line-height: 1.1; font-weight: 900; letter-spacing: 2.2px; white-space: nowrap; }
.pn-foot span { color: rgba(var(--ink), .6); margin-right: 10px; }
.pn-line { position: absolute; right: 40px; bottom: 32px; max-width: 560px; display: flex; align-items: stretch; gap: 14px; padding: 13px 22px 13px 17px; border-radius: 26px; color: var(--cream);
  background: rgba(var(--ink), .92); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.12); font-size: 27px; line-height: 1.2; font-weight: 900; }
.pn-line i { flex: none; width: 5px; border-radius: 3px; background: currentColor; }
.pn-line[data-tone="1"] { color: var(--gold); font-size: 40px; }
.pn-line[data-tone="-1"] { color: #ff8c80; font-size: 40px; }
.pn-paused { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(8, 15, 26, .45); }
.pn-paused strong { max-width: 860px; padding: 30px 64px; border-radius: 44px; background: rgba(var(--ink), .94); box-shadow: inset 0 0 0 2px rgba(252,245,222,.16); text-align: center; font-size: 74px; line-height: 1.12; font-weight: 900; }
.pn-cover { position: absolute; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; display: flex; align-items: center; justify-content: center; background: radial-gradient(ellipse at 50% 42%, rgba(var(--ink), .66), rgba(8, 15, 26, .9)); }
.pn-card { max-width: 960px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 18px; }
.pn-card .brand-mark { font-size: 26px; }
.pn-eyebrow { color: var(--gold); font-size: 18px; line-height: 1.2; font-weight: 900; letter-spacing: 3.4px; text-transform: uppercase; }
.pn-card h1 { margin: 0; font: 900 70px/1 Nunito, "Varela Round", sans-serif; letter-spacing: -.02em; color: var(--cream); }
.pn-card p { margin: 0; max-width: 780px; color: rgba(252,245,222,.84); font-size: 25px; line-height: 1.3; font-weight: 650; }
.pn-result h1.won { color: var(--gold); }
.pn-final { display: flex; align-items: center; gap: 34px; margin: 6px 0; }
.pn-side { min-width: 230px; display: flex; flex-direction: column; align-items: center; gap: 12px; }
.pn-side strong { font-size: 124px; line-height: .9; font-weight: 900; font-variant-numeric: tabular-nums; color: rgba(252,245,222,.78); }
.pn-side.won strong { color: var(--gold); }
.pn-side.one strong { line-height: 1.2; }
.pn-side span { font-size: 18px; line-height: 1; font-weight: 900; letter-spacing: 3px; color: rgba(252,245,222,.74); }
.pn-dash { font-style: normal; font-size: 64px; font-weight: 900; color: rgba(252,245,222,.42); }
.pn-side .pn-dots i { box-shadow: inset 0 0 0 2.4px rgba(252,245,222,.35); }
.pn-side .pn-dots i.yes { background: var(--gold); box-shadow: none; }
.pn-side .pn-dots i.no { box-shadow: inset 0 0 0 2.4px rgba(252,245,222,.9); }
.pn-side .pn-dots i.no::after { background: rgba(252,245,222,.9); }
.pn-chip { z-index: 5; }
.penalties [hidden] { display: none !important; }
.penalties[data-weak="1"] .pn-over *, .penalties[data-weak="1"] .pn-over { box-shadow: none; }
.penalties[data-weak="1"] .pn-dots i:not(.yes) { border: 2px solid rgba(var(--ink), .5); box-sizing: border-box; }
`;

  const SIDE = '<div class="pn-side"><strong>0</strong><span></span><div class="pn-dots"></div></div>';
  const ROW = '<div class="pn-row"><i class="pn-turn"></i><div class="pn-who"><span class="pn-name"></span><div class="pn-dots"></div></div><b class="pn-goals">0</b></div>';
  const HTML = `
<div class="pn-stage" data-pn="stage">
  <canvas class="pn-canvas" data-pn="canvas" width="1280" height="720"></canvas>
  <div class="pn-over" data-pn="hud" hidden>
    <div class="pn-score" data-pn="score"><div class="pn-rows" data-pn="rows">${ROW}${ROW}</div><div class="pn-foot"><span data-pn="foot-name"></span><b data-pn="foot"></b></div></div>
    <div class="pn-line" data-pn="line" hidden><i></i><span data-pn="line-text"></span></div>
    <div class="pn-paused" data-pn="paused" hidden><strong data-pn="paused-text"></strong></div>
  </div>
  <div class="pn-cover" data-pn="ready" hidden><div class="pn-card">
    <div class="brand-mark" aria-label="RallyCade"><img class="brand-icon" src="rallycade-icon.png" alt=""><span>RALLYCADE</span></div>
    <span class="pn-eyebrow" data-pn="ready-eyebrow"></span><h1 data-pn="ready-title"></h1><p data-pn="ready-detail"></p>
  </div></div>
  <div class="pn-cover pn-result" data-pn="result" hidden><div class="pn-card">
    <span class="pn-eyebrow" data-pn="result-eyebrow"></span><h1 data-pn="result-title"></h1>
    <div class="pn-final" data-pn="result-sides">${SIDE}<i class="pn-dash">–</i>${SIDE}</div>
    <span class="pn-eyebrow" data-pn="result-level"></span><p data-pn="result-facts"></p>
  </div></div>
  <div class="scene-chip pn-chip" data-pn="chip" hidden></div>
</div>`;

  function createPenalties(options) {
    const core = window.RallycadePenaltiesCore;
    const sceneCore = window.RallycadeSceneCore;
    // Cricket's canvas plan, rate watch and warm reports, through the layer every game uses (receiver-tv-game.js).
    const tvGame = window.RallycadeTVGame;
    const pickleballCore = window.RallycadePickleballCore;
    const version = (window.RallycadePickleball && window.RallycadePickleball.RECEIVER_VERSION) || 0;
    const send = options.send || (() => {});
    const now = options.now || (() => performance.now());
    const base = options.base || "penalties/";
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const weakDongle = options.weak !== undefined ? !!options.weak : !!(sceneCore && sceneCore.isWeakDongle && sceneCore.isWeakDongle(ua));
    let weak = weakDongle;
    const playout = core.createPlayout();

    // MARK: The page's own pieces, built when the shootout is first shown

    let root = null, stage = null, canvas = null, ctx = null;
    const parts = {};
    function build() {
      if (root) return;
      const style = document.createElement("style");
      style.id = "penalties-style";
      style.textContent = CSS;
      document.head.appendChild(style);
      root = document.createElement("section");
      root.id = "penalties";
      root.className = "penalties";
      root.hidden = true;
      root.setAttribute("aria-label", "RallyCade Penalty Shootout");
      root.innerHTML = HTML;
      const after = document.getElementById("pickleball");
      if (after && after.parentNode) after.parentNode.insertBefore(root, after.nextSibling); else document.body.appendChild(root);
      root.querySelectorAll("[data-pn]").forEach((node) => { parts[node.dataset.pn] = node; });
      stage = parts.stage; canvas = parts.canvas;
      ctx = canvas.getContext("2d", { alpha: false });
      if (weak) root.dataset.weak = "1";
    }
    function setText(node, value) { const text = value == null ? "" : String(value); if (node && node.textContent !== text) node.textContent = text; }
    function show(node, on) { if (node && node.hidden === !!on) node.hidden = !on; }

    // MARK: Pictures

    let manifest = options.manifest || null, plan = null, brushes = null;
    // name -> {image, width, height}, decoded and ready to draw.
    const held = new Map();
    // How loading stands: not asked for, on its way, or done; `epoch` a new number each time everything is let go, so a
    // fetch that finishes after that counts for nothing and keeps nothing.
    let loading = null, loadedAt = null, epoch = 0, heldBytes = 0, failed = 0;

    function currentMemoryPlan() { return core.memoryPlan({ weak, canvas: plannedCanvasWidth() }); }
    const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
    // Fetched, and asked for twice more if it did not come (a Chromecast just after a deploy).
    function get(url, kind, tries) {
      if (options.localImages && kind === "blob") return Promise.resolve(base + url);
      return fetch(base + url + VERSION_AT + version).then((response) => { if (!response.ok) throw new Error("fetch " + url + " " + response.status); return response[kind](); })
        .catch((error) => { if (tries <= 0) throw error; return later(600).then(() => get(url, kind, tries - 1)); });
    }
    function decode(blob, file) {
      if (typeof window.createImageBitmap === "function" && options.bitmaps !== false) {
        const wanted = file.native || (plan.resize === 1 && !file.fit) ? window.createImageBitmap(blob) : window.createImageBitmap(blob, { resizeWidth: file.width, resizeHeight: file.height, resizeQuality: "high" });
        return wanted.then((image) => ({ image, width: image.width, height: image.height }));
      }
      return new Promise((ok, no) => {
        const image = new Image(), url = options.localImages ? blob : URL.createObjectURL(blob);
        image.onload = () => { if (!options.localImages) URL.revokeObjectURL(url); ok({ image, width: image.naturalWidth, height: image.naturalHeight }); };
        image.onerror = () => { if (!options.localImages) URL.revokeObjectURL(url); no(new Error("picture " + file.key)); };
        image.src = url;
      });
    }
    // Drawn once as soon as it is decoded, under whatever card is up: its pixels are where the canvas draws from before the
    // match needs them, not on the frame that first does.
    function warm(picture) {
      if (!ctx || !canvas.width || (view === "match" && drawn)) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(picture.image, 0, 0, picture.width, picture.height, 0, 0, 8, 8);
      stillKey = "";
      paintStill();
    }
    // Everything the shootout is drawn from, four files at a time, the empty goal first.
    function load() {
      if (loading) return loading;
      const mine = epoch, started = now();
      const wait = Promise.resolve(manifest || get("manifest.json", "json", 2)).then((json) => {
        if (mine !== epoch) return;
        manifest = json;
        plan = currentMemoryPlan();
        locker.configure(plan);
        // The wide photos replace the regular pair in the decode budget, even on the smallest Cast.
        const home = core.stadiumFiles(manifest, plan, 0);
        const list = core.files(manifest, plan).map(file => {
          const wide = home.find(photo => photo.name === file.key);
          return wide ? Object.assign({}, wide, { key:file.key }) : file;
        });
        let next = 0, missing = 0;
        const one = () => {
          if (next >= list.length || mine !== epoch) return Promise.resolve();
          const file = list[next];
          next += 1;
          return get(file.url, "blob", 2).then((blob) => (mine === epoch ? decode(blob, file) : null)).then((picture) => {
            if (!picture) return;
            if (mine !== epoch) { close(picture); return; }
            held.set(file.key, picture);
            heldBytes += picture.width * picture.height * 4;
            generation += 1;
            warm(picture);
          }).catch((error) => { if (mine === epoch) { missing += 1; report("picture", error); } }).then(one);
        };
        return Promise.all([one(), one(), one(), one()]).then(() => {
          if (mine !== epoch) return;
          loadedAt = now(); failed = missing;
          loadStadium(latestSky);
          send({ t: "loaded", ms: Math.round(loadedAt - started), files: list.length, missing, mb: heldMB(), plan: plan.name });
        });
      }).catch((error) => {
        // Not even the list came: tried again the next time a phone says what to show.
        if (mine === epoch) { loading = null; report("manifest", error); }
      });
      loading = wait;
      return wait;
    }
    function close(picture) { try { if (picture.image.close) picture.image.close(); } catch (error) { /* gone */ } }
    const heldMB = () => Math.round((heldBytes + locker.bytes) / 1e5) / 10;
    const pictures = {
      get manifest() { return manifest; }, get set() { return plan ? plan.set : "small"; }, get brushes() { return brushes; },
      get layers() { return plan && compact(plan) ? layers : null; },
      plate: (name) => held.get(name) || null, posts: (name) => held.get(name + "Posts") || null, layer: (name) => held.get(name) || null, sheet: (name) => name === "PenaltyPeople" ? locker.picture("people") : held.get(name) || null,
      // A weak dongle keeps the aurora's sky still, as pickleball's does.
      stadium: (_, name) => held.get(name) || null,
      get seconds() { return weak || activeGround !== 1 ? null : now() / 1000; }
    };

    // Receiver 83's rule: a TV that waits for a game (`waitForGame`) fetches only the one the player is in.
    let wanted = !options.waitForGame, asked = false, releases = 0;
    function preload() { asked = true; if (wanted) load(); }
    function selectGame(game) {
      const was = wanted;
      wanted = game === "penalties" || !options.waitForGame;
      if (wanted) { if (asked) load(); } else if (was) releaseGame();
    }
    // The player left the shootout: everything it holds goes, as the other games' does (receiver 117), and loads again the
    // next time it is chosen.
    function releaseGame() {
      if (!loading && !held.size) return;
      releases += 1;
      stop();
      letGo();
    }
    // Compact Cast clients load ready-made patches. Packaged offline TVs
    // and full-size screens keep using their local high-resolution recipe.
    const compact = p => p.set === "small" && !options.localImages;
    const patch = (name, id) => id ? {url: "locker/" + name + "-" + id + ".webp", native: true} : null;
    const locker = tvGame.createLockerLayers({
      people: p => core.peopleFile(manifest, p),
      layout: (p,w) => compact(p) && (w[0] || w[1] || w[2] || w[6] >= 0) && {info: "locker/poses.json"},
      kit: (p,w) => compact(p) && patch("kit", w[0]),
      boots: (p,w) => compact(p) && patch("boots", w[1]),
      gloves: (p,w) => compact(p) && patch("gloves", w[2]),
      light: (p,w) => compact(p) && w[6] >= 0 && patch("skin", 2),
      dark: (p,w) => compact(p) && w[6] >= 0 && patch("skin", 1)
    }, {
      get, decode, close,
      came(picture) { generation += 1; if (picture) warm(picture); },
      failed(error) { report("people", error); }
    });
    let selected = null;
    const layers = {
      get revision() { return generation; },
      get layout() { const result = locker.appearance("layout", selected); return result && result.art; },
      picture: locker.picture
    };
    // Load only the current stadium and publish both views together. A late response from the
    // previous match must never replace the new ground or keep an extra set of bitmaps alive.
    let currentGround = 0, activeGround = 0, incoming = null, latestSky = null;
    function loadStadium(stadium) {
      latestSky = stadium;
      const index = core.ground(stadium);
      if (currentGround === index || loadedAt === null || !manifest || !plan || !wanted) return;
      currentGround = index;
      if (index === activeGround) { incoming = null; return; }
      const request = incoming = {};
      let failure = null;
      Promise.all(core.stadiumFiles(manifest, plan, index).map((file) => get(file.url, "blob", 1)
        .then((blob) => incoming === request ? decode(blob, file) : null)
        .then((picture) => ({ key: file.name, picture }))
        .catch((error) => { failure = failure || error; return { picture: null }; }))).then((list) => {
        const came = list.filter((one) => one.picture);
        if (request !== incoming || came.length < list.length) came.forEach((one) => close(one.picture));
        if (request !== incoming) return;
        incoming = null;
        generation += 1;
        if (came.length < list.length) {
          report("stadium", failure);
          if (activeGround !== 0 && index !== 0) loadStadium(null);
          return;
        }
        activeGround = index;
        for (const one of came) {
          const old = held.get(one.key);
          if (old) { heldBytes -= old.width * old.height * 4; close(old); }
          held.set(one.key, one.picture);
          heldBytes += one.picture.width * one.picture.height * 4;
        }
        came.forEach((one) => warm(one.picture));
      });
    }
    function letGo() {
      locker.release(); selected = null; currentGround = 0; activeGround = 0; incoming = null; latestSky = null;
      brushes = null;
      epoch += 1;
      held.forEach(close);
      held.clear();
      heldBytes = 0; loading = null; loadedAt = null; plan = null; lastPeople = {}; lastKey = ""; stillKey = "";
      freeCanvas();
    }
    function freeCanvas() { if (canvas && canvas.width) { canvas.width = 0; canvas.height = 0; canvasPx = 0; lastKey = ""; stillKey = ""; } }

    // MARK: Canvas

    const storage = (() => { try { return window.localStorage; } catch (error) { return null; } })();
    const perf = tvGame ? tvGame.createPerf({ game: "penalties", ua, storage, pathname: location.pathname }) : null;
    let planned = null, plannedWeak = null, canvasPx = 0, scale = 0;
    function currentPlan() {
      if (perf && perf.narrowed()) return perf.narrowed();
      if (!planned || plannedWeak !== weak) {
        plannedWeak = weak;
        planned = tvGame ? tvGame.plan({ game: "penalties", ua, weak, storage, pathname: location.pathname }) : { width: weak ? 854 : 1280, adaptive: false, why: "fallback" };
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
      if (!brushes) brushes = core.brushes((w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; });
      const next = stageWidth() / core.STAGE.width;
      if (scale !== next) { scale = next; for (const name of ["hud", "ready", "result"]) parts[name].style.transform = "scale(" + scale + ")"; }
    }

    // MARK: Drawing

    let view = "off", readyWords = null, resultWords = null, words = core.matchWords(null);
    let drawn = false, raf = 0, running = false, debug = false, lastKey = "", stillKey = "", lastPeople = {}, generation = 0;
    const stats = { repeats: 0, draws: [], drawMs: [], frames: 0, missing: 0, skipped: 0, since: now(), lastDraw: null, stale: 0, queue: 0 };

    // A person whose picture did not come keeps the last picture drawn of them, where they were: never nobody in goal.
    function withPeople(scene) {
      let short = false;
      const lacks = {};
      for (const op of scene.ops) if (op.k === "f" && op.alpha > 0.5 && !held.has(op.sheet)) { lacks[op.who] = true; short = true; }
      for (const name of ["keeper", "kicker"]) {
        const figures = scene.ops.filter((op) => op.k === "f" && op.who === name);
        if (figures.length && !lacks[name]) lastPeople[name] = figures;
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
      const shown = core.sceneAt(playout, local, manifest);
      if (!shown || !ctx || !canvas.width) return false;
      if (!drawn && locker.waiting(matchAt, local)) return false;
      renderHUD(shown.hud);
      // Paused in the dark between two kicks, the stadium shows behind the words: a TV that waits is never black.
      const waits = !!shown.hud && (shown.hud.p === 1 || shown.hud.p === 2);
      const key = shown.key + ":" + generation + ":" + canvas.width + (waits ? ":p" : "");
      if (key === lastKey) { if (tick) stats.repeats++; return false; }
      const scene = waits ? Object.assign({}, shown.scene, { ops: shown.scene.ops.filter((op) => op.k !== "d") }) : shown.scene;
      const started = now(), missing = core.paint(ctx, withPeople(scene), canvas.width, canvas.height, pictures);
      lastKey = key; stillKey = "";
      stats.missing += missing.length;
      stats.drawMs.push(now() - started);
      if (stats.lastDraw !== null) stats.draws.push(local - stats.lastDraw);
      stats.lastDraw = local; stats.stale = shown.stale; stats.queue = shown.ahead;
      // The match shows once every picture is in (or will not come), its own stadium's too while the phone still waits.
      const comes = incoming && matchAt !== null && now() - matchAt < START.cap;
      if (!drawn && loadedAt !== null && !comes) { drawn = true; applyView(); }
      return true;
    }

    // The empty goal under a card, when no match is on the canvas.
    function paintStill() {
      if (!ctx || view === "off" || (view === "match" && drawn) || (view === "result" && lastKey)) return;
      sizeCanvas();
      const key = currentGround + ":" + generation + ":" + held.has("PenaltyGoal") + ":" + canvas.width;
      if (key === stillKey) return;
      stillKey = key;
      if (manifest && held.has("PenaltyGoal")) core.paint(ctx, Object.assign(core.emptyScene(manifest), latestSky ? { stadium: latestSky } : {}), canvas.width, canvas.height, pictures);
      else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = "rgb(" + core.DARK.join(",") + ")"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    }

    // MARK: Words over the picture

    function dots(node, list) {
      const key = list.map((k) => (k === null ? "-" : k ? "1" : "0")).join("");
      if (node.dataset.dots === key) return;
      node.dataset.dots = key;
      node.textContent = "";
      for (const one of list) { const dot = document.createElement("i"); if (one !== null) dot.className = one ? "yes" : "no"; node.appendChild(dot); }
    }
    let hudKey = "";
    function renderHUD(h) {
      const key = JSON.stringify(h || {});
      if (key === hudKey) return;
      hudKey = key;
      const v = core.hudView(h, words);
      show(parts.rows.children[1], v.rows.length > 1);
      v.rows.forEach((row, i) => {
        const node = parts.rows.children[i];
        node.classList.toggle("on", row.kicking);
        setText(node.querySelector(".pn-name"), row.name); setText(node.querySelector(".pn-goals"), row.goals); dots(node.querySelector(".pn-dots"), row.dots);
      });
      setText(parts["foot-name"], v.foot[0]); show(parts["foot-name"], !!v.foot[0]); setText(parts.foot, v.foot[1]);
      setText(parts["line-text"], v.line); parts.line.dataset.tone = String(v.tone); show(parts.line, !!v.line);
      setText(parts["paused-text"], v.pause); show(parts.paused, v.pause !== null);
    }
    function renderReady() {
      const r = core.readyView(readyWords, words, view === "match");
      setText(parts["ready-eyebrow"], r.eyebrow); setText(parts["ready-title"], r.title); setText(parts["ready-detail"], r.detail); show(parts["ready-detail"], !!r.detail);
    }
    function renderResult() {
      const r = core.resultView(resultWords), sides = parts["result-sides"].querySelectorAll(".pn-side");
      setText(parts["result-eyebrow"], r.eyebrow); setText(parts["result-title"], r.title); parts["result-title"].classList.toggle("won", r.won);
      show(sides[1], r.sides.length > 1); show(parts["result-sides"].querySelector(".pn-dash"), r.sides.length > 1);
      sides[0].classList.toggle("one", r.sides.length === 1);
      r.sides.forEach((side, i) => {
        sides[i].classList.toggle("won", i === 0 ? r.won : !r.won);
        setText(sides[i].querySelector("strong"), side.goals); setText(sides[i].querySelector("span"), side.name); show(sides[i].querySelector("span"), !!side.name); dots(sides[i].querySelector(".pn-dots"), side.dots);
      });
      setText(parts["result-level"], r.level ? "Level " + r.level : ""); setText(parts["result-facts"], r.facts); show(parts["result-facts"], !!r.facts);
    }
    function applyView() {
      if (view !== "off") build();
      if (!root) return;
      root.hidden = view === "off";
      document.body.dataset.penalties = view;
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
    // (or after `steadyCap`). A phone that waits for `go` begins its match then; none waits more than 4 s.
    const START = { cap: 3500, steadyFrames: 8, steadyGap: 45, steadyCap: 1200 };
    let matchAt = null, shownAt = null, starting = null, statsEvery = 2000, clockOffset = null;
    // From the first picture on the frames are timed: the tip on the cover stops changing (receiver.js).
    function still() {
      if (window.RallycadeLoading && window.RallycadeLoading.still) window.RallycadeLoading.still("penalties");
    }
    function stepStart(t, drew) {
      const s = starting;
      if (!s) return;
      const since = t - s.at;
      if (drawn) {
        if (s.shown === null) { s.shown = since; shownAt = t; playout.forgetLateness(); resetStats(t); still(); }
        if (drew) { if (s.last !== null) s.steady = t - s.last <= START.steadyGap ? s.steady + 1 : 0; s.last = t; }
      }
      const steady = s.steady >= START.steadyFrames;
      if (!s.told && (steady || since >= START.cap || (s.shown !== null && since - s.shown >= START.steadyCap))) {
        s.told = true;
        cover(false);
        send({ t: "go", ms: Math.round(since), why: steady ? "steady" : "cap", shown: s.shown === null ? null : Math.round(s.shown) });
      }
      if (s.told && drawn) starting = null;
    }
    function resetStats(t) { stats.repeats = 0; stats.draws = []; stats.drawMs = []; stats.frames = 0; stats.missing = 0; stats.skipped = 0; stats.since = t; stats.lastDraw = null; }

    function cover(waiting) {
      if (window.RallycadeLoading && window.RallycadeLoading.wait) window.RallycadeLoading.wait("penalties", waiting);
    }
    function setView(message) {
      const next = ["off", "ready", "match", "result"].includes(message.v) ? message.v : "off";
      if (next !== "match") cover(false);
      else if (view !== "match" && !options.manualClock && message.wait !== 0) cover(true);
      if (message.ready) readyWords = message.ready;
      if (message.result) resultWords = message.result;
      if (message.match) { words = core.matchWords(message.match); hudKey = ""; }
      if (next === "match" && view !== "match") {
        playout.reset(); if (clockOffset !== null) playout.setOffset(clockOffset);
        drawn = false; lastKey = ""; lastPeople = {}; hudKey = "";
        matchAt = now(); shownAt = null;
        starting = { at: matchAt, shown: null, steady: 0, last: null, told: false };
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
        held: heldMB(), skipped: stats.skipped
      };
      // Cricket's warm reports: one in the match's first 8 s while pictures still load, or with one missing, says `warm`, so
      // no phone paces from the decoding. `weak: 1` on a weak dongle.
      const sent = tvGame ? tvGame.report(message, { sinceOn: shownAt !== null ? t - shownAt : null, loading: loadedAt === null || locker.pending ? 1 : 0, missing: message.missing }, weak, stats.repeats, seconds)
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
      switch (message.t) {
        case "hello": {
          if (perf) perf.reset();
          debug = message.debug === 1;
          const x = message.x && typeof message.x === "object" ? message.x : {}, nextWeak = x.weak === 0 || x.weak === 1 ? x.weak === 1 : weakDongle;
          statsEvery = Number(message.stats) >= 500 ? Number(message.stats) : 2000;
          // A bench's other plan: what is held was made for the old one.
          if (nextWeak !== weak) { weak = nextWeak; if (loading) letGo(); canvasPx = 0; }
          if (root) { if (weak) root.dataset.weak = "1"; else delete root.dataset.weak; }
          if (parts.chip) parts.chip.hidden = !debug;
          preload();
          const width = plannedCanvasWidth();
          const ready = { t: "ready", penalties: core.VERSION, version, canvas: [width, Math.round(width * 9 / 16)], plan: currentMemoryPlan().name, ops: core.LETTERS, go: 1 };
          if (weak) ready.weak = 1;
          send(ready);
          break;
        }
        case "ping": send({ t: "pong", i: message.i, r: now() }); break;
        case "sync": if (Number.isFinite(Number(message.o))) { clockOffset = Number(message.o); playout.setOffset(clockOffset); } break;
        case "view": setView(message); break;
        case "f": {
          // A frame with no view before it (the message was lost): the match is on.
          if (view !== "match") setView({ v: "match" });
          const decoded = core.decodeFrame(message);
          if (!decoded) return;
          loadStadium(decoded.scene.stadium);
          const local = now();
          const stalled = running && lastTick !== null && pickleballCore.arrivalStalled(local - lastTick, lastTickGap, weak);
          if (playout.add(decoded, local, stalled)) {
            if (running && view === "match" && !options.manualClock) {
              tvGame.recoverLoop(local, lastTick, armedAt, starting, stop, start);
            }
            selected = core.wear(message);
            locker.select(selected);
            stats.frames += 1; stats.skipped += decoded.skipped;
            arrivals.push(local); if (arrivals.length > 20) arrivals.shift();
          }
          break;
        }
        // The shootout left the phone's screen: its last picture stays until the view says what is next.
        case "end": stop(); break;
      }
    }

    // The phone left: the last frame stays a while with a chip, then the overlay goes (as the other games').
    function senderLeft(graceMs) {
      cover(false);
      if (view === "off") return 0;
      if (parts.chip) { parts.chip.hidden = false; parts.chip.textContent = "Reconnecting…"; }
      phoneAway = true;
      return setTimeout(() => { setView({ v: "off" }); if (parts.chip) parts.chip.hidden = true; }, graceMs || 20000);
    }

    window.addEventListener("resize", () => { if (root && view !== "off") { sizeCanvas(); paintStill(); } });

    return {
      NAMESPACE, handle, drawAt, senderLeft, report, playout, preload, setView, selectGame, sizeCanvas, releaseGame, perf,
      get view() { return view; }, get drawn() { return drawn; }, get weak() { return weak; }, get canvas() { return canvas; }, get root() { return root; },
      get canvasPlan() { return currentPlan(); }, get memoryPlan() { return plan || currentMemoryPlan(); },
      loaded: () => loadedAt !== null, get busy() { return !!loading && loadedAt === null; }, get failed() { return failed; },
      stats: () => maybeReport(true), held: () => ({ files: held.size + locker.files, mb: heldMB(), plan: plan ? plan.name : null, releases }),
      release() { cover(false); stop(); letGo(); asked = false; }
    };
  }

  // ?penalties=<recording.json>: a phone's recorded messages ({messages: [{at, m}]}, `at` on the phone's clock in ms;
  // scripts/penalties/oracle.sh wire writes them) played in real time, or with `film` drawn moment by moment by
  // window.__penaltiesFilm(ms) (the TV's clock is the phone's, the delay fixed; scripts/penalties/cast/film.mjs).
  function playRecording(penalties, url, options) {
    return fetch(url).then((r) => r.json()).then((recording) => {
      const messages = recording.messages || [], first = messages.length ? messages[0].at : 0;
      let next = 0;
      const feed = (phoneNow) => {
        while (next < messages.length && messages[next].at <= phoneNow) {
          const message = messages[next].m;
          next += 1;
          try { penalties.handle(message); } catch (error) { console.error(error); }
        }
      };
      if (options.film) {
        window.__penaltiesFilm = (ms) => {
          const clock = first + ms;
          options.setClock(clock);
          feed(clock);
          penalties.playout.setOffset(0);
          penalties.playout.setDelay(options.delay);
          if (penalties.view === "match") penalties.drawAt(clock);
          return { view: penalties.view, drawn: penalties.drawn, loaded: penalties.loaded(), failed: penalties.failed };
        };
        window.__penaltiesFilmReady = true;
        return;
      }
      const startedAt = performance.now();
      const tick = () => {
        feed(first + (performance.now() - startedAt));
        penalties.playout.setOffset(startedAt - first);
        if (next < messages.length) setTimeout(tick, 5); else window.__penaltiesPlayed = true;
      };
      tick();
    });
  }

  // The page's hooks (receiver.js calls `install` once): the module made, the game's choosing followed, a recording played,
  // and on a TV its channel opened. `page`: {query, waitForGame, select(game), current(), graceMs}.
  function install(page) {
    if (!window.RallycadePenaltiesCore || !window.RallycadePickleballCore) return null;
    const query = page.query;
    let filmClock = null, say = () => {};
    const penalties = createPenalties({
      ...page.localOptions,
      send: (message) => say(message), waitForGame: page.waitForGame, now: () => (filmClock !== null ? filmClock : performance.now()), manualClock: query.get("film") === "1",
      canvasWidth: Number(query.get("canvas")) || undefined, weak: query.get("weak") === "1" ? true : query.get("weak") === "0" ? false : undefined
    });
    window.__rallycadePenalties = penalties;
    if (query.get("penalties")) {
      playRecording(penalties, query.get("penalties"), { film: query.get("film") === "1", delay: Number(query.get("delay") || 100), setClock: (ms) => { filmClock = ms; } });
    }
    return {
      penalties,
      // On a TV: its own channel, beside the other games'.
      cast(context, options, system, acceptsChannel = () => true) {
        let sender = null, gone = 0;
        say = (message) => { if (sender) context.sendCustomMessage(NAMESPACE, sender, message); };
        options.customNamespaces[NAMESPACE] = system.MessageType.JSON;
        context.addCustomMessageListener(NAMESPACE, (event) => {
          if (!acceptsChannel(event)) return;
          sender = event.senderId;
          window.clearTimeout(gone);
          const next = window.RallycadePenaltiesCore.gameAfter(page.current(), event.data);
          if (next !== page.current()) page.select(next);
          try { penalties.handle(event.data); } catch (error) { penalties.report("handle", error); }
        });
        context.addEventListener(system.EventType.SENDER_DISCONNECTED, (event) => {
          if (event.senderId !== sender) return;
          sender = null;
          gone = penalties.senderLeft(page.graceMs);
        });
        context.addEventListener(system.EventType.SHUTDOWN, () => penalties.release());
        window.addEventListener("error", (event) => penalties.report("script", event.message + " @" + event.lineno));
      }
    };
  }

  window.RallycadePenalties = { NAMESPACE, createPenalties, playRecording, install };
})();
