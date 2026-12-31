(function () {
  "use strict";

  // Boxing on the TV (receiver 146, Dec 19 2026; docs/design/BOXING.md "The TV"): Shadow Boxing and 1v1 drawn from the
  // phone's drawing operations (receiver-boxing-core.js, the twin of iOS BoxingPainter), the HUD in HTML over the
  // canvas, a ready card and a result card. Its own channel: cricket's stadium and pickleball's court are untouched, and
  // nothing of boxing's is built, fetched or decoded until a phone starts or asks for boxing.
  //
  // Phone -> TV: hello {v, ops, fields, mode?, sheets?, debug?, x?}, ping {i}, sync {o}, view {v: off|ready|match|result,
  // mode?, sheets?, ready?, match?, result?}, need {sheets}, f {n, s, c, r, k, o, hd?, mt?, h?}, end.
  // TV -> phone: ready {boxing, version, canvas, plan, ops, fields, weak?, go} (the operations and the sprite's named
  // fields this receiver draws), pong {i, r}, loaded {mode, ms, files, missing}, have {sheets, mb}, want {sheets}, go {ms,
  // why}, stats {fps, gap, frames, drawMs, drawMax, queue, stale, delay, late, missing, worst, cold, held, skipped,
  // layers}, error {where, message}.
  //
  // One opaque canvas draws everything (the plate too), so the TV composites it and the HUD's few tiles. Pictures: each
  // sheet is cut into its frames (CastReceiver/boxing/, small/ for a Chromecast dongle); a frame is fetched once, kept
  // as its file's bytes, decoded off the page's thread into a bitmap a moment before it is drawn, and let go when the
  // plan's budget is full (core.memoryPlan, core.createHeld). A frame the round draws before its bitmap is in is drawn
  // from the file on the page's thread (`cold` in stats); a person whose picture is not here at all keeps the last
  // picture drawn, never nobody. The hello's `x` (benches): `weak` 1/0, `plan` (weak, dongle, narrow, tv), `bmp` 0
  // (no bitmaps: the page's thread decodes every frame, as pickleball's sheets).
  const NAMESPACE = "urn:x-cast:com.slipspark.boxing";
  const core = window.RallycadeBoxingCore;
  const sceneCore = window.RallycadeSceneCore;
  // Cricket's canvas plan, rate watch and warm reports, through the layer every game uses (receiver-tv-game.js).
  const tvGame = window.RallycadeTVGame;
  const RECEIVER_VERSION = (window.RallycadePickleball && window.RallycadePickleball.RECEIVER_VERSION) || 180;

  const ICONS = {
    duck: '<svg viewBox="0 0 24 24"><path d="M12 3v15M5 12l7 7 7-7" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    slip: '<svg viewBox="0 0 28 24"><path d="M3 8h21M18 2l6 6-6 6M25 17H4M10 11l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M14 1 4 14h7l-2 9 11-14h-7z" fill="currentColor"/></svg>',
    flame: '<svg viewBox="0 0 24 24"><path d="M12 1c1 4 6 6 6 12a6 6 0 0 1-12 0c0-2 1-4 2-5 0 2 1 3 2 3 0-4 1-7 2-10z" fill="currentColor"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M5 13l5 5 9-11" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    cross: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="m12 2 3 7 7 .6-5.4 4.6 1.7 7.2L12 17.6 5.700 21.400l1.700-7.200L2 9.600 9 9z" fill="currentColor"/></svg>'
  };

  // The HUD in the app's hand (iOS BoxingStyle): heavy rounded type, lime for good news and the thing to do, indigo for
  // what is chosen, dark glass with a hairline of light. Laid out on a 1280 x 720 stage and scaled to the TV; no blur
  // behind the glass (a Chromecast pays for it every frame).
  const CSS = `
.boxing { --lime: #d6ff38; --indigo: #7061f5; --teal: #38dbbd; --red: #ff5c52; --gold: #ffb829; --night: 5, 8, 15;
  position: fixed; inset: 0; z-index: 14; overflow: hidden; background: #000; font-family: Nunito, "Varela Round", "Google Sans", system-ui, sans-serif; color: #fff; }
.bx-stage { position: absolute; left: 50%; top: 50%; width: min(100vw, 177.7778vh); height: min(56.25vw, 100vh); transform: translate(-50%, -50%); overflow: hidden; background: rgb(var(--night)); }
.bx-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.bx-hud { position: absolute; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; pointer-events: none; }
.bx-hud svg { display: block; width: 100%; height: 100%; }
.bx-glass { background: linear-gradient(rgba(255,255,255,.07), rgba(255,255,255,0) 60%), rgba(var(--night), .68); border: 1.5px solid rgba(255,255,255,.2); box-shadow: 0 12px 30px rgba(0,0,0,.4); }
.bx-shadow { text-shadow: 0 3px 8px rgba(0,0,0,.7), 0 6px 24px rgba(0,0,0,.4); }
.bx-veil { position: absolute; inset: 0; background: rgba(var(--night), .5); }
/* The top row stays in the picture's top 12%: his hair comes up to 14% as he steps in with a punch. */
.bx-top { position: absolute; left: 52px; right: 52px; top: 20px; display: flex; align-items: flex-start; gap: 26px; transition: opacity .3s; }
.bx-hud.bx-dim .bx-top { opacity: .3; }
.bx-side { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }
.bx-side.bx-theirs { align-items: flex-end; }
.bx-name { font-size: 22px; font-weight: 900; letter-spacing: 3.6px; line-height: 1; white-space: nowrap; }
.bx-bar { position: relative; width: 100%; height: 18px; border-radius: 9px; overflow: hidden; background: rgba(0,0,0,.5); box-shadow: inset 0 0 0 1.5px rgba(255,255,255,.35), 0 4px 10px rgba(0,0,0,.5); }
.bx-bar::before { content: ""; position: absolute; inset: 0; background: rgba(255,255,255,.14); }
.bx-bar i { position: absolute; top: 0; bottom: 0; left: 0; width: 100%; transform-origin: 0 50%; will-change: transform; }
.bx-theirs .bx-bar i { transform-origin: 100% 50%; }
.bx-trail { background: rgba(255,242,209,.85); transition: transform .6s ease-out .3s; }
.bx-fill { transition: transform .12s ease-out; }
.bx-mine .bx-fill { background: linear-gradient(90deg, var(--teal), var(--lime)); }
.bx-theirs .bx-fill { background: linear-gradient(270deg, #ff3833, #ff804d); }
/* A hit lights the bar (receiver 204): a glow painted once that only fades. Animating the shadow itself had a Chromecast blur
   it again for every frame of the .45 s, twice a second in a flurry. */
.bx-health { position: relative; width: 100%; }
.bx-glow { position: absolute; inset: 0; border-radius: 9px; opacity: 0; will-change: opacity; box-shadow: inset 0 0 0 1.5px #fff, 0 0 26px rgba(255,255,255,.9); }
.bx-pips { display: flex; gap: 9px; height: 12px; }
.bx-theirs .bx-pips { flex-direction: row-reverse; }
.bx-pips i { width: 12px; height: 12px; border-radius: 50%; background: rgba(255,255,255,.18); box-shadow: inset 0 0 0 1.5px rgba(255,255,255,.4); transition: transform .3s, background .3s; }
.bx-pips i.on { background: var(--red); box-shadow: none; transform: scale(1.15); }
.bx-clock { flex: none; display: flex; align-items: center; gap: 14px; height: 64px; padding: 0 24px; border-radius: 32px; transition: opacity .12s; }
.bx-clock.bx-away { opacity: .28; }
.bx-round { display: flex; flex-direction: column; align-items: center; line-height: 1; }
.bx-round b { font-size: 24px; font-weight: 900; color: var(--lime); }
.bx-round span { margin-top: 2px; font-size: 12px; font-weight: 900; letter-spacing: 1.4px; color: rgba(255,255,255,.6); white-space: nowrap; }
.bx-time { min-width: 104px; text-align: center; font-size: 44px; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; }
.bx-time.bx-ten { color: var(--gold); animation: bx-beat 1s ease-out infinite; }
@keyframes bx-beat { 0% { transform: scale(1.16); } 30% { transform: scale(1); } }
.bx-bag { display: flex; align-items: center; gap: 14px; height: 56px; padding: 0 21px; border-radius: 18px; background: rgba(5,12,15,.77); font-size: 17px; font-weight: 800; }
.bx-bag b { color: #ffcb63; font-size: 34px; font-weight: 900; }
.bx-minis { flex: 1; display: flex; gap: 20px; }
.bx-mini { display: flex; flex-direction: column; justify-content: center; height: 64px; padding: 0 20px; border-radius: 24px; line-height: 1; }
.bx-mini b { font-size: 29px; font-weight: 900; font-variant-numeric: tabular-nums; }
.bx-mini span { margin-top: 3px; font-size: 12.5px; font-weight: 900; letter-spacing: 1.4px; color: rgba(255,255,255,.65); white-space: nowrap; }
.bx-score { flex: 1; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
.bx-score strong { font-size: 54px; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; }
.bx-score-row { display: flex; gap: 10px; height: 36px; }
.bx-mult { display: flex; align-items: center; padding: 0 15px; border-radius: 18px; background: var(--indigo); font-size: 23px; font-weight: 900; }
.bx-streak { display: flex; align-items: center; gap: 7px; padding: 0 15px; border-radius: 18px; font-size: 15px; font-weight: 900; letter-spacing: 1.6px; color: rgba(255,255,255,.7); }
.bx-streak i { width: 20px; height: 20px; color: var(--gold); }
.bx-streak b { font-size: 24px; color: #fff; letter-spacing: 0; font-variant-numeric: tabular-nums; }
/* One word at a time, always in the same place beside him (core PLACES): its middle is --sx, --sy. */
.bx-mid { position: absolute; left: var(--sx); top: var(--sy); display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -50%); white-space: nowrap; }
.bx-line { padding: 8px 17px 10px; border-radius: 26px; font-weight: 900; line-height: 1.04; }
.bx-line span { color: rgba(255,255,255,.85); }
.bx-line[data-go="1"] { border: 3px solid var(--lime); }
.bx-tell { padding: 6px 17px 12px; border-radius: 26px; gap: 6px; border: 3px solid var(--gold); }
.bx-tell-row { display: flex; align-items: center; gap: .14em; }
.bx-tell-row i { width: .74em; height: .74em; color: var(--gold); }
.bx-tell-row strong { font-weight: 900; line-height: 1.02; }
.bx-counter .bx-tell-row strong { color: var(--gold); }
.bx-timer { width: 100%; height: 9px; border-radius: 5px; overflow: hidden; background: rgba(255,255,255,.2); }
.bx-timer i { display: block; width: 100%; height: 100%; transform-origin: 0 50%; background: linear-gradient(90deg, var(--red), var(--gold)); will-change: transform; }
.bx-counter .bx-timer i { background: var(--gold); }
.bx-word { font-weight: 900; will-change: transform, opacity; }
.bx-count { position: absolute; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.bx-count.bx-flank { left: var(--sx); top: var(--sy); padding: 8px 17px 10px; border-radius: 26px; background: rgba(var(--night), .74); border: 3px solid rgba(255,255,255,.4); transform: translate(-50%, -50%); white-space: nowrap; }
.bx-count.bx-flank strong { font-size: 54px; }
.bx-count.bx-flank .bx-rule { height: auto; padding: 0; gap: 10px; background: none; border: 0; box-shadow: none; letter-spacing: 0; }
.bx-count.bx-flank .bx-rise { display: none; }
.bx-count.bx-rising strong { display: none; }
.bx-count strong { font-size: 226px; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; }
.bx-count.bx-player strong { color: var(--red); }
.bx-count strong.bx-in { animation: bx-in .22s ease-out; }
@keyframes bx-in { 0% { opacity: 0; transform: scale(1.5); } 100% { opacity: 1; transform: scale(1); } }
.bx-rule { display: flex; align-items: center; gap: .5em; height: 64px; padding: 0 28px; border-radius: 32px; font-weight: 900; white-space: nowrap; }
.bx-rule.bx-up span { color: var(--lime); }
.bx-rise { display: flex; gap: 6px; }
.bx-rise i { width: 11px; height: 26px; border-radius: 6px; background: rgba(255,255,255,.25); }
.bx-rise i.on { background: var(--lime); }
.bx-rule b { color: var(--lime); font-variant-numeric: tabular-nums; letter-spacing: 0; }
.bx-banner { gap: 3px; }
.bx-banner.bx-middle { left: 640px; top: 190px; }
.bx-banner span { font-size: 19px; font-weight: 900; letter-spacing: 1.6px; color: var(--lime); }
.bx-banner strong { font-weight: 900; line-height: 1; }
.bx-banner em { font-style: normal; font-size: 19px; font-weight: 900; letter-spacing: 3px; color: rgba(255,255,255,.75); }
.bx-banner.bx-in strong { animation: bx-in .3s cubic-bezier(.2, 1.2, .4, 1); }
.bx-chips { position: absolute; height: 100px; display: flex; justify-content: center; align-items: center; gap: 13px; transform-origin: 50% 0; }
.bx-chip { position: relative; flex: none; display: flex; align-items: center; justify-content: center; width: 70px; height: 70px; border-radius: 50%; font-size: 33px; font-weight: 900;
  background: rgba(var(--night), .6); box-shadow: inset 0 0 0 2.5px rgba(255,255,255,.3); transition: width .25s, height .25s; }
.bx-chip i { width: 46%; height: 46%; }
.bx-chip.now { width: 100px; height: 100px; font-size: 54px; color: #070909; background: var(--lime); box-shadow: 0 0 28px rgba(214,255,56,.7); }
.bx-chip.done { width: 58px; height: 58px; color: #070909; box-shadow: none; }
.bx-chip.done.miss { color: #fff; }
.bx-chip span { position: absolute; left: 50%; top: 100%; margin-top: 7px; transform: translateX(-50%); font-size: 22px; font-weight: 900; letter-spacing: 1.6px; color: #fff; white-space: nowrap; }
.bx-chip:first-child span { left: 0; transform: none; }
/* The free seconds: heat along the bottom of the picture, and the punches counted in the word's place. */
.bx-burnout { position: absolute; inset: 0; background: linear-gradient(rgba(255,77,26,0) 66%, rgba(255,77,26,.42)); }
.bx-burnout-band { position: absolute; left: var(--sx); top: var(--sy); transform: translate(-50%, -50%); height: 96px; display: grid; grid-template-columns: auto auto auto; column-gap: 7px; align-items: center; padding: 0 14px; border-radius: 28px; color: #070909;
  border: 1.5px solid rgba(255,255,255,.45); background: linear-gradient(90deg, #ffbd33, #ff5c29, #eb2933); white-space: nowrap; }
.bx-burnout-band i { width: 22px; height: 22px; align-self: end; }
.bx-burnout-band span { font-size: 22px; font-weight: 900; align-self: end; }
.bx-burnout-band strong { grid-row: 1 / 3; grid-column: 3; margin-left: 5px; font-size: 62px; font-weight: 900; line-height: 1; color: #fff; font-variant-numeric: tabular-nums; }
.bx-burnout-band em { grid-column: 1 / 3; font-style: normal; font-size: 16px; font-weight: 900; letter-spacing: 1.4px; align-self: start; opacity: .8; }
.bx-over { position: absolute; left: 0; right: 0; top: 0; bottom: 0; display: flex; align-items: center; justify-content: center; }
.bx-paused { padding: 34px 72px; border-radius: 52px; font-size: 104px; font-weight: 900; letter-spacing: 4px; }
.bx-lost { max-width: 820px; padding: 40px 64px; border-radius: 48px; text-align: center; font-size: 52px; font-weight: 900; line-height: 1.15; }
.bx-rest { display: flex; align-items: center; gap: 56px; padding: 44px 60px; border-radius: 54px; }
.bx-rest-left { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.bx-rest-left span { font-size: 21px; font-weight: 900; letter-spacing: 3.4px; color: rgba(255,255,255,.7); }
.bx-rest-left em { font-style: normal; font-size: 24px; font-weight: 900; letter-spacing: 1px; color: var(--lime); }
.bx-ring { position: relative; width: 190px; height: 190px; }
.bx-ring svg { transform: rotate(-90deg); }
.bx-ring b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 78px; font-weight: 900; font-variant-numeric: tabular-nums; }
.bx-rest-right { display: flex; flex-direction: column; gap: 22px; min-width: 420px; }
.bx-rest-right > span { font-size: 23px; font-weight: 900; letter-spacing: 3.6px; color: var(--lime); }
.bx-rest-right > em { font-style: normal; font-size: 23px; font-weight: 800; color: rgba(255,255,255,.6); min-height: 28px; }
.bx-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px 44px; }
.bx-stat strong { display: block; font-size: 50px; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; }
.bx-stat span { display: block; margin-top: 4px; font-size: 19px; font-weight: 800; letter-spacing: 1.8px; color: rgba(255,255,255,.62); white-space: nowrap; }
.bx-cover { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: radial-gradient(ellipse at 50% 40%, rgba(var(--night), .5), rgba(var(--night), .86)); }
.bx-card { max-width: 76%; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 2.2vh; }
.bx-card .brand-mark { font-size: clamp(20px, 2vw, 40px); }
.bx-eyebrow { color: var(--lime); font-size: clamp(14px, 1.3vw, 26px); font-weight: 900; letter-spacing: .2em; }
.bx-card h1 { margin: 0; font: 900 clamp(44px, 5.4vw, 104px)/.98 Nunito, "Varela Round", sans-serif; letter-spacing: -.01em; color: #fff; }
.bx-card p { margin: 0; max-width: 46em; color: rgba(255,255,255,.82); font-size: clamp(18px, 1.7vw, 34px); font-weight: 700; }
.bx-pill { padding: .9vh 1.6vw; border-radius: 999px; background: rgba(0,0,0,.4); border: 1px solid rgba(214,255,56,.35); color: #fff; font-size: clamp(13px, 1.15vw, 23px); font-weight: 900; letter-spacing: .12em; }
.bx-how { font-size: clamp(16px, 1.6vw, 32px); font-weight: 900; letter-spacing: .22em; color: rgba(255,255,255,.78); }
.bx-stars { display: flex; gap: 1vw; }
.bx-stars i { width: 4.2vw; height: 4.2vw; color: rgba(255,255,255,.2); }
.bx-stars i.on { color: var(--gold); }
.bx-left { display: flex; gap: 3vw; width: 100%; justify-content: center; }
.bx-left div { width: 24vw; display: flex; flex-direction: column; gap: .8vh; }
.bx-left span { font-size: clamp(12px, 1.1vw, 22px); font-weight: 900; letter-spacing: .16em; }
.bx-left .bx-bar { height: 1.6vw; border-radius: 1vw; }
.bx-left div:last-child { align-items: flex-end; }
.bx-left div:last-child .bx-bar i { transform-origin: 100% 50%; background: linear-gradient(270deg, #ff3833, #ff804d); }
.bx-left div:first-child .bx-bar i { background: linear-gradient(90deg, var(--teal), var(--lime)); }
.bx-result-stats { display: grid; grid-template-columns: repeat(3, minmax(13vw, auto)); gap: 1.2vh 1.4vw; }
.bx-result-stats div { padding: 1.4vh 1.4vw; border-radius: 1.2vw; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.12); }
.bx-result-stats strong { display: block; font-size: clamp(22px, 2.4vw, 48px); font-weight: 900; line-height: 1.1; font-variant-numeric: tabular-nums; }
.bx-result-stats span { display: block; margin-top: .4vh; font-size: clamp(11px, .9vw, 18px); font-weight: 900; letter-spacing: .1em; color: rgba(255,255,255,.62); }
.bx-debug { z-index: 5; }
/* A Chromecast's glass has no soft shadow under it (receiver 204): every word on a card painted its 30 px blur again. */
.boxing[data-flat="1"] .bx-glass { box-shadow: none; }
.boxing[data-weak="1"] .bx-hud, .boxing[data-weak="1"] .bx-hud * { animation: none !important; transition: none !important; box-shadow: none !important; text-shadow: none !important; }
`;

  const HTML = `
<div class="bx-stage" data-bx="stage">
  <canvas class="bx-canvas" data-bx="canvas" width="1280" height="720"></canvas>
  <div class="bx-hud" data-bx="hud" hidden>
    <div class="bx-veil" data-bx="veil" hidden></div>
    <div class="bx-top">
      <div class="bx-side bx-mine" data-bx="mine"><span class="bx-name bx-shadow"></span><div class="bx-health"><div class="bx-bar"><i class="bx-trail"></i><i class="bx-fill"></i></div><b class="bx-glow"></b></div><div class="bx-pips"></div></div>
      <div class="bx-bag" data-bx="bag" hidden><b data-bx="bag-total">0</b>PUNCHES</div>
      <div class="bx-minis" data-bx="minis" hidden>
        <div class="bx-mini bx-glass"><b data-bx="kcal">0</b><span data-bx="kcal-label">KCAL EST.</span></div>
        <div class="bx-mini bx-glass"><b data-bx="punches">0</b><span data-bx="punches-label">PUNCHES</span></div>
      </div>
      <div class="bx-clock bx-glass" data-bx="clock"><div class="bx-round"><b data-bx="round">R1</b><span data-bx="of">OF 3</span></div><div class="bx-time" data-bx="time">1:00</div></div>
      <div class="bx-side bx-theirs" data-bx="theirs"><span class="bx-name bx-shadow"></span><div class="bx-health"><div class="bx-bar"><i class="bx-trail"></i><i class="bx-fill"></i></div><b class="bx-glow"></b></div><div class="bx-pips"></div></div>
      <div class="bx-score" data-bx="score" hidden><strong class="bx-shadow" data-bx="score-value">0</strong>
        <div class="bx-score-row"><span class="bx-mult" data-bx="mult" hidden></span><span class="bx-streak bx-glass" data-bx="streak" hidden><i>${ICONS.flame}</i><b></b><span></span></span></div></div>
    </div>
    <div class="bx-burnout" data-bx="burnout" hidden><div class="bx-burnout-band"><i>${ICONS.flame}</i><span></span><strong>0</strong><em></em></div></div>
    <div class="bx-chips" data-bx="chips" hidden></div>
    <div class="bx-mid bx-line bx-glass" data-bx="line" hidden><span></span><strong></strong></div>
    <div class="bx-mid bx-tell bx-glass" data-bx="tell" hidden><div class="bx-tell-row"><i></i><strong></strong></div><div class="bx-timer"><i></i></div></div>
    <div class="bx-mid bx-tell bx-counter bx-glass" data-bx="counter" hidden><div class="bx-tell-row"><i>${ICONS.bolt}</i><strong></strong></div><div class="bx-timer"><i></i></div></div>
    <div class="bx-mid bx-word bx-shadow" data-bx="word" hidden></div>
    <div class="bx-count" data-bx="count" hidden><strong class="bx-shadow"></strong><div class="bx-rule bx-glass"><span></span><div class="bx-rise" hidden></div><b hidden></b></div></div>
    <div class="bx-mid bx-banner" data-bx="banner" hidden><span class="bx-shadow"></span><strong class="bx-shadow"></strong><em class="bx-shadow"></em></div>
    <div class="bx-over" data-bx="paused" hidden><div class="bx-paused bx-glass"></div></div>
    <div class="bx-over" data-bx="lost" hidden><div class="bx-lost bx-glass"></div></div>
    <div class="bx-over" data-bx="rest" hidden><div class="bx-rest bx-glass">
      <div class="bx-rest-left"><span></span><div class="bx-ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="7.5"/><circle data-bx="rest-arc" cx="50" cy="50" r="44" fill="none" stroke="#d6ff38" stroke-width="7.5" stroke-linecap="round" stroke-dasharray="276.46" stroke-dashoffset="0"/></svg><b></b></div><em></em></div>
      <div class="bx-rest-right"><span></span><div class="bx-grid"></div><em></em></div>
    </div></div>
  </div>
  <div class="bx-cover" data-bx="ready" hidden><div class="bx-card">
    <div class="brand-mark" aria-label="RallyCade"><img class="brand-icon" src="rallycade-icon.png" alt=""><span>RALLYCADE</span></div>
    <span class="bx-eyebrow" data-bx="ready-eyebrow"></span><h1 data-bx="ready-title"></h1><p data-bx="ready-detail"></p><span class="bx-pill" data-bx="ready-line" hidden></span>
  </div></div>
  <div class="bx-cover" data-bx="result" hidden><div class="bx-card">
    <span class="bx-eyebrow" data-bx="result-eyebrow"></span><h1 data-bx="result-headline"></h1><span class="bx-how" data-bx="result-how" hidden></span>
    <div class="bx-stars" data-bx="result-stars" hidden></div>
    <div class="bx-left" data-bx="result-left" hidden><div><span></span><div class="bx-bar"><i></i></div></div><div><span></span><div class="bx-bar"><i></i></div></div></div>
    <div class="bx-result-stats" data-bx="result-stats"></div><span class="bx-pill" data-bx="result-line" hidden></span>
  </div></div>
  <div class="scene-chip bx-debug" data-bx="chip" hidden></div>
</div>`;

  function createBoxing(options) {
    const send = options.send || (() => {});
    const now = options.now || (() => performance.now());
    const base = options.base || "boxing/";
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
    const weakDongle = options.weak !== undefined ? !!options.weak : !!(sceneCore && sceneCore.isWeakDongle && sceneCore.isWeakDongle(ua));
    const linuxDongle = weakDongle || !!(sceneCore && sceneCore.isLightDongle && sceneCore.isLightDongle(ua));
    let soft = false;
    let weak = weakDongle, planName = null, useBitmaps = typeof window.createImageBitmap === "function" && typeof window.fetch === "function" && options.bitmaps !== false;
    const playout = core.createPlayout();

    // MARK: The page's own pieces, built when boxing is first shown

    let root = null, stage = null, canvas = null, ctx = null, hud = null;
    const parts = {};
    function build() {
      if (root) return;
      const style = document.createElement("style");
      style.id = "boxing-style";
      style.textContent = CSS;
      document.head.appendChild(style);
      root = document.createElement("section");
      root.id = "boxing";
      root.className = "boxing";
      root.hidden = true;
      root.setAttribute("aria-label", "RallyCade boxing");
      root.innerHTML = HTML;
      const after = document.getElementById("pickleball");
      if (after && after.parentNode) after.parentNode.insertBefore(root, after.nextSibling); else document.body.appendChild(root);
      root.querySelectorAll("[data-bx]").forEach((node) => { parts[node.dataset.bx] = node; });
      stage = parts.stage; canvas = parts.canvas; hud = parts.hud;
      ctx = canvas.getContext("2d", { alpha: false });
      if (weak) root.dataset.weak = "1";
      flatten();
    }
    // `x.soft` 1 (benches): a Chromecast's glass with its soft shadow, as an Android or Google TV on a 1920 canvas has it.
    function flatten() { if (root) { if (!soft && currentMemoryPlan().name !== "tv") root.dataset.flat = "1"; else delete root.dataset.flat; } }
    function setText(node, value) { const text = value == null ? "" : String(value); if (node && node.textContent !== text) node.textContent = text; }

    // MARK: Pictures

    let manifest = options.manifest || null, manifestWait = null;
    let plan = null;
    const blobs = new Map();    // key -> the file's bytes
    const fetching = new Map(); // key -> promise
    const images = new Map();   // key -> an image of the file, for the page's thread
    const bitmaps = new Map();  // key -> a decoded bitmap
    const decoding = new Set();
    let held = core.createHeld(0);
    const plates = new Map();   // name -> {image, size}
    let urls = [];
    let wanted = [], mode = null, loadedAt = null;
    // What is on its way now: a new object each time everything is let go (`epoch`), so a fetch or a decode that
    // finishes after that counts for nothing and keeps nothing.
    let loading = { count: 0 }, epoch = 0, heldMode = null;
    let cold = 0, clock = 0, drawnKeys = new Set(), asked = new Set(), generation = 0;
    // A faded glove's layer and how many were drawn since the last report.
    let scratch = null, layers = 0;

    function loadManifest() {
      if (manifest) return Promise.resolve(manifest);
      if (!manifestWait) {
        manifestWait = fetch(base + "manifest.json?v=" + RECEIVER_VERSION).then((r) => r.json())
          .then((json) => { manifest = json; return json; })
          .catch((error) => { report("manifest", error); manifestWait = null; return null; });
      }
      return manifestWait;
    }
    function currentMemoryPlan() {
      if (planName && core.PLANS[planName]) return core.PLANS[planName];
      return core.memoryPlan({ weak, linux: linuxDongle, canvas: plannedCanvasWidth() });
    }
    function fetchBlob(key, url) {
      if (blobs.has(key)) return Promise.resolve(blobs.get(key));
      if (fetching.has(key)) return fetching.get(key);
      const from = base + url + "?v=" + RECEIVER_VERSION, mine = epoch;
      if (options.localImages) return Promise.resolve(from);
      const once = () => fetch(from).then((response) => { if (!response.ok) throw new Error("fetch " + url + " " + response.status); return response.blob(); });
      const done = () => { if (fetching.get(key) === wait) fetching.delete(key); };
      // A file that did not come is asked for once more (a Chromecast just after a deploy).
      const wait = once().catch(() => new Promise((ok) => setTimeout(ok, 700)).then(once))
        .then((blob) => { done(); if (mine !== epoch) return null; blobs.set(key, blob); return blob; })
        .catch((error) => { done(); if (mine === epoch) report("picture", error); return null; });
      fetching.set(key, wait);
      return wait;
    }
    // An image of a frame's file: what the page's thread draws while no bitmap of it is held.
    function imageOf(key, blob) {
      if (images.has(key)) return images.get(key);
      const image = new Image();
      image.decoding = "async";
      const url = options.localImages ? blob : URL.createObjectURL(blob);
      if (!options.localImages) urls.push(url);
      image.onload = () => { generation += 1; };
      image.src = url;
      images.set(key, image);
      return image;
    }
    function evict() {
      for (const key of held.drop(drawnKeys)) {
        const bitmap = bitmaps.get(key);
        bitmaps.delete(key);
        try { if (bitmap && bitmap.close) bitmap.close(); } catch (error) { /* gone */ }
      }
    }
    // A frame decoded off the page's thread, held until the budget lets it go.
    function decode(file) {
      if (!useBitmaps || bitmaps.has(file.key) || decoding.has(file.key)) return;
      const blob = blobs.get(file.key);
      if (!blob) return;
      decoding.add(file.key);
      const mine = epoch;
      const make = file.resize ? window.createImageBitmap(blob, { resizeWidth: file.resize[0], resizeHeight: file.resize[1], resizeQuality: "medium" }).catch(() => window.createImageBitmap(blob))
        : window.createImageBitmap(blob);
      make.then((bitmap) => {
        if (mine !== epoch || !plan || !blobs.has(file.key)) { if (bitmap.close) bitmap.close(); return; }
        decoding.delete(file.key);
        bitmaps.set(file.key, bitmap);
        held.want(file.key, bitmap.width * bitmap.height * 4, clock);
        generation += 1;
        evict();
      }).catch(() => { if (mine === epoch) decoding.delete(file.key); });
    }
    // A frame the round will draw: fetched if it is not here, decoded if it is not held, and wanted from now.
    function want(sheet, frame, ahead) {
      if (!manifest || !plan) return;
      const file = core.frameFile(manifest, plan, sheet, frame);
      if (!file) return;
      if (held.has(file.key)) { held.want(file.key, file.bytes, clock); return; }
      if (blobs.has(file.key)) { decode(file); return; }
      if (!ahead && !asked.has(sheet)) { asked.add(sheet); send({ t: "want", sheets: [sheet] }); }
      fetchBlob(file.key, file.url).then((blob) => { if (blob) { imageOf(file.key, blob); decode(file); } });
    }
    const pictures = {
      plate(name) { return plates.get(name) || null; },
      sprite(sheet, frame) {
        if (!manifest || !plan) return null;
        const file = core.frameFile(manifest, plan, sheet, frame);
        if (!file) return null;
        drawnKeys.add(file.key);
        const bitmap = bitmaps.get(file.key);
        if (bitmap) { held.want(file.key, file.bytes, clock); return { image: bitmap, trim: file.trim, anchor: file.anchor, fist: file.fist, root: file.root }; }
        const image = images.get(file.key);
        if (image && image.complete && image.naturalWidth) {
          if (useBitmaps) { cold += 1; decode(file); }
          return { image, trim: file.trim, anchor: file.anchor, fist: file.fist, root: file.root };
        }
        want(sheet, frame, false);
        return null;
      },
      // A faded glove's layer (core paintSprite): one scratch canvas, made the first time a glove fades, grown when a
      // larger one is asked for and let go with the game's pictures. Cleared where it will be drawn on.
      layer(width, height) {
        if (!scratch) {
          scratch = { canvas: document.createElement("canvas"), ctx: null };
          scratch.canvas.width = 0; scratch.canvas.height = 0;
        }
        const own = scratch.canvas;
        if (own.width < width || own.height < height) {
          own.width = Math.max(own.width, width + 32); own.height = Math.max(own.height, height + 32);
          scratch.ctx = own.getContext("2d");
        } else if (scratch.ctx) {
          scratch.ctx.setTransform(1, 0, 0, 1, 0, 0);
          scratch.ctx.globalCompositeOperation = "source-over";
          scratch.ctx.globalAlpha = 1;
          scratch.ctx.clearRect(0, 0, width + 1, height + 1);
        }
        if (!scratch.ctx) return null;
        layers += 1;
        return { canvas: own, ctx: scratch.ctx };
      }
    };
    function loadPlate(name) {
      if (plates.has(name) || !manifest || !plan) return Promise.resolve(plates.get(name) || null);
      const file = core.plateFile(manifest, plan, name), mine = epoch;
      if (!file) return Promise.resolve(null);
      return fetchBlob(file.key, file.url).then((blob) => {
        if (!blob || mine !== epoch) return null;
        const keep = (image) => { if (mine !== epoch) { if (image.close) image.close(); return null; } const entry = { image, size: file.plate, bytes: file.bytes }; plates.set(name, entry); generation += 1; paintStill(); return entry; };
        const asImage = () => new Promise((ok) => { const image = imageOf(file.key, blob); if (image.complete && image.naturalWidth) ok(keep(image)); else { image.addEventListener("load", () => ok(keep(image))); image.addEventListener("error", () => ok(null)); } });
        if (!useBitmaps) return asImage();
        return (file.resize ? window.createImageBitmap(blob, { resizeWidth: file.resize[0], resizeHeight: file.resize[1], resizeQuality: "high" }) : window.createImageBitmap(blob)).then(keep, asImage);
      });
    }

    // Boxing's pictures wait until the phone starts or asks for boxing (`selectGame`, from receiver.js): a phone says
    // hello on this channel at every cast, whatever the player goes on to play.
    let boxingWanted = !options.waitForGame, pending = null;
    function preloadWhenWanted(nextMode, sheets) {
      if (!boxingWanted) { pending = { mode: nextMode, sheets }; return Promise.resolve(); }
      return preload(nextMode, sheets);
    }
    // A mode's pictures: the plate, then each named sheet's frames in the phone's order (the first needed first), four
    // files at a time; decoded in that order while the budget has room, the rest as the round comes to them. One mode's
    // at a time: the ring's go when the gym's are asked for.
    function preload(nextMode, sheets) {
      const names = Array.isArray(sheets) ? sheets.filter((s) => typeof s === "string").slice(0, 32) : [];
      if (nextMode === "fight" || nextMode === "shadow" || nextMode === "bag") mode = nextMode;
      if (!names.length) return Promise.resolve();
      if (heldMode !== null && mode !== heldMode) letGo();
      heldMode = mode;
      const fresh = names.filter((name) => !wanted.includes(name));
      wanted = wanted.concat(fresh);
      if (!fresh.length) return Promise.resolve();
      const started = now(), mine = epoch, counted = loading;
      counted.count += 1;
      return loadManifest().then(() => {
        if (!manifest || mine !== epoch) { counted.count -= 1; return; }
        if (!plan) { plan = currentMemoryPlan(); held = core.createHeld(plan.budget); }
        const order = core.loadOrder(manifest, fresh);
        let next = 0, missing = 0, room = true;
        const one = () => {
          if (next >= order.length || mine !== epoch) return Promise.resolve();
          const [sheet, frame] = order[next];
          next += 1;
          const file = core.frameFile(manifest, plan, sheet, frame);
          return fetchBlob(file.key, file.url).then((blob) => {
            if (mine !== epoch) return null;
            if (!blob) missing += 1;
            else {
              imageOf(file.key, blob);
              // Decoded ahead while four fifths of the budget has room: what comes later in the order is decoded as it
              // is wanted (the phone's `need`, the frames a clip says are coming).
              if (room && held.bytes + decoding.size * file.bytes + file.bytes <= plan.budget * 0.8) decode(file); else room = false;
            }
            return one();
          });
        };
        const lanes = [];
        for (let i = 0; i < 4; i += 1) lanes.push(one());
        return Promise.all(core.platesOf(manifest, fresh).map(loadPlate).concat(lanes)).then(() => {
          counted.count -= 1;
          if (mine !== epoch) return;
          loadedAt = now();
          send({ t: "loaded", mode, ms: Math.round(loadedAt - started), files: order.length, missing, plan: plan.name });
          send({ t: "have", sheets: wanted.slice(), mb: Math.round(held.bytes / 1e5) / 10 });
        });
      });
    }
    function selectGame(game) {
      const was = boxingWanted;
      boxingWanted = game === "boxing";
      if (!boxingWanted) { if (was && options.waitForGame) releaseGame(); return; }
      if (pending) { const next = pending; pending = null; preload(next.mode, next.sheets); }
    }
    // The player left boxing (another game, or none chosen): everything it holds goes, as the other games' does
    // (receiver 117), and loads again the next time boxing is chosen.
    let releases = 0;
    function releaseGame() {
      if (!wanted.length && !blobs.size && !plates.size) return;
      releases += 1;
      stop();
      if (wanted.length) pending = { mode, sheets: wanted.slice() };
      letGo();
    }
    function letGo() {
      epoch += 1;
      loading = { count: 0 };
      bitmaps.forEach((bitmap) => { try { if (bitmap.close) bitmap.close(); } catch (error) { /* gone */ } });
      plates.forEach((entry) => { try { if (entry.image && entry.image.close) entry.image.close(); } catch (error) { /* gone */ } });
      images.forEach((image) => { image.onload = null; image.removeAttribute("src"); });
      urls.forEach((url) => { try { URL.revokeObjectURL(url); } catch (error) { /* gone */ } });
      bitmaps.clear(); plates.clear(); images.clear(); blobs.clear(); fetching.clear(); decoding.clear(); urls = [];
      held.clear(); drawnKeys = new Set(); asked = new Set(); wanted = []; plan = null; loadedAt = null; heldMode = null; lastPersons = null; lastKey = ""; stillKey = ""; aheadKey = "";
      if (canvas && canvas.width) { canvas.width = 0; canvas.height = 0; canvasPx = 0; }
      if (scratch) { scratch.canvas.width = 0; scratch.canvas.height = 0; scratch = null; }
    }
    function heldNow() {
      let plateBytes = 0;
      plates.forEach((entry) => { plateBytes += entry.bytes || 0; });
      return { frames: bitmaps.size, mb: Math.round(held.bytes / 1e5) / 10, plates: plates.size, plateMB: Math.round(plateBytes / 1e5) / 10, files: blobs.size, plan: plan ? plan.name : null, releases,
        layerMB: scratch ? Math.round(scratch.canvas.width * scratch.canvas.height * 4 / 1e5) / 10 : 0 };
    }

    // MARK: Canvas

    const storage = (() => { try { return window.localStorage; } catch (error) { return null; } })();
    const perf = tvGame ? tvGame.createPerf({ game: "boxing", uneven: true, ua, storage, pathname: location.pathname }) : null;
    let planned = null, plannedWeak = null, canvasPx = 0;
    function currentPlan() {
      if (perf && perf.narrowed()) return perf.narrowed();
      if (!planned || plannedWeak !== weak) {
        plannedWeak = weak;
        planned = tvGame ? tvGame.plan({ game: "boxing", ua, weak, storage, pathname: location.pathname }) : { width: weak ? 854 : 1280, adaptive: false, why: "fallback" };
      }
      return planned;
    }
    function stageWidth() { return (stage && stage.getBoundingClientRect().width) || window.innerWidth || 1280; }
    function plannedCanvasWidth() {
      return options.canvasWidth || (tvGame ? tvGame.width(stageWidth(), window.devicePixelRatio, currentPlan()) : 1280);
    }
    function sizeCanvas() {
      if (!canvas) return;
      const width = plannedCanvasWidth();
      if (width !== canvasPx || canvas.width !== width) {
        canvasPx = width;
        canvas.width = width;
        canvas.height = Math.round(width * 9 / 16);
        lastKey = "";
        flatten();
      }
      const scale = stageWidth() / core.STAGE.width;
      if (hud && hudScale !== scale) { hudScale = scale; hud.style.transform = "scale(" + scale + ")"; }
    }
    let hudScale = 0;

    // MARK: Drawing

    let view = "off", readyWords = null, resultWords = null, words = core.matchWords(null, "fight");
    let drawn = false, raf = 0, running = false, debug = false, lastKey = "", lastPersons = null, stillKey = "";
    const stats = { repeats: 0, draws: [], drawMs: [], frames: 0, missing: 0, skipped: 0, since: now(), lastDraw: null, stale: 0, queue: 0 };

    // A person whose picture is not here keeps the last picture drawn: the frame's own, with the persons of the last
    // whole draw in place of its own.
    function withHeldPersons(frame) {
      if (!manifest || !plan) return frame;
      const lacks = frame.ops.some((op) => op.kind === "p" && op.alpha > 0.004 && !has(op.sheet, op.frame));
      if (!lacks) return frame;
      if (!lastPersons) return frame;
      const ops = [];
      let placed = false;
      for (const op of frame.ops) {
        if (op.kind !== "p") { ops.push(op); continue; }
        if (!placed) { placed = true; for (const person of lastPersons) ops.push(person); }
      }
      return Object.assign({}, frame, { ops });
    }
    function has(sheet, frame) {
      const file = core.frameFile(manifest, plan, sheet, frame);
      if (!file) return false;
      if (bitmaps.has(file.key)) return true;
      const image = images.get(file.key);
      return !!(image && image.complete && image.naturalWidth);
    }

    // Draws the frame for TV time `local`; true when something was drawn.
    function drawAt(local, tick) {
      const shown = playout.at(local);
      if (!shown || !ctx) return false;
      const key = shown.first.n + ":" + shown.first.s + ":" + (shown.next ? shown.u.toFixed(3) : "0") + ":" + generation + ":" + canvas.width;
      clock = local;
      const view2 = core.hudView(shown.hud, words, shown.frame.c, shown.frame, core.STAGE.width, core.STAGE.height);
      if (key === lastKey) { if (tick) stats.repeats++; renderHUD(view2); return false; }
      const started = now();
      // What this frame says is coming is decoded before it is drawn.
      ahead(shown.first.ops);
      if (shown.next) ahead(shown.next.ops);
      drawnKeys = new Set();
      const frame = withHeldPersons(shown.frame);
      const missing = core.paint(ctx, frame, canvas.width, canvas.height, pictures);
      const persons = missing.sprites.filter((s) => s[2] === "p").length;
      if (frame === shown.frame && !persons) lastPersons = shown.frame.ops.filter((op) => op.kind === "p");
      evict();
      lastKey = key; stillKey = "";
      stats.missing += missing.sprites.length + (missing.plate ? 1 : 0);
      renderHUD(view2);
      stats.drawMs.push(now() - started);
      if (stats.lastDraw !== null) stats.draws.push(local - stats.lastDraw);
      stats.lastDraw = local;
      stats.stale = shown.stale; stats.queue = shown.ahead;
      const missingArt = starting && starting.wait ? missing.sprites.length : persons;
      if (!drawn && !missing.plate && !missingArt && frame === shown.frame) {
        drawn = true; applyView();
        if (debug && matchAt !== null) send({ t: "shown", ms: Math.round(now() - matchAt) });
      }
      return true;
    }
    let aheadKey = "";
    function ahead(ops) {
      if (!manifest || !plan) return;
      const key = ops.map((op) => (op.sheet ? op.sheet + op.frame : "")).join("");
      if (key === aheadKey) return;
      aheadKey = key;
      for (const [sheet, frame] of core.coming(ops, manifest)) want(sheet, frame, true);
    }

    // The plate at rest under a card, when the round's picture is not on the canvas.
    function paintStill() {
      if (!ctx || !manifest || view === "off" || (view === "match" && drawn) || (view === "result" && lastKey)) return;
      const name = mode === "shadow" || mode === "bag" ? "BoxingGym" : "BoxingRing";
      const plate = plates.get(name), spec = manifest.plates && manifest.plates[name];
      if (!plate || !spec || !spec.crop) return;
      sizeCanvas();
      const key = name + ":" + canvas.width + ":" + generation;
      if (key === stillKey) return;
      stillKey = key;
      const crop = { x: spec.crop[0], y: spec.crop[1], width: spec.crop[2], height: spec.crop[3] };
      core.paint(ctx, core.stillFrame(name, crop, 0.2), canvas.width, canvas.height, pictures);
    }

    // MARK: The HUD

    const shown = {};
    const set = (key, value, apply) => { if (shown[key] !== value) { shown[key] = value; apply(value); } };
    function show(node, on) { if (node && node.hidden === on) node.hidden = !on; }
    // Something comes in or flashes: only movement and fading, which the TV does without painting anything again, and no
    // layout forced to start it over (the class taken off and put back needed one).
    const FLASH = [{ opacity: 1 }, { opacity: 0 }];
    const POP = [{ opacity: 0, transform: "translate(-50%, -50%) scale(.55)" }, { opacity: 1, transform: "translate(-50%, -50%) scale(1)" }];
    const playing = new WeakMap();
    function play(node, keyframes, duration, easing) {
      if (weak || !node || typeof node.animate !== "function") return;
      const before = playing.get(node);
      if (before) before.cancel();
      playing.set(node, node.animate(keyframes, { duration, easing }));
    }
    function bar(side, key, boxer, pips) {
      const node = parts[side];
      set(key + "name", boxer.name, (v) => setText(node.querySelector(".bx-name"), v));
      set(key + "health", boxer.health, (v) => {
        const before = shown[key + "was"];
        node.querySelector(".bx-fill").style.transform = "scaleX(" + v.toFixed(3) + ")";
        node.querySelector(".bx-trail").style.transform = "scaleX(" + v.toFixed(3) + ")";
        if (before !== undefined && v < before) play(node.querySelector(".bx-glow"), FLASH, 450, "ease-out");
        shown[key + "was"] = v;
      });
      set(key + "pips", pips + ":" + boxer.knockdowns, () => {
        const row = node.querySelector(".bx-pips");
        row.textContent = "";
        for (let i = 0; i < pips; i += 1) { const pip = document.createElement("i"); if (i < boxer.knockdowns) pip.className = "on"; row.appendChild(pip); }
      });
    }
    function timed(node, key, entry, icon) {
      show(node, !!entry);
      if (!entry) { shown[key] = 0; return; }
      set(key, entry.id, () => {
        if (icon) node.querySelector("i").innerHTML = ICONS[entry.answer] || ICONS.slip;
        setText(node.querySelector("strong"), entry.word);
        node.querySelector(".bx-tell-row").style.fontSize = entry.size + "px";
        play(node, POP, 220, "cubic-bezier(.2, 1.4, .4, 1)");
      });
      // The line under it runs out as the moment comes (a weak dongle: in twelfths).
      const left = weak ? Math.round(entry.left * 12) / 12 : Math.round(entry.left * 200) / 200;
      set(key + "left", left, (v) => { node.querySelector(".bx-timer i").style.transform = "scaleX(" + v + ")"; });
    }
    function renderHUD(h) {
      if (!hud) return;
      show(hud, !!h);
      if (!h) return;
      const fight = h.mode === "fight";
      set("mode", h.mode, (v) => { hud.dataset.mode = v; const [x, y, wide, high] = core.PLACES.say[v]; hud.style.setProperty("--sx", x + wide / 2 + "px"); hud.style.setProperty("--sy", y + high / 2 + "px"); show(parts.mine, fight); show(parts.theirs, fight); show(parts.minis, v === "shadow"); show(parts.score, v === "shadow"); show(parts.bag, v === "bag"); show(parts.clock, v !== "bag"); });
      // Covered (a rest, the pause, the player lost): the picture dims under the card, and the top row with it.
      set("dim", h.dim, (v) => { hud.classList.toggle("bx-dim", v); show(parts.veil, v); });
      set("round", h.round + "/" + h.rounds, () => { setText(parts.round, "R" + h.round); setText(parts.of, "OF " + h.rounds); });
      set("time", h.clock, (v) => setText(parts.time, v));
      set("away", !!h.clockAway, (v) => parts.clock.classList.toggle("bx-away", v));
      set("ten", h.lastTen, (v) => parts.time.classList.toggle("bx-ten", v));
      if (fight) {
        bar("mine", "p", h.player, h.pips);
        bar("theirs", "r", h.rival, h.pips);
      } else if (h.mode === "bag") {
        set("bag-total", h.punches, (v) => setText(parts["bag-total"], v));
      } else {
        set("kcal", h.calories, (v) => setText(parts.kcal, v));
        set("punches", h.punches, (v) => setText(parts.punches, v));
        set("labels", h.labels.calories + h.labels.punches, () => { setText(parts["kcal-label"], h.labels.calories); setText(parts["punches-label"], h.labels.punches); });
        set("score", h.score, (v) => setText(parts["score-value"], v));
        set("mult", h.multiplier, (v) => { show(parts.mult, v > 1); setText(parts.mult, "x" + v); });
        set("streak", h.streak, (v) => { show(parts.streak, v > 1); setText(parts.streak.querySelector("b"), v); setText(parts.streak.querySelector("span"), h.labels.streak); });
      }
      timed(parts.tell, "tell", h.tell, true);
      timed(parts.counter, "counter", h.counter, false);
      // What just happened, lifting a little as it goes.
      show(parts.word, !!h.word);
      if (h.word) {
        set("word", h.word.id + h.word.text, () => { setText(parts.word, h.word.text); parts.word.style.color = core.TONES[h.word.tone]; parts.word.style.fontSize = h.word.size + "px"; });
        set("wordAt", weak ? 0 : Math.round(h.word.lift), (v) => { parts.word.style.transform = "translate(-50%, calc(-50% + " + v + "px))"; });
        set("wordAlpha", weak ? 1 : Math.round(h.word.alpha * 20) / 20, (v) => { parts.word.style.opacity = v; });
      } else shown.word = "";
      // The referee's count in huge numerals, with the rule under them.
      show(parts.count, !!h.count);
      if (h.count) {
        const c = h.count, big = parts.count.querySelector("strong"), rule = parts.count.querySelector(".bx-rule");
        set("count", c.text + c.who, () => {
          setText(big, c.text);
          parts.count.classList.toggle("bx-player", c.who === "player");
          if (!weak) { big.classList.remove("bx-in"); void big.offsetWidth; big.classList.add("bx-in"); }
        });
        // In the middle once whoever fell lies there; beside him while he falls, and as he rises ("Back up", no numeral).
        set("countAt", c.middle, (v) => {
          const [x, y, wide] = core.PLACES.middle;
          parts.count.classList.toggle("bx-flank", !v);
          Object.assign(parts.count.style, v ? { left: x + "px", top: y + "px", width: wide + "px" } : { left: "", top: "", width: "" });
        });
        set("rule", c.title + c.rising + c.titleSize, () => { setText(rule.querySelector("span"), c.title); rule.style.fontSize = c.titleSize + "px"; rule.classList.toggle("bx-up", c.rising); parts.count.classList.toggle("bx-rising", c.rising); });
        set("rise", c.showRise ? c.punches + "/" + c.needs : "", (v) => {
          const pips = rule.querySelector(".bx-rise"), tally = rule.querySelector("b");
          show(pips, !!v); show(tally, !!v);
          if (!v) return;
          pips.textContent = "";
          for (let i = 0; i < c.needs; i += 1) { const pip = document.createElement("i"); if (i < c.punches) pip.className = "on"; pips.appendChild(pip); }
          setText(tally, Math.min(c.punches, c.needs) + "/" + c.needs);
        });
      } else shown.count = "";
      // The big words: the round before its bell, the bell, the end.
      show(parts.banner, !!h.banner);
      if (h.banner) {
        set("banner", h.banner.kind + h.banner.title + h.banner.eyebrow + h.banner.middle, () => {
          const [eyebrow, title, sub] = parts.banner.children;
          parts.banner.dataset.kind = h.banner.kind;
          parts.banner.classList.toggle("bx-middle", h.banner.middle);
          title.style.fontSize = h.banner.size + "px";
          setText(eyebrow, h.banner.eyebrow); show(eyebrow, !!h.banner.eyebrow);
          setText(title, h.banner.title); title.style.color = h.banner.kind === "ready" ? "#fff" : core.TONES[h.banner.tone];
          setText(sub, h.banner.sub); show(sub, !!h.banner.sub);
          if (!weak) { parts.banner.classList.remove("bx-in"); void parts.banner.offsetWidth; parts.banner.classList.add("bx-in"); }
        });
      } else shown.banner = "";
      show(parts.line, !!h.line);
      if (h.line) set("line", h.line.text + h.line.why + h.line.tone + h.line.go, () => {
        const [why, what] = parts.line.children;
        setText(why, h.line.why); show(why, !!h.line.why); why.style.fontSize = h.line.whySize + "px";
        setText(what, h.line.text); what.style.fontSize = h.line.size + "px"; what.style.color = core.TONES[h.line.tone];
        parts.line.dataset.go = h.line.go ? "1" : "0";
      });
      else shown.line = "";
      // Shadow Boxing: the combination as numbered chips, the one to throw now large and lit with its name under it.
      show(parts.chips, !!h.chips);
      if (h.chips) {
        set("chips", JSON.stringify(h.chips) + h.chipName, () => {
          const [x, y, wide] = core.PLACES.chips, row = h.chipRow;
          Object.assign(parts.chips.style, { left: x + "px", top: y + "px", width: wide + "px", transform: "scale(" + row.scale.toFixed(3) + ")" });
          parts.chips.textContent = "";
          for (const chip of h.chips.slice(row.first, row.first + row.shown)) {
            const node = document.createElement("div");
            node.className = "bx-chip " + chip.state + (chip.judgement === "miss" ? " miss" : "");
            if (chip.state === "done") {
              node.style.background = chip.judgement === "miss" ? "rgba(255,92,82,.35)" : chip.judgement === "good" ? "#fff" : chip.judgement === "ok" ? "#b3b3b3" : "#d6ff38";
              node.innerHTML = "<i>" + (chip.judgement === "miss" ? ICONS.cross : ICONS.check) + "</i>";
            } else if (chip.glyph === "duck" || chip.glyph === "slip") node.innerHTML = "<i>" + ICONS[chip.glyph] + "</i>";
            else node.textContent = chip.glyph;
            if (chip.state === "now" && h.chipName) { const name = document.createElement("span"); name.className = "bx-shadow"; name.textContent = h.chipName; node.appendChild(name); }
            parts.chips.appendChild(node);
          }
        });
      } else shown.chips = "";
      show(parts.burnout, !!h.burnout);
      if (h.burnout) set("burnout", h.burnout.punches + h.burnout.label, () => {
        const band = parts.burnout.firstElementChild;
        setText(band.querySelector("span"), h.burnout.label); setText(band.querySelector("strong"), h.burnout.punches); setText(band.querySelector("em"), h.burnout.unit);
      });
      // Covered: the player's pause, the camera's loss of the player, a rest with the round just boxed.
      const paused = h.cover && h.cover.kind === "paused" ? h.cover : null, lost = h.cover && h.cover.kind === "lost" ? h.cover : null;
      show(parts.paused, !!paused); show(parts.lost, !!lost);
      if (paused) setText(parts.paused.firstElementChild, paused.title);
      if (lost) setText(parts.lost.firstElementChild, lost.title);
      const rest = h.rest && !h.cover ? h.rest : null;
      show(parts.rest, !!rest);
      if (rest) {
        const card = parts.rest.firstElementChild, left = card.children[0], right = card.children[1];
        set("rest", rest.left + "/" + rest.of, () => {
          setText(left.querySelector("b"), rest.left);
          parts["rest-arc"].setAttribute("stroke-dashoffset", (276.46 * (1 - Math.max(0, Math.min(1, rest.left / rest.of)))).toFixed(1));
        });
        set("restWords", rest.eyebrow + rest.title + rest.next + rest.skip + JSON.stringify(rest.stats), () => {
          setText(left.querySelector("span"), rest.eyebrow); setText(left.querySelector("em"), rest.next);
          setText(right.querySelector("span"), rest.title); setText(right.lastElementChild, rest.skip);
          const grid = right.querySelector(".bx-grid");
          grid.textContent = "";
          for (const stat of rest.stats) {
            const item = document.createElement("div"); item.className = "bx-stat";
            const value = document.createElement("strong"); value.textContent = stat.value; value.style.color = core.TONES[stat.tone];
            const name = document.createElement("span"); name.textContent = stat.name;
            item.append(value, name); grid.appendChild(item);
          }
        });
      }
    }

    // MARK: Views

    function renderReady() {
      const r = core.readyView(readyWords, view === "match" && !drawn, mode);
      setText(parts["ready-eyebrow"], r.eyebrow); setText(parts["ready-title"], r.title); setText(parts["ready-detail"], r.detail);
      setText(parts["ready-line"], r.line); show(parts["ready-line"], !!r.line);
    }
    function renderResult() {
      const r = core.resultView(resultWords);
      setText(parts["result-eyebrow"], r.eyebrow);
      setText(parts["result-headline"], r.headline); parts["result-headline"].style.color = core.TONES[r.tone];
      setText(parts["result-how"], r.how); show(parts["result-how"], !!r.how);
      show(parts["result-stars"], r.stars !== null);
      if (r.stars !== null) parts["result-stars"].innerHTML = [0, 1, 2].map((i) => "<i" + (i < r.stars ? ' class="on"' : "") + ">" + ICONS.star + "</i>").join("");
      show(parts["result-left"], !!r.health);
      if (r.health) [...parts["result-left"].children].forEach((side, i) => { setText(side.querySelector("span"), r.names[i] + " · " + Math.round(r.health[i] * 100) + "%"); side.querySelector("i").style.transform = "scaleX(" + r.health[i].toFixed(3) + ")"; });
      const list = parts["result-stats"];
      list.textContent = "";
      for (const stat of r.stats) {
        const item = document.createElement("div");
        const value = document.createElement("strong"); value.textContent = stat.value; value.style.color = core.TONES[stat.tone];
        const name = document.createElement("span"); name.textContent = stat.name;
        item.append(value, name); list.appendChild(item);
      }
      setText(parts["result-line"], r.line); show(parts["result-line"], !!r.line);
    }
    function applyView() {
      if (view !== "off") build();
      if (!root) return;
      root.hidden = view === "off";
      document.body.dataset.boxing = view;
      root.dataset.view = view;
      const showReady = view === "ready" || (view === "match" && !drawn);
      show(parts.ready, showReady);
      show(parts.result, view === "result");
      if (showReady) renderReady();
      if (view === "result") renderResult();
      hud.style.visibility = view === "match" && drawn ? "visible" : "hidden";
      if (view === "match") start(); else stop();
      if (view !== "off") { sizeCanvas(); paintStill(); }
    }

    // Keep the opening under the cover until the TV is drawing current pictures.
    // The first packet alone cannot establish its own age. Wait for a clock sync.
    let matchAt = null, shownAt = null, starting = null, statsEvery = 2000;
    // From the first picture on the frames are timed: the tip on the cover stops changing (receiver.js).
    function still() {
      if (window.RallycadeLoading && window.RallycadeLoading.still) window.RallycadeLoading.still("boxing");
    }
    function stepStart(t, drew) {
      const s = starting;
      if (!s) return;
      const since = t - s.at;
      if (drawn && s.shown === null) { s.shown = since; shownAt = t; playout.forgetLateness(); resetStats(t); still(); }
      const age = playout.synced && stats.stale >= 0 ? stats.stale + (now() - t) : Infinity;
      const { steady, settled, expired } = tvGame.opening(s, t, drawn, drew, age);
      if (expired && !drawn && lastKey) { drawn = true; applyView(); }
      if (!steady && !settled && !expired) return;
      starting = null;
      cover(false);
      send({ t: "go", ms: Math.round(since), why: steady || (s.wait && settled) ? "steady" : "cap",
        shown: s.shown === null ? null : Math.round(s.shown), held: heldNow().mb });
    }
    function resetStats(t) { stats.repeats = 0; stats.draws = []; stats.drawMs = []; stats.frames = 0; stats.missing = 0; stats.skipped = 0; stats.since = t; stats.lastDraw = null; cold = 0; layers = 0; }

    function cover(waiting) {
      if (window.RallycadeLoading && window.RallycadeLoading.wait) window.RallycadeLoading.wait("boxing", waiting);
    }
    let rejoining = false;
    function setView(message) {
      const next = ["off", "ready", "match", "result"].includes(message.v) ? message.v : "off";
      const began = next === "match" && (view !== "match" || rejoining);
      rejoining = false;
      if (next !== "match" || message.wait === 0) cover(false);
      else if (began && !options.manualClock) cover(true);
      if (message.ready) readyWords = message.ready;
      if (message.result) resultWords = message.result;
      if (message.mode === "fight" || message.mode === "shadow" || message.mode === "bag") mode = message.mode;
      if (message.match) words = core.matchWords(message.match, mode);
      if (began) {
        playout.reset(); if (clockOffset !== null) playout.setOffset(clockOffset);
        drawn = false; lastKey = ""; lastPersons = null; aheadKey = "";
        Object.keys(shown).forEach((key) => { delete shown[key]; });
        matchAt = now(); shownAt = null;
        starting = tvGame.starting(matchAt, message.wait === 1);
      } else if (next !== "match") { starting = null; shownAt = null; }
      // Boxing off, its canvas lets its pixels go (made again at the next draw).
      if (next === "off" && view !== "off" && canvas && canvas.width) { canvas.width = 0; canvas.height = 0; canvasPx = 0; lastKey = ""; stillKey = ""; }
      view = next;
      applyView();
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
    function start() { if (running) return; running = true; armedAt = now(); lastTick = null; sizeCanvas(); if (!options.manualClock) raf = requestAnimationFrame(frame); }
    function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
    function averageGap() {
      if (arrivals.length < 3) return 33;
      return Math.max(16, Math.min(70, (arrivals[arrivals.length - 1] - arrivals[0]) / (arrivals.length - 1)));
    }
    function maybeReport(force) {
      const t = now();
      if (!force && t - stats.since < statsEvery) return;
      // Nothing of the round is drawn yet: no report of a picture that is not there.
      if (!force && !drawn) { stats.since = t; return; }
      const seconds = Math.max(0.001, (t - stats.since) / 1000);
      const message = {
        t: "stats", fps: Math.round(stats.draws.length / seconds * 10) / 10, gap: Math.round(core.percentile(stats.draws, 0.9)), frames: stats.frames,
        drawMs: Math.round(core.percentile(stats.drawMs, 0.5) * 10) / 10, drawMax: Math.round((stats.drawMs.length ? Math.max(...stats.drawMs) : 0) * 10) / 10,
        queue: stats.queue || 0, stale: Math.round(stats.stale || 0), delay: Math.round(playout.delay), late: playout.counts.late, missing: stats.missing,
        worst: Math.round(stats.draws.length ? Math.max(...stats.draws) : 0), cold, held: Math.round(held.bytes / 1e5) / 10, skipped: stats.skipped, layers
      };
      // Cricket's warm reports: one in the round's first 8 s while its pictures still load, or with a picture missing,
      // says `warm`, so no phone paces from the decoding. `weak: 1` on a weak dongle.
      const sent = tvGame ? tvGame.report(message, { sinceOn: shownAt !== null ? t - shownAt : null, loading: loading.count + decoding.size, missing: message.missing }, weak, stats.repeats, seconds)
        : Object.assign(message, weak ? { weak: 1 } : {});
      if (view === "match") send(sent);
      resetStats(t);
      if (debug && parts.chip) { parts.chip.hidden = false; parts.chip.textContent = message.fps + " draws a second · each " + message.drawMs + " ms · " + message.stale + " ms behind · " + message.held + " MB held · " + message.cold + " cold"; }
      return sent;
    }
    function report(where, error) {
      const receiverCore = typeof globalThis !== "undefined" ? globalThis.SlipSparkReceiverCore : null;
      send(Object.assign({ t: "error", where, message: String((error && error.message) || error) }, receiverCore && receiverCore.failureReport ? receiverCore.failureReport(where, error) : {}));
    }

    // MARK: Messages

    let clockOffset = null, helloVersion = null;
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
          helloVersion = Number(message.v) || 1;
          const x = message.x && typeof message.x === "object" ? message.x : {};
          statsEvery = Number(message.stats) >= 500 ? Number(message.stats) : 2000;
          const nextWeak = x.weak === 0 || x.weak === 1 ? x.weak === 1 : weakDongle;
          const nextPlan = typeof x.plan === "string" && core.PLANS[x.plan] ? x.plan : null;
          const nextBitmaps = typeof window.createImageBitmap === "function" && options.bitmaps !== false && x.bmp !== 0;
          // A bench's other plan: what is held was loaded for the old one.
          if (nextWeak !== weak || nextPlan !== planName || nextBitmaps !== useBitmaps) { if (wanted.length) letGo(); weak = nextWeak; planName = nextPlan; useBitmaps = nextBitmaps; canvasPx = 0; }
          soft = x.soft === 1;
          if (root) { if (weak) root.dataset.weak = "1"; else delete root.dataset.weak; }
          flatten();
          if (parts.chip) parts.chip.hidden = !debug;
          preloadWhenWanted(message.mode, message.sheets);
          const width = plannedCanvasWidth(), memory = currentMemoryPlan();
          // What this receiver draws: the operations by their letters and a sprite's named fields, so a phone whose
          // scene has more (or less) knows the TV's picture differs there.
          const ready = { t: "ready", boxing: core.VERSION, version: RECEIVER_VERSION, canvas: [width, Math.round(width * 9 / 16)], plan: memory.name, go: 1,
            ops: core.LETTERS, fields: Object.keys(core.SPRITE_FIELDS) };
          if (weak) ready.weak = 1;
          send(ready);
          break;
        }
        case "ping": send({ t: "pong", i: message.i, r: now() }); break;
        case "sync": if (Number.isFinite(Number(message.o))) { clockOffset = Number(message.o); playout.setOffset(clockOffset); } break;
        case "view":
          setView(message);
          if (message.v !== "off" && Array.isArray(message.sheets)) preloadWhenWanted(message.mode || mode, message.sheets);
          break;
        case "need":
          // Pictures a moment to come will want (a knockdown, the end): here before it is.
          if (Array.isArray(message.sheets) && view !== "off") preloadWhenWanted(mode, message.sheets);
          break;
        case "f": {
          const decoded = core.decodeFrame(message);
          if (!decoded) return;
          const local = now();
          const stalled = running && lastTick !== null && core.arrivalStalled(local - lastTick, lastTickGap, weak);
          if (playout.add(decoded, local, stalled)) {
            if (running && view === "match" && !options.manualClock) {
              tvGame.recoverLoop(local, lastTick, armedAt, starting, stop, start);
            }
            stats.frames += 1; stats.skipped += decoded.skipped;
            arrivals.push(local); if (arrivals.length > 20) arrivals.shift();
            // Decoded while the frame waits its turn (the picture is drawn a tenth of a second behind the phone).
            if (view === "match") ahead(decoded.ops);
          }
          break;
        }
        case "end":
          // The round left the phone's screen: its last picture stays until the view says what is next.
          stop();
          break;
      }
    }

    // The phone left: the last frame stays a while with a chip, then the overlay goes (as the other games').
    function senderLeft(graceMs) {
      starting = null;
      rejoining = true;
      clockOffset = null;
      cover(false);
      if (view === "off") return 0;
      if (parts.chip) { parts.chip.hidden = false; parts.chip.textContent = "Reconnecting…"; }
      phoneAway = true;
      return setTimeout(() => { view = "off"; applyView(); }, graceMs || 20000);
    }

    window.addEventListener("resize", () => { if (root && view !== "off") { sizeCanvas(); paintStill(); } });

    return {
      NAMESPACE, handle, drawAt, senderLeft, report, playout, preload, setView, selectGame, sizeCanvas,
      get boxingWanted() { return boxingWanted; },
      get view() { return view; }, get drawn() { return drawn; }, get mode() { return mode; }, get weak() { return weak; },
      get canvas() { return canvas; }, get root() { return root; },
      get canvasPlan() { return currentPlan(); }, get memoryPlan() { return plan || currentMemoryPlan(); }, perf,
      loaded: () => loadedAt !== null && loading.count === 0,
      get busy() { return loading.count > 0 || fetching.size > 0; },
      // Nothing is on its way: every file asked for is here and every decode begun is done (films and tests wait for it).
      settled: () => loading.count === 0 && fetching.size === 0 && decoding.size === 0 && [...images.values()].every((image) => image.complete),
      stats: () => maybeReport(true), held: heldNow, releaseGame,
      get cold() { return cold; },
      release() { cover(false); stop(); letGo(); pending = null; }
    };
  }

  // The game a message on boxing's channel leaves the TV on (`current`: "cricket", "pickleball", "boxing" or null): a
  // view other than off, or a frame, is boxing; its view going off while boxing is on is the player leaving it, so no
  // game is chosen again (as pickleball's, SlipSparkReceiverCore.gameAfterPickleball).
  function gameAfter(current, message) {
    if (!message || typeof message !== "object") return current;
    if ((message.t === "view" && message.v && message.v !== "off") || message.t === "f") return "boxing";
    if (message.t === "view" && message.v === "off" && current === "boxing") return null;
    return current;
  }

  // ?boxing=<recording.json>: a phone's recorded messages ({messages: [{at, m}]}, `at` on the phone's clock in ms;
  // scripts/boxing/oracle.sh wire writes them) played in real time, or with `film` drawn moment by moment by
  // window.__boxingFilm(ms) (the TV's clock is the phone's, the delay fixed; scripts/boxing/cast/film.mjs).
  function playRecording(boxing, url, options) {
    return fetch(url).then((r) => r.json()).then((recording) => {
      const messages = recording.messages || [];
      const first = messages.length ? messages[0].at : 0;
      let next = 0;
      const feed = (phoneNow) => {
        while (next < messages.length && messages[next].at <= phoneNow) {
          const message = messages[next].m;
          next += 1;
          try { boxing.handle(message); } catch (error) { console.error(error); }
        }
      };
      if (options.film) {
        window.__boxingFilm = (ms) => {
          const clock = first + ms;
          options.setClock(clock);
          feed(clock);
          boxing.playout.setOffset(0);
          boxing.playout.setDelay(options.delay);
          boxing.sizeCanvas();
          if (boxing.view === "match") boxing.drawAt(clock);
          return { view: boxing.view, drawn: boxing.drawn, loaded: boxing.loaded(), settled: boxing.settled(), cold: boxing.cold };
        };
        window.__boxingFilmReady = true;
        return;
      }
      const startedAt = performance.now();
      const tick = () => {
        feed(first + (performance.now() - startedAt));
        boxing.playout.setOffset(startedAt - first);
        if (next < messages.length) setTimeout(tick, 5);
        else window.__boxingPlayed = true;
      };
      tick();
    });
  }

  window.RallycadeBoxing = { NAMESPACE, createBoxing, playRecording, gameAfter };
})();
