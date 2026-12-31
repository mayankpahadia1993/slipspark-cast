(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadeSoccerTV = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // Soccer's own copy of receiver-tv-game.js as receiver 224 has it (locker layers, a loop that re-arms). Pickleball draws
  // through the other file, which stays exactly as receiver 188 had it. Receiver 224 goes back to one file.

  // A game on the TV (receiver 109, Nov 22 2026; docs/design/CAST_SCENE.md "Adding a game to the TV"): the owner, "There
  // are other changes we have made in cricket that helps with lags etc. Let's port all of them to Pickleball as well.
  // And let's do it in a generic way so that newer games always get these fixes when relevant" and "don't change cricket
  // too much. Import from cricket directly."
  //
  // This is a thin layer over cricket's own functions (receiver-scene-core.js, `RallycadeSceneCore`, live in production)
  // that any game other than cricket's stadium draws through. Nothing here is a copy: each piece calls cricket's.
  //
  //   plan(device)        the canvas plan: cricket's canvasPlan (weak dongle 854, Linux dongles 1280, Android TVs 1920
  //                       watched), with the width cricket's stadium settled on for this TV (rememberedCanvas) and the
  //                       game's own memory, so a TV the stadium found slow starts narrow in every game
  //   width(box, dpr, plan)  cricket's canvasWidth
  //   createPerf(options)    per animation frame `frame(now, drew, width)`: cricket's createRateWatch; true when a wide
  //                       canvas should narrow to 1280 for good (`narrowed()` gives the plan, remembered for this game)
  //   report(stats, state)   cricket's warmReport: a report taken in the first 8 s while pictures still load says
  //                       `warm`, its rate as `wfps`/`wgap`, so no phone paces from it; `weak: 1` on a weak plan
  //
  // The phones' side is the same idea: iOS `CastGamePace`, Android core `CastGamePace`, over cricket's CastPace.
  // CastReceiverTests/cast-game-contract.test.cjs fails when a game's receiver or stream goes round these.

  function scene() {
    const core = root && root.RallycadeSceneCore;
    if (core) return core;
    if (typeof require === "function") { try { return require("./receiver-scene-core.js"); } catch (error) { return null; } }
    return null;
  }

  // Receiver 224's rate watch and dongle watch (receiver-scene-core.js), which 188's core does not have. With them here,
  // Cricket and Pickleball keep the ones they had.
  // The p-th percentile (0..1) of a list of numbers.
  function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  // Watches a wide canvas's frame rate: how long from each animation frame
  // that drew to the next frame. `tick(now, drew)` once per animation frame
  // while the stadium is on; it answers true when `strikes` batches in a row
  // had a median slower than `minFps`. A gap over a second (the stadium
  // waiting, a hidden page) is no measure of drawing and is skipped.
  function createRateWatch(options) {
    const batch = (options && options.batch) || 20;
    const strikesToDrop = (options && options.strikes) || 2;
    const slowest = 1000 / ((options && options.minFps) || scene().CANVAS.minFps);
    let samples = [];
    let strikes = 0;
    let lastDrew = null;
    return {
      get strikes() { return strikes; },
      tick(now, drew) {
        if (lastDrew !== null && now - lastDrew < 1000) samples.push(now - lastDrew);
        lastDrew = drew ? now : null;
        if (samples.length < batch) return false;
        // An Ultra can miss every third refresh for several seconds and
        // still have a 33 ms median. Cap the contribution of a single hitch
        // so a cold picture alone cannot trigger the smaller canvas.
        const uneven = options && options.uneven &&
          samples.reduce((total, gap) => total + Math.min(100, gap), 0) > slowest * samples.length;
        strikes = (uneven || percentile(samples, 0.5) > slowest) ? strikes + 1 : 0;
        samples = [];
        return strikes >= strikesToDrop;
      },
      reset() { samples = []; strikes = 0; lastDrew = null; }
    };
  }

  // Locker layers can saturate an Ultra even at 720p. A sustained run of
  // slow *display* ticks during continuous play is different from a slow
  // sender, a paused game or one cold picture. Keep the phone's pace and
  // the original sheets. A fresh cast always tries 720p again.
  function createDongleWatch(options) {
    const rate = createRateWatch({ minFps: 22, strikes: 3, uneven: options && options.uneven });
    let last = null;
    function reset() { last = null; rate.reset(); }
    function frame(now, drew, plan, width) {
      if (!drew || !plan || !plan.light || plan.weak || plan.why === "asked" || width <= 960 || width > scene().CANVAS.narrow) {
        if (last !== null) reset();
        return null;
      }
      if (last !== null && now - last >= 250) reset();
      last = now;
      if (!rate.tick(now, true)) return null;
      reset();
      return { width: 960, adaptive: false, why: "slow-dongle", weak: false, light: true };
    }
    return { frame, reset };
  }

  // localStorage keys: cricket's (read only) and the game's own.
  function keys(game, pathname) {
    const core = scene();
    const names = core.storageNames(pathname);
    return { cricket: names.canvas, own: names.canvas + "-" + String(game || "game") };
  }

  function read(storage, key) {
    try { return JSON.parse((storage && storage.getItem(key)) || "null"); } catch (error) { return null; }
  }

  // What this TV settled on before: the narrower of cricket's stadium's memory and the game's own, when either is
  // this TV's (same user agent).
  function remembered(game, ua, storage, pathname) {
    const k = keys(game, pathname);
    const found = [read(storage, k.cricket), read(storage, k.own)].filter((entry) => entry && entry.ua === ua && Number(entry.width) > 0);
    if (!found.length) return null;
    return found.reduce((a, b) => (Number(b.width) < Number(a.width) ? b : a));
  }

  // `device`: {game, ua, weak, pinned, wide (default true: every game's phones allow 1920), storage, pathname}.
  function plan(device) {
    const d = device || {};
    const core = scene();
    const ua = String(d.ua || "");
    return core.canvasPlan({ ua, weak: !!d.weak, pinned: d.pinned, wide: d.wide !== false, remembered: remembered(d.game, ua, d.storage, d.pathname) });
  }

  function width(box, pixelRatio, chosen) {
    return scene().canvasWidth(box, pixelRatio, chosen && chosen.width);
  }

  // `options`: {game, ua, storage, pathname, minFps, uneven: also narrow on uneven arrivals}.
  function createPerf(options) {
    const o = options || {};
    const core = scene();
    const watch = createRateWatch({ minFps: o.minFps || core.CANVAS.minFps });
    const dongle = createDongleWatch({ uneven: !!o.uneven });
    let narrowedPlan = null;
    return {
      watch,
      // One animation frame at `now` (ms), `drew` whether it drew, on a plan and canvas `canvasWidth` wide: true once,
      // when the canvas should narrow (as cricket's stadium: `plan.adaptive && canvas.width > CANVAS.narrow`).
      frame(now, drew, chosen, canvasWidth) {
        if (narrowedPlan || !chosen) return false;
        const smaller = dongle.frame(now, drew, chosen, canvasWidth);
        if (smaller) { narrowedPlan = smaller; return true; }
        if (!chosen.adaptive || !(canvasWidth > core.CANVAS.narrow)) return false;
        if (!watch.tick(now, drew)) return false;
        narrowedPlan = { width: core.CANVAS.narrow, adaptive: false, why: "slow", weak: false };
        try { if (o.storage) o.storage.setItem(keys(o.game, o.pathname).own, JSON.stringify({ ua: String(o.ua || ""), width: core.CANVAS.narrow })); } catch (error) { /* measured again next cast */ }
        return true;
      },
      narrowed() { return narrowedPlan; },
      reset() {
        watch.reset();
        dongle.reset();
        if (narrowedPlan && narrowedPlan.light) narrowedPlan = null;
      }
    };
  }

  // `stats` as measured; `state` as cricket's warmReport takes it ({sinceOn, uploading, received, loading, missing});
  // `weak`: the TV draws its weak plan.
  function report(stats, state, weak, repeats, seconds) {
    // Both phones use fps as the light game's display loop. Between turns a
    // callback can present the same picture without repainting it. Only count
    // those measured callbacks, never loading, manual draws or a stalled loop.
    // Preserve the paint rate and the actual gaps for diagnosis.
    if (!weak && repeats > 0 && seconds > 0 && stats.frames > 0 && stats.fps > 0 && !stats.missing) {
      stats = Object.assign({}, stats, { drawFps: stats.fps, fps: Math.round((stats.fps + repeats / seconds) * 10) / 10 });
    }
    const out = scene().warmReport(stats, state || {});
    if (weak) return Object.assign(out === stats ? Object.assign({}, stats) : out, { weak: 1 });
    return out;
  }

  // A phone that opts in can wait 25 s. Keep five seconds for transport and a lost reply.
  const START = { cap: 3500, waitCap: 20000, fresh: 350, steadyFrames: 8, steadyGap: 45, steadyCap: 1200 };

  // Start optional art on the first accepted packet, even when it arrives
  // before the manifest. Keep at most one selection. Drawing never starts a
  // fetch and no late completion may replace a newer match's pictures.
  function createLocker({ fileFor, get, decode, close, came, failed }) {
    let plan = null, wear = null, request = null, picture = null, extra = null, pending = false;
    function same(a, b) {
      return a === b || !!(a && b && a.length === b.length && a.every((v, i) => v === b[i]));
    }
    function clear() {
      if (picture) close(picture);
      request = picture = extra = null;
      pending = false;
    }
    async function load(file) {
      try {
        const [art, blob] = await Promise.all([
          file.info ? get(file.info, "json", 2) : null,
          file.url ? get(file.url, "blob", 1) : null
        ]);
        if (request !== file) return;
        const next = blob ? await decode(blob, file) : null;
        if (request !== file) { if (next) close(next); return; }
        pending = false;
        picture = next;
        extra = { art, image: next && next.image };
        came(next);
      } catch (error) {
        if (request !== file) return;
        pending = false;
        failed(error);
      }
    }
    function prepare() {
      const file = wear && plan && fileFor(plan, wear);
      if (request && file && request.url === file.url && request.info === file.info) return;
      clear();
      if (!file) return;
      pending = true;
      request = Object.assign({}, file);
      load(request);
    }
    return {
      configure(value) { plan = value; prepare(); },
      select(value) {
        if (same(value, wear)) return;
        wear = value;
        prepare();
      },
      appearance(value) { return same(value, wear) ? extra : null; },
      waiting(start, now) { return pending && start !== null && now - start < START.cap; },
      release() { clear(); plan = wear = null; },
      get picture() { return picture; },
      get bytes() { return picture ? picture.width * picture.height * 4 : 0; },
      get pending() { return pending; }
    };
  }

  // Games with independent pieces keep unchanged sheets when one slot
  // changes. All selected sheets share the same opening deadline. A missing
  // or late piece uses the normal loader's fallback and release rules.
  function createLockerLayers(recipes, options) {
    const slots = {};
    for (const [key, fileFor] of Object.entries(recipes)) {
      slots[key] = createLocker(Object.assign({}, options, { fileFor }));
    }
    const all = Object.values(slots);
    return {
      configure(plan) { for (const s of all) s.configure(plan); },
      select(wear) { for (const s of all) s.select(wear); },
      release() { for (const s of all) s.release(); },
      waiting(start, now) { return all.some(s => s.waiting(start, now)); },
      get pending() { return all.some(s => s.pending); },
      get bytes() { return all.reduce((sum, s) => sum + s.bytes, 0); },
      get files() { return all.reduce((n, s) => n + (s.picture ? 1 : 0), 0); },
      picture(key) { return slots[key].picture; },
      appearance(key, wear) { return slots[key].appearance(wear); }
    };
  }

  function starting(at, wait) {
    return { at, wait, shown: null, steady: 0, last: null, freshAt: null, told: false };
  }

  function opening(s, t, drawn, drew, stale) {
    const since = t - s.at;
    // A backlog can draw at full speed while the phone is seconds ahead.
    // Count only new, current pictures. A slower dongle may settle at 15 fps.
    const current = drawn && drew && (!s.wait || stale <= START.fresh);
    if (current) {
      // Start timing again after a stall, even if the next packet is on time.
      const gap = s.last === null ? Infinity : t - s.last;
      if (gap > START.fresh) s.freshAt = t;
      s.steady = gap <= START.steadyGap ? s.steady + 1 : 0;
      s.last = t;
    } else if (drew) {
      s.freshAt = s.last = null;
      s.steady = 0;
    }
    const steady = s.steady >= START.steadyFrames;
    const expired = since >= (s.wait ? START.waitCap : START.cap);
    const settled = s.wait ? current && t - s.freshAt >= START.steadyCap : s.shown !== null && since - s.shown >= START.steadyCap;
    return { steady, settled, expired };
  }

  // On resume some webviews drop the callback that was queued before sleep.
  // Rearm only on a valid packet for the currently running match. A fresh
  // callback must still earn its own steady draws before play can start.
  function recoverLoop(now, lastTick, matchAt, starting, stop, start) {
    if (now - Math.max(lastTick || 0, matchAt || 0) < 750) return;
    if (starting) {
      starting.last = null;
      starting.previous = null;
      starting.steady = 0;
    }
    stop();
    start();
  }

  // Live play almost always appends at the tail. A corrected frame can
  // replace any stamp, and changing its picture alone keeps the existing
  // score. Search backwards from the newest packet (normally 0-3 steps).
  function createFrameWindow(keepMs) {
    const frames = [], huds = [];
    function index(list, stamp) {
      let i = list.length - 1;
      while (i >= 0 && Number(list[i].s) > stamp) i--;
      return i;
    }
    function put(list, item) {
      const i = index(list, item.s);
      if (i >= 0 && list[i].s === item.s) list[i] = item;
      else if (i + 1 === list.length) list.push(item);
      else list.splice(i + 1, 0, item);
    }
    return {
      frames,
      add(frame, hud) {
        put(frames, frame);
        if (hud) put(huds, { s: frame.s, h: hud });
        const from = frames[frames.length - 1].s - keepMs;
        while (frames.length && frames[0].s < from) frames.shift();
        // A scoreboard change can outlive the frame that brought it.
        while (huds.length > 1 && huds[1].s < from) huds.shift();
      },
      at(stamp) { return index(frames, stamp); },
      hud(stamp) { return huds.length ? huds[Math.max(0, index(huds, stamp))].h : null; },
      reset() { frames.length = huds.length = 0; }
    };
  }

  // The four frame-stream games share one network clock. Keep the full tail
  // through congestion. Retire it early only after twelve individually timed,
  // synced arrivals with a narrow spread. Draining a queue in a burst, a
  // redraw of the same instant or a stalled TV cannot qualify as recovery.
  function createDelay(bounds) {
    const samples = [];
    let lastStamp, lastArrival, low, high, run, congested, sorted;
    function reset() {
      samples.length = run = 0;
      lastStamp = lastArrival = sorted = null;
      congested = false;
    }
    reset();
    return {
      reset,
      add(stamp, local, lag, synced, stalled) {
        const sentGap = stamp - lastStamp, gap = local - lastArrival;
        lastStamp = stamp;
        lastArrival = local;
        if (stalled) { run = 0; return; }
        samples.push(lag);
        if (samples.length > bounds.window) samples.shift();
        sorted = null;
        if (lag >= bounds.start) congested = true;
        if (!synced || !(lag >= 0 && lag <= 60) || sentGap < 10 || sentGap > 85 || gap < 10 || gap > 85) {
          run = 0;
          return;
        }
        if (!run || lag < high - 18 || lag > low + 18) {
          low = high = lag;
          run = 1;
        } else {
          low = Math.min(low, lag);
          high = Math.max(high, lag);
          run++;
        }
        if (congested && run >= 12) {
          samples.splice(0, samples.length - 12);
          congested = false;
        }
      },
      target(frameGap, fast) {
        if (samples.length < 8) return bounds.start;
        // The display clock normally queries twice per packet. Sort once.
        if (!sorted) sorted = samples.slice().sort((a, b) => a - b);
        const tail = sorted[Math.floor(sorted.length * 0.9)];
        if (fast && sorted.length >= 20 && frameGap > 0 && frameGap <= 52 &&
            tail <= 50 && tail >= 0 && tail - sorted[Math.floor(sorted.length * 0.1)] <= 18) {
          // Fast play still has the same jitter and warmup checks. Preserve
          // the half-frame reserve for games without their own timing.
          return Math.max(bounds.fastMinimum || 50, tail + frameGap * (bounds.fastFrames || 0.5) + bounds.margin);
        }
        return Math.max(bounds.least, Math.min(bounds.most, tail + (frameGap || 33) + bounds.margin));
      },
      settle(delay, target, dt) {
        const ms = Math.max(0, Math.min(100, Number.isFinite(dt) ? dt : 33));
        if (target > delay) return Math.min(target, delay + bounds.up * ms / 1000);
        // Up to 1.33 extra ms per 60 Hz draw while recovering. Resume the
        // original gentle descent near normal or if arrivals turn uneven.
        const down = run >= 12 && delay > bounds.start ? 2 * bounds.down : bounds.down;
        return Math.max(target, delay - down * ms / 1000);
      }
    };
  }

  return { createDelay, createFrameWindow, recoverLoop, plan, width, createPerf, report, remembered, keys, starting, opening, createLocker, createLockerLayers };
});
