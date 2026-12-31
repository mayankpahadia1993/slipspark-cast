(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadeBoxingCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // Boxing on the TV (receiver 146, Dec 19 2026; docs/design/BOXING.md "The TV", docs/design/BOXING_SCENE.md). The phone
  // sends each moment of its round as the scene's drawing operations (iOS BoxingWire, Android core BoxingWire, from
  // BoxingArt.scene for a 16:9 screen) and the HUD's facts, and the TV draws them with its own copies of the plates and
  // of every sheet's frames (CastReceiver/boxing/, made by scripts/boxing/cast/export-receiver-art.sh). This file is
  // the part that needs no page: decoding, the clock, the painter (the twin of iOS BoxingPainter: the same picture from
  // the same operations), what the HUD says, and what a TV may hold decoded. receiver-boxing.js is the page.
  //
  // Numbers are whole on the wire: plate pixels in tenths, alphas, flashes, fades and progress in thousandths, scales
  // and angles in ten-thousandths, times in milliseconds.
  //
  //   ["P", plate]                                                     the plate
  //   ["p" | "f" | "g", sheet, frame, x, y, scale, alpha, turn, mirrored, flash, {name: value, ...}]
  //                                                                    a person, his fist at the lens, a glove of the
  //                                                                    player's; left off the end: alpha 1000, turn 0,
  //                                                                    not mirrored, flash 0. Whatever else a sprite
  //                                                                    has comes by name in a last object, only when it
  //                                                                    is not plain (SPRITE_FIELDS: `fade`, a glove's
  //                                                                    forearm fading out toward the player, in
  //                                                                    thousandths). A name this receiver does not know
  //                                                                    is skipped; a missing one is plain: a field can
  //                                                                    come or go with the phones' scene and nothing
  //                                                                    else on the wire moves (the core's pass 2 `long`
  //                                                                    went and its pass 3 `fade` came this way).
  //   ["t", x0, y0, x1, y1, width, alpha]                              a trail
  //   ["b", kind, seed, x, y, age, count, power, angle]                a burst: s sparks, w sweat, f flash, k streak
  //   ["r", x, y, radius, progress, alpha]                             the ring on a mitt
  //   ["e", alpha], ["l", alpha], ["d", alpha]                         the red edge, the light, the dark, over the screen
  //
  // A letter this file does not know (a newer phone's) is skipped, never fatal: the rest of the frame is drawn.
  const VERSION = 1;
  const LETTERS = "Ppfgtbreld";
  // A sprite's named fields this receiver draws: how each is read off the wire and what it is when it is not sent. The
  // one place a field is added or taken away here (with paintSprite); the `ready` tells the phone these names.
  const SPRITE_FIELDS = {
    fade: { plain: 0, read: (value) => Math.max(0, Math.min(1, Number(value) / 1000)) },
  };
  // The HUD is laid out on this stage and scaled to the TV.
  const STAGE = { width: 1280, height: 720 };
  // The dark behind everything, and over it when the picture dims (BoxingPainter: 0.02, 0.03, 0.06).
  const DARK = "rgb(5,8,15)";
  // Frames further apart than this are never blended (a pause, a frame lost).
  const MAX_BLEND_GAP = 160;
  // A steady synced stream can use the newest real picture between arrivals.
  // Leave a small interpolation margin, not a whole extra frame of glove travel.
  // A cold, slow or jittery connection retains the normal playout delay.
  const DELAY = { start: 100, least: 60, most: 220, margin: 12, window: 60, up: 120, down: 40, warmup: 500, fastMinimum: 30, fastFrames: 0.15,
    // The owner's own TV (Dec 29 2026, "still not realtime"): arrivals 15 to 50 ms after they are sent held a whole frame
    // back. 0.3 of one is about 23 ms nearer the fist, and no less even than an even connection already was.
    uneven: { tail: 80, spread: 60, frames: 0.3 } };
  // A short word is said for this long, coming in and lifting as it goes (the phone's own is a little shorter).
  const WORD_SECONDS = 0.8;

  // Where the words go on the stage (the phones' BoxingWords, on this HUD's own bars; the owner, Dec 25 2026: "Move the big
  // words off the rival and your gloves, and show one instruction at a time"): [x, y, width, height]. One word at a time,
  // beside him under the bars, where neither he nor the player's hands ever come; Shadow Boxing's chips on the other side;
  // the count and a knockout in the middle, over whoever lies on the canvas.
  const PLACES = { say: { bag: [957, 124, 269, 110], fight: [914, 100, 312, 110], shadow: [957, 124, 269, 110] }, chips: [52, 96, 271, 132], middle: [390, 96, 500, 314], end: [272, 100, 736, 180] };
  // The biggest each kind is written there; and an instruction's plate round it, both sides together.
  const MOST = { tell: 74, gap: 68, counter: 68, go: 88, ready: 58, over: 70, end: 154, word: 60, small: 44, hint: 50, why: 23, rule: 33 };
  const PLATE = 34, ARROW = 0.95;
  // A chip asked for now is so wide, the others with the gap before them, and the row with the name under it so high.
  const CHIP = { now: 100, step: 83, high: 132 };
  // How wide words are for their size, in a heavy round face (the phones' BoxingWords.wide), and the size that fits.
  const wideOf = (words) => [...String(words)].reduce((sum, letter) => sum + (letter === "I" ? 0.36 : " .!".includes(letter) ? 0.34 : "MW".includes(letter) ? 1.02 : 0.76), 0);
  const fit = (words, most, wide, beside) => Math.floor(Math.min(most, wide / Math.max(0.5, wideOf(words) + (beside || 0))));

  const tenth = (v) => Number(v) / 10;
  const milli = (v) => Number(v) / 1000;
  const fine = (v) => Number(v) / 10000;
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
  const finite = (values) => values.every((v) => Number.isFinite(v));

  // MARK: Decoding

  const BURSTS = { s: "sparks", w: "sweat", f: "flash", k: "streak" };

  // A wire op as drawing values (plate pixels, radians, 0 to 1 alphas), or null for one this file cannot draw.
  function decodeOp(op) {
    if (!Array.isArray(op) || typeof op[0] !== "string") return null;
    switch (op[0]) {
      case "P": return typeof op[1] === "string" ? { kind: "P", plate: op[1] } : null;
      case "p": case "f": case "g": {
        // The named fields are the last element when it is an object; the plain ones are whatever numbers come before it.
        const last = op[op.length - 1], more = last && typeof last === "object" && !Array.isArray(last) ? last : null;
        const count = more ? op.length - 1 : op.length;
        const sprite = { kind: op[0], sheet: String(op[1]), frame: op[2] | 0, x: tenth(op[3]), y: tenth(op[4]), scale: fine(op[5]),
          alpha: count > 6 ? milli(op[6]) : 1, turn: count > 7 ? fine(op[7]) : 0, mirrored: count > 8 && op[8] === 1,
          flash: count > 9 ? milli(op[9]) : 0 };
        const numbers = [sprite.x, sprite.y, sprite.scale, sprite.alpha, sprite.turn, sprite.flash];
        for (const name of Object.keys(SPRITE_FIELDS)) {
          const field = SPRITE_FIELDS[name];
          sprite[name] = more && name in more ? field.read(more[name]) : field.plain;
          numbers.push(sprite[name]);
        }
        return typeof op[1] === "string" && finite(numbers) && sprite.frame >= 0 ? sprite : null;
      }
      case "t": {
        const trail = { kind: "t", x0: tenth(op[1]), y0: tenth(op[2]), x1: tenth(op[3]), y1: tenth(op[4]), width: tenth(op[5]), alpha: milli(op[6]) };
        return finite([trail.x0, trail.y0, trail.x1, trail.y1, trail.width, trail.alpha]) ? trail : null;
      }
      case "b": {
        if (!BURSTS[op[1]]) return null;
        const burst = { kind: "b", burst: BURSTS[op[1]], seed: Number(op[2]) >>> 0, x: tenth(op[3]), y: tenth(op[4]), age: milli(op[5]),
          count: Math.max(0, Math.min(64, op[6] | 0)), power: tenth(op[7]), angle: op.length > 8 ? fine(op[8]) : 0 };
        return finite([burst.x, burst.y, burst.age, burst.power, burst.angle]) ? burst : null;
      }
      case "r": {
        const ring = { kind: "r", x: tenth(op[1]), y: tenth(op[2]), radius: tenth(op[3]), progress: milli(op[4]), alpha: milli(op[5]) };
        return finite([ring.x, ring.y, ring.radius, ring.progress, ring.alpha]) ? ring : null;
      }
      case "e": case "l": case "d": return Number.isFinite(Number(op[1])) ? { kind: op[0], alpha: milli(op[1]) } : null;
    }
    return null;
  }

  // A frame message as the painter takes it; null when it is no frame (no clock, no crop, no operations). `skipped`
  // counts the operations it could not read.
  function decodeFrame(message) {
    if (!message || typeof message !== "object" || !Number.isFinite(Number(message.s)) || !Array.isArray(message.o)) return null;
    const r = Array.isArray(message.r) ? message.r.map(Number) : [], k = Array.isArray(message.k) ? message.k.map(Number) : [];
    if (r.length < 4 || !finite(r.slice(0, 4)) || !(r[2] > 0) || !(r[3] > 0)) return null;
    const crop = { x: tenth(r[0]), y: tenth(r[1]), width: tenth(r[2]), height: tenth(r[3]) };
    const camera = k.length >= 6 && finite(k.slice(0, 6)) && k[2] > 0
      ? { x: tenth(k[0]), y: tenth(k[1]), zoom: fine(k[2]), tip: fine(k[3]), aboutX: tenth(k[4]), aboutY: tenth(k[5]) }
      : { x: 0, y: 0, zoom: 1, tip: 0, aboutX: crop.x + crop.width / 2, aboutY: crop.y + crop.height / 2 };
    const ops = [];
    let skipped = 0;
    const gear = message.gear === "ember" ? "#F2653B" : message.gear === "tide" ? "#18BFA8" : null;
    for (const raw of message.o) {
      const op = decodeOp(raw);
      if (!op) { skipped += 1; continue; }
      if (op.kind === "g" && gear) op.gear = gear;
      ops.push(op);
    }
    const point = (value, count) => (Array.isArray(value) && value.length >= count && finite(value.slice(0, count).map(Number)) ? value.slice(0, count).map(tenth) : null);
    return { n: Number(message.n) || 0, s: Number(message.s), c: Number.isFinite(Number(message.c)) ? Number(message.c) : 0, crop, camera, ops, skipped,
      head: point(message.hd, 3), mitt: point(message.mt, 2), hud: message.h && typeof message.h === "object" ? message.h : null };
  }

  // MARK: Between two frames

  // What must be equal for two operations to be the same thing a moment apart, and so blend number by number.
  // (A glove's ghost, fainter, is never the glove itself: as it changes picture on its way out they are of one frame.)
  function opShape(op) {
    if (op.kind === "p" || op.kind === "f" || op.kind === "g") return op.kind + op.sheet + "/" + op.frame + "/" + (op.mirrored ? 1 : 0) + (op.kind === "g" && op.alpha < 1 ? "/ghost" : "");
    if (op.kind === "b") return "b" + op.burst + op.seed + "/" + op.count;
    if (op.kind === "P") return "P" + op.plate;
    return op.kind;
  }

  // Two frames' heads further apart than this share of the picture's height are two places, not one man moving.
  const CUT = 0.12;
  const mix = (a, b, u) => a + (b - a) * u;
  function blendOp(a, b, u) {
    const out = Object.assign({}, a);
    for (const key of Object.keys(a)) {
      if (typeof a[key] === "number" && typeof b[key] === "number" && key !== "frame" && key !== "seed" && key !== "count") out[key] = mix(a[key], b[key], u);
    }
    return out;
  }

  // The picture between two frames (`u` from 0, the earlier, to 1): the camera, and every operation of the earlier
  // frame that is the same thing in the later one (the same person's picture, the same glove, the same burst), number
  // by number. What the later frame has no more is drawn as the earlier frame has it; what only the later one has
  // waits for its own moment. The list and its order are the earlier frame's.
  function blendFrames(a, b, u) {
    if (!b || !(u > 0)) return a;
    const later = new Map();
    for (const op of b.ops) { const shape = opShape(op); if (later.has(shape)) later.get(shape).push(op); else later.set(shape, [op]); }
    const out = Object.assign({}, a, { c: mix(a.c, b.c, u), camera: blendOp(a.camera, b.camera, u) });
    // Several of one shape in a frame (a glove going out and the ghosts drawn under it, older first) pair off from the
    // last: the glove with the glove, the nearest ghost with the nearest, and a ghost that has just come or gone with none.
    out.ops = new Array(a.ops.length);
    for (let i = a.ops.length - 1; i >= 0; i -= 1) {
      const op = a.ops[i], same = later.get(opShape(op)), partner = same && same.pop();
      out.ops[i] = partner ? blendOp(op, partner, u) : op;
    }
    if (a.head && b.head) {
      out.head = a.head.map((v, i) => mix(v, b.head[i], u));
      // A person whose picture changes on the way (seven to fourteen of them a punch) has no partner, but his head is on
      // the same way in both frames (BoxingArt `carried`): the picture he is in goes with it, so he glides between two
      // pictures as he does within one. A long way is a cut (to the canvas and back): there he stands until it comes.
      const dx = b.head[0] - a.head[0], dy = b.head[1] - a.head[1];
      if (Math.hypot(dx, dy) < a.crop.height * CUT) {
        out.ops = out.ops.map((op, i) => (op.kind === "p" && op === a.ops[i] ? Object.assign({}, op, { x: op.x + dx * u, y: op.y + dy * u }) : op));
      }
    }
    if (a.mitt && b.mitt) out.mitt = a.mitt.map((v, i) => mix(v, b.mitt[i], u));
    return out;
  }

  function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((x, y) => x - y);
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  // Frames on the phone's clock, shown `delay` behind it (pickleball's playout, for this game's frames). `add(frame,
  // local)` as each decoded frame arrives (local: the TV's performance.now()); `at(local)` the frame to draw now, the
  // HUD's facts that go with it and the session's clock at that moment. Before the phone's `sync`, the first frame's
  // arrival stands in for the clocks' offset.
  function createPlayout(options) {
    const keepMs = (options && options.keepMs) || 2000;
    const tv = root.RallycadeTVGame || require("./receiver-tv-game.js");
    const timing = tv.createDelay(DELAY);
    const queue = tv.createFrameWindow(keepMs), frames = queue.frames;
    let offset = null, provisional = null, delay = DELAY.start;
    let lateCount = 0, received = 0, firstLocal = null;
    function phoneTime(local) {
      const o = offset !== null ? offset : provisional;
      return o === null ? null : local - o;
    }
    return {
      get delay() { return delay; },
      get synced() { return offset !== null; },
      get frames() { return frames; },
      get counts() { return { received, late: lateCount }; },
      setOffset(value) {
        if (!Number.isFinite(Number(value))) return;
        // Before the clocks meet, trips are relative to the first packet.
        // Count only measured trips toward the shorter buffer.
        if (offset === null && provisional !== null) timing.reset();
        offset = Number(value);
      },
      setDelay(value) { delay = value; },
      phoneTime,
      // `stalled`: handled after the TV's own page had stalled (its lateness is the TV's, not the trip's).
      add(frame, local, stalled) {
        if (!frame) return false;
        received += 1;
        if (offset === null && provisional === null) provisional = local - frame.s;
        if (firstLocal === null) firstLocal = local;
        const arrived = phoneTime(local);
        if (arrived !== null && local - firstLocal >= DELAY.warmup) {
          const lateness = arrived - frame.s;
          timing.add(frame.s, local, lateness, offset !== null, stalled);
          if (!stalled && lateness > delay) lateCount += 1;
        }
        queue.add(frame, frame.hud);
        return true;
      },
      target(frameGap) { return timing.target(frameGap, offset !== null); },
      settle(target, dt) { delay = timing.settle(delay, target, dt); return delay; },
      forgetLateness() { delay = DELAY.start; timing.reset(); lateCount = 0; firstLocal = null; },
      // Ms until the picture reaches the phone's moment `at` (pickleball's playout.until), for the round's sound on the TV.
      until(moment, local) {
        const now = phoneTime(local);
        return now === null || !Number.isFinite(moment) ? null : moment + delay - now;
      },
      at(local) {
        const now = phoneTime(local);
        if (now === null || !frames.length) return null;
        const t = now - delay;
        const index = queue.at(t);
        const a = frames[Math.max(0, index)];
        const b = index >= 0 ? frames[index + 1] : null;
        let u = 0;
        if (b && b.s - a.s <= MAX_BLEND_GAP) u = clamp((t - a.s) / (b.s - a.s), 0, 1);
        const hud = queue.hud(Math.max(t, a.s));
        const shown = index >= 0 ? (b ? t : a.s) : a.s;
        return { moment: t, first: a, next: b, u, frame: blendFrames(a, b, u), hud, stale: now - shown, ahead: frames.length - index - 1 };
      },
      reset() { queue.reset(); offset = null; provisional = null; delay = DELAY.start; timing.reset(); lateCount = 0; received = 0; firstLocal = null; }
    };
  }

  // MARK: Particles (BoxingArt.particles, BoxingMath.noise)

  // A number from 0 to 1 (never 1) made of a seed and a count: murmur3's last step, in 32-bit sums.
  function noise(seed, index) {
    let x = ((seed >>> 0) + Math.imul(index | 0, 0x9E3779B9)) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x85EBCA6B) >>> 0;
    x ^= x >>> 13;
    x = Math.imul(x, 0xC2B2AE35) >>> 0;
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  }

  // One particle of a burst at its age: where it is from the burst's own place, how big, how faint, which way.
  function particles(burst) {
    const out = [];
    for (let i = 0; i < burst.count; i += 1) {
      const a = noise(burst.seed, i * 3), b = noise(burst.seed, i * 3 + 1), c = noise(burst.seed, i * 3 + 2);
      if (burst.burst === "sparks") {
        const angle = burst.angle + (a - 0.5) * 2 * Math.PI * (i % 3 === 0 ? 1 : 0.45), life = 0.22 + 0.2 * b;
        const u = clamp(burst.age / life, 0, 1), far = burst.power * (0.35 + 0.65 * c) * (1 - (1 - u) * (1 - u));
        out.push({ dx: Math.cos(angle) * far, dy: Math.sin(angle) * far, size: burst.power * 0.09 * (1 - u), alpha: 1 - u, angle });
      } else if (burst.burst === "sweat") {
        const angle = burst.angle + (a - 0.5) * 1.5, life = 0.45 + 0.25 * b, u = clamp(burst.age / life, 0, 1), speed = burst.power * (0.5 + 0.8 * c);
        out.push({ dx: Math.cos(angle) * speed * burst.age, dy: Math.sin(angle) * speed * burst.age + 1500 * burst.age * burst.age, size: 5 + 7 * b, alpha: (1 - u) * 0.8, angle });
      } else if (burst.burst === "streak") {
        out.push({ dx: (a - 0.5) * burst.power * 2.4, dy: (b - 0.5) * burst.power * 0.3, size: burst.power * (0.5 + c), alpha: 0.16 * Math.sin(Math.PI * clamp(burst.age / 0.15, 0, 1)), angle: burst.angle });
      } else {
        const u = clamp(burst.age / 0.16, 0, 1);
        out.push({ dx: 0, dy: 0, size: burst.power * (0.5 + 1.1 * u), alpha: (1 - u) * (1 - u), angle: 0 });
      }
    }
    return out;
  }

  // MARK: The painter (iOS BoxingPainter)

  // Where a plate's point is on a screen: the crop fills the screen, then the camera (BoxingScene.onScreen).
  function onScreen(point, frame, width, height) {
    const crop = frame.crop, camera = frame.camera, fill = Math.max(width / crop.width, height / crop.height);
    const c = Math.cos(camera.tip), s = Math.sin(camera.tip), dx = point[0] - camera.aboutX, dy = point[1] - camera.aboutY;
    const x = camera.aboutX + (dx * c - dy * s) * camera.zoom + camera.x, y = camera.aboutY + (dx * s + dy * c) * camera.zoom + camera.y;
    return [width / 2 + (x - (crop.x + crop.width / 2)) * fill, height / 2 + (y - (crop.y + crop.height / 2)) * fill];
  }

  const rgba = (r, g, b, a) => "rgba(" + Math.round(r * 255) + "," + Math.round(g * 255) + "," + Math.round(b * 255) + "," + clamp(a, 0, 1).toFixed(4) + ")";

  // A layer (a faded glove's own scratch canvas) is never asked for larger than this many pixels: the glove is then
  // drawn without its fade. A glove going out on a 1920 canvas wants about 0.8 million.
  const LAYER_MOST = 1.6e6;

  // A sheet's frame with its anchor on (x, y): `art` is {image, trim: [x, y, w, h] in the frame's cell, anchor: [x, y],
  // and for a glove fist: [x, y, radius] and root: [x, y]}; `unit` is how many canvas pixels a plate pixel is under the
  // camera. `flash` whitens it: itself again, added to itself. `fade` over 0 fades a glove's forearm to nothing toward
  // its root (docs/design/BOXING_SCENE.md "A sprite", iOS BoxingPainter.sprite): the frame and its flash are drawn in a
  // layer of their own (`layer(width, height)` gives a cleared scratch canvas at least that big: {canvas, ctx}), of which
  // only what a gradient along the line from the fist to the root lets through is kept (all of it up to `1 - fade` of
  // the way, none at the root), and the layer is drawn with the sprite's alpha. With no layer to be had, the frame is
  // drawn without its fade.
  function paintSprite(ctx, sprite, art, unit, layer) {
    if (!(sprite.alpha > 0.004)) return;
    const trim = art.trim, anchor = art.anchor, alpha = clamp(sprite.alpha, 0, 1);
    ctx.save();
    ctx.translate(sprite.x, sprite.y);
    if (sprite.turn) ctx.rotate(sprite.turn);
    ctx.scale(sprite.mirrored ? -sprite.scale : sprite.scale, sprite.scale);
    ctx.translate(-anchor[0], -anchor[1]);
    const twice = (c, a) => {
      c.globalAlpha = a;
      c.drawImage(art.image, trim[0], trim[1], trim[2], trim[3]);
      if (sprite.flash > 0.01) {
        c.globalCompositeOperation = "lighter";
        c.globalAlpha = clamp(a * sprite.flash, 0, 1);
        c.drawImage(art.image, trim[0], trim[1], trim[2], trim[3]);
        c.globalCompositeOperation = "source-over";
      }
    };
    const fist = art.fist, root = art.root, far = fist && root ? Math.hypot(root[0] - fist[0], root[1] - fist[1]) : 0;
    // Canvas pixels a sheet pixel, and the layer the frame needs at that size (a pixel to spare all round).
    const k = sprite.scale * (unit > 0 ? unit : 1), wide = Math.ceil(trim[2] * k) + 2, high = Math.ceil(trim[3] * k) + 2;
    const fade = sprite.fade > 0.001 && far > 1;
    const tint = sprite.gear && fist && fist[2] > 0;
    const own = (fade || tint) && typeof layer === "function" && wide * high <= LAYER_MOST ? layer(wide, high) : null;
    if (own && own.ctx && own.canvas) {
      const c = own.ctx, share = 1 - Math.min(1, sprite.fade);
      c.setTransform(k, 0, 0, k, 1 - trim[0] * k, 1 - trim[1] * k);
      c.globalCompositeOperation = "source-over";
      twice(c, 1);
      // Limit the finish to the glove on its own layer. The arm, opponent and stage keep their colors.
      if (tint) {
        c.globalCompositeOperation = "source-atop";
        c.globalAlpha = 0.65;
        c.fillStyle = sprite.gear;
        c.beginPath();
        c.arc(fist[0], fist[1], fist[2] * 1.1, 0, 2 * Math.PI);
        c.fill();
        c.globalCompositeOperation = "source-over";
      }
      if (fade) {
        const gradient = c.createLinearGradient(fist[0] + (root[0] - fist[0]) * share, fist[1] + (root[1] - fist[1]) * share, root[0], root[1]);
        gradient.addColorStop(0, "rgba(0,0,0,1)");
        gradient.addColorStop(1, "rgba(0,0,0,0)");
        c.globalCompositeOperation = "destination-in";
        c.globalAlpha = 1;
        c.fillStyle = gradient;
        c.fillRect(trim[0] - 2 / k, trim[1] - 2 / k, trim[2] + 4 / k, trim[3] + 4 / k);
        c.globalCompositeOperation = "source-over";
      }
      ctx.globalAlpha = alpha;
      ctx.drawImage(own.canvas, 0, 0, wide, high, trim[0] - 1 / k, trim[1] - 1 / k, wide / k, high / k);
    } else twice(ctx, alpha);
    ctx.restore();
  }

  function paintBurst(ctx, burst) {
    ctx.save();
    ctx.translate(burst.x, burst.y);
    ctx.lineCap = "round";
    for (const p of particles(burst)) {
      if (!(p.alpha > 0.01)) continue;
      if (burst.burst === "sparks") {
        ctx.strokeStyle = rgba(1, 0.93, 0.7, p.alpha);
        ctx.lineWidth = Math.max(2, p.size * 0.45);
        ctx.beginPath();
        ctx.moveTo(p.dx, p.dy);
        ctx.lineTo(p.dx - Math.cos(p.angle) * p.size * 2.6, p.dy - Math.sin(p.angle) * p.size * 2.6);
        ctx.stroke();
      } else if (burst.burst === "sweat") {
        ctx.fillStyle = rgba(0.86, 0.93, 1, p.alpha);
        ctx.beginPath();
        ctx.ellipse(p.dx, p.dy + p.size * 0.25, p.size / 2, p.size * 0.75, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (burst.burst === "streak") {
        ctx.strokeStyle = rgba(1, 1, 1, p.alpha);
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(p.dx, p.dy - p.size / 2);
        ctx.lineTo(p.dx, p.dy + p.size / 2);
        ctx.stroke();
      } else {
        const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(0.01, p.size));
        gradient.addColorStop(0, rgba(1, 1, 1, 1));
        gradient.addColorStop(0.4, rgba(1, 0.96, 0.82, 0.6));
        gradient.addColorStop(1, rgba(1, 0.9, 0.6, 0));
        ctx.globalAlpha = clamp(p.alpha, 0, 1);
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  // Paints a decoded frame into `ctx`, a canvas `width` by `height` pixels (its transform is set here). `pictures`:
  // `plate(name)` answers {image, size: [width, height] in plate pixels} or null; `sprite(sheet, frame)` answers
  // {image, trim, anchor} or null while it has no picture for it. Draws nothing the frame does not say and keeps
  // nothing: the same frame is the same picture. Returns what it could not draw: {plate, sprites: [[sheet, frame]...]}.
  function paint(ctx, frame, width, height, pictures) {
    const missing = { plate: false, sprites: [] };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = DARK;
    ctx.fillRect(0, 0, width, height);
    const crop = frame.crop, camera = frame.camera, fill = Math.max(width / crop.width, height / crop.height);
    ctx.save();
    // The crop fills the screen; then the camera: turned and grown about its point, and moved.
    ctx.translate(width / 2, height / 2);
    ctx.scale(fill, fill);
    ctx.translate(-(crop.x + crop.width / 2) + camera.x, -(crop.y + crop.height / 2) + camera.y);
    ctx.translate(camera.aboutX, camera.aboutY);
    if (camera.tip) ctx.rotate(camera.tip);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.aboutX, -camera.aboutY);
    let screen = false;
    const overScreen = () => { if (!screen) { ctx.restore(); screen = true; } };
    for (const op of frame.ops) {
      switch (op.kind) {
        case "P": {
          const plate = pictures.plate(op.plate);
          if (plate && plate.image) ctx.drawImage(plate.image, 0, 0, plate.size[0], plate.size[1]);
          else missing.plate = true;
          break;
        }
        case "p": case "f": case "g": {
          const art = pictures.sprite(op.sheet, op.frame);
          if (art && art.image) paintSprite(ctx, op, art, fill * camera.zoom, pictures.layer);
          else if (op.alpha > 0.004) missing.sprites.push([op.sheet, op.frame, op.kind]);
          break;
        }
        case "t":
          ctx.save();
          ctx.lineCap = "round";
          for (const [wide, share] of [[1, 0.4], [0.55, 0.7]]) {
            ctx.strokeStyle = rgba(0.75, 0.85, 1, op.alpha * share);
            ctx.lineWidth = Math.max(0.01, op.width * wide);
            ctx.beginPath();
            ctx.moveTo(op.x0, op.y0);
            ctx.lineTo(op.x1, op.y1);
            ctx.stroke();
          }
          ctx.restore();
          break;
        case "b": paintBurst(ctx, op); break;
        case "r":
          ctx.save();
          ctx.strokeStyle = rgba(0.78, 1, 0.3, op.alpha * 0.95);
          ctx.lineWidth = Math.max(6, op.radius * 0.07);
          ctx.beginPath();
          ctx.arc(op.x, op.y, Math.max(0, op.radius), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          break;
        case "e": {
          overScreen();
          const far = Math.sqrt(width * width + height * height) / 2;
          const gradient = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, far);
          gradient.addColorStop(0.45, rgba(0.8, 0, 0, 0));
          gradient.addColorStop(0.75, rgba(0.8, 0.02, 0.02, 0.35));
          gradient.addColorStop(1, rgba(0.7, 0, 0, 0.95));
          ctx.globalAlpha = clamp(op.alpha, 0, 1);
          ctx.fillStyle = gradient;
          ctx.fillRect(0, 0, width, height);
          ctx.globalAlpha = 1;
          break;
        }
        case "l":
          overScreen();
          ctx.fillStyle = rgba(1, 1, 1, op.alpha);
          ctx.fillRect(0, 0, width, height);
          break;
        case "d":
          overScreen();
          ctx.globalAlpha = clamp(op.alpha, 0, 1);
          ctx.fillStyle = DARK;
          ctx.fillRect(0, 0, width, height);
          ctx.globalAlpha = 1;
          break;
      }
    }
    overScreen();
    return missing;
  }

  // A plate at rest under a card: the crop a 16:9 screen shows, dimmed.
  function stillFrame(plate, crop, dim) {
    return { n: 0, s: 0, c: 0, crop, camera: { x: 0, y: 0, zoom: 1, tip: 0, aboutX: crop.x + crop.width / 2, aboutY: crop.y + crop.height / 2 },
      ops: [{ kind: "P", plate }, { kind: "d", alpha: dim }], skipped: 0, head: null, mitt: null, hud: null };
  }

  // MARK: The HUD's words

  const TONES = { lime: "#d6ff38", white: "#ffffff", grey: "#c7c7c7", faint: "rgba(255,255,255,.55)", gold: "#ffb829", red: "#ff5c52" };
  const clockText = (seconds) => { const s = Math.max(0, Math.floor(Number(seconds) || 0)); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); };
  const text = (value, most) => (value == null ? "" : String(value)).slice(0, most || 40);
  const whole = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

  function boxerView(values, name) {
    const v = Array.isArray(values) ? values : [1000, 0, 0];
    return { name, health: clamp(Number(v[0]) / 1000, 0, 1), knockdowns: whole(v[1]), down: (v[2] & 1) === 1, dazed: (v[2] & 2) === 2 };
  }

  // What a session's HUD says that never changes (the view message's `match`).
  function matchWords(match, mode) {
    const m = match && typeof match === "object" ? match : {};
    const names = Array.isArray(m.names) ? m.names : [];
    const labels = Array.isArray(m.labels) ? m.labels : [];
    return { mode: mode === "shadow" || mode === "bag" ? mode : "fight", player: text(names[0] || "YOU", 16), rival: text(names[1] || "RIVAL", 16), level: text(m.level, 24), title: text(m.title, 24),
      pips: clamp(whole(m.pips), 0, 3), touch: m.touch === 1,
      labels: { calories: text(labels[0] || "KCAL EST.", 16), punches: text(labels[1] || "PUNCHES", 16), streak: text(labels[2] || "STREAK", 16), burnout: text(labels[3] || "BURNOUT", 16) } };
  }

  // What the HUD shows at the session's clock `c` (ms) from the phone's facts `h`, the session's words and the frame
  // drawn (his head and the mitt, for a word's place on a screen of `width` by `height`). Null with no facts.
  function hudView(h, words, c, frame, width, height) {
    if (!h || typeof h !== "object") return null;
    const w = words || matchWords(null, "fight"), fight = w.mode === "fight";
    const phase = text(h.ph, 12), under = text(h.un || h.ph, 12);
    const view = { mode: w.mode, phase, under, round: whole(h.rd), rounds: whole(h.of), seconds: whole(h.ck), clock: clockText(h.ck), lastTen: h.lt === 1, pips: w.pips,
      dim: phase === "paused" || phase === "notSeen" || under === "rest" };
    if (fight) {
      view.player = boxerView(h.p, w.player);
      view.rival = boxerView(h.r, w.rival);
    } else if (w.mode === "bag") {
      view.punches = whole(h.pu);
    } else {
      view.streak = whole(h.sk); view.multiplier = Math.max(1, whole(h.mx)); view.score = whole(h.sc); view.punches = whole(h.pu); view.calories = whole(h.kc);
      view.labels = w.labels;
      if (h.bo !== undefined && h.bo !== null) view.burnout = { punches: whole(h.bo), label: w.labels.burnout, unit: w.labels.punches };
      const combo = h.cb && typeof h.cb === "object" && Array.isArray(h.cb.c) ? h.cb : null;
      if (combo && view.burnout === undefined) {
        const current = Number.isInteger(combo.i) ? combo.i : -1;
        view.chips = combo.c.slice(0, 8).map((chip, i) => {
          const token = text(Array.isArray(chip) ? chip[0] : chip, 6), judgement = Array.isArray(chip) && chip[1] ? text(chip[1], 10) : null;
          return { token, judgement, state: i === current ? "now" : judgement ? "done" : "wait", glyph: /^[1-6]$/.test(token) ? token : token === "duck" ? "duck" : "slip" };
        });
        view.chipName = current >= 0 ? text(combo.n, 20) : "";
        // As many as fit beside the trainer, never under the three that matter (this one and the next two): the one asked
        // for now first, or the one before it when there is room to see how that went (BoxingWords.chips, first).
        const [, , wide, high] = PLACES.chips, count = view.chips.length, tall = Math.min(1, high / CHIP.high);
        const shown = Math.max(1, Math.min(count, Math.max(3, Math.floor((wide / tall - CHIP.now) / CHIP.step) + 1)));
        const next = view.chips.findIndex((chip) => !chip.judgement);
        view.chipRow = { shown, first: Math.max(0, Math.min((next < 0 ? count : next) - (shown > 3 ? 1 : 0), count - shown)), scale: Math.min(tall, wide / (CHIP.now + (shown - 1) * CHIP.step)) };
      }
    }
    // His head comes up under the clock (the player ducks as his head snaps back, a few frames in a fight): the clock
    // gives way, so nothing solid is ever on his face.
    if (frame && frame.head) {
      const head = onScreen(frame.head, frame, width, height), r = frame.head[2] * Math.max(width / frame.crop.width, height / frame.crop.height) * frame.camera.zoom;
      view.clockAway = head[1] - r * 0.9 < height * 0.128 && Math.abs(head[0] - width / 2) < width * 0.1 + r;
    }
    const left = (entry) => (Number(entry.d) > 0 ? clamp((Number(entry.at) - c) / Number(entry.d), 0, 1) : 0);
    // One thing in words at a time, whatever a phone sends (one from before "One word at a time" sent several): his punch, the big
    // words, where to hit him, the counter, what just happened, the rest.
    const on = (entry, words) => entry && typeof entry === "object" && entry[words], place = PLACES.say[w.mode], wide = place[2];
    const age = on(h.wd, "w") ? (c - Number(h.wd.at)) / 1000 : -1, covered = phase === "paused" || phase === "notSeen";
    const one = on(h.tl, "w") ? "tell" : on(h.bn, "t") && !covered ? "banner" : h.ln && h.go === 1 ? "line" : on(h.ct, "w") && Number(h.ct.at) > c ? "counter" : age >= 0 && age < WORD_SECONDS ? "word" : h.ln ? "line" : "";
    if (one === "tell") view.tell = { id: Number(h.tl.at) || 0, word: text(h.tl.w, 12), answer: h.tl.a === "duck" ? "duck" : "slip", left: left(h.tl), size: fit(text(h.tl.w, 12), MOST.tell, wide - PLATE, ARROW) };
    if (one === "counter") view.counter = { id: Number(h.ct.at) || 0, word: text(h.ct.w, 12), left: left(h.ct), size: fit(text(h.ct.w, 12), MOST.counter, wide - PLATE, ARROW) };
    if (one === "word") {
      const small = h.wd.tn === "faint" || h.wd.tn === "grey", said = text(h.wd.w, 14);
      view.word = { id: Number(h.wd.at) || 0, text: said, tone: TONES[h.wd.tn] ? h.wd.tn : "white", size: fit(said, small ? MOST.small : MOST.word, wide),
        alpha: clamp(Math.min(age / 0.08, (WORD_SECONDS - age) / 0.25), 0, 1), lift: -12 * Math.min(1, age / 0.7) };
    }
    if (one === "banner") {
      const kind = ["ready", "go", "over"].includes(h.bn.k) ? h.bn.k : "over", title = text(h.bn.t, 24), middle = kind === "over" && h.bn.mi === 1;
      view.banner = { kind, eyebrow: kind === "ready" ? text(h.bn.e, 40).split(" · ").pop() : "", title, sub: kind === "ready" ? text(h.bn.s, 24) : "", tone: TONES[h.bn.tn] ? h.bn.tn : kind === "go" ? "lime" : "white",
        middle, size: middle ? fit(title, MOST.end, PLACES.end[2]) : fit(title, MOST[kind], wide) };
    }
    if (one === "line") {
      // Advice in two lines, how things are and what to do about it; where to hit him in one, big.
      const said = text(h.ln, 48), stop = h.go === 1 ? -1 : said.search(/[.!]/), two = stop > 0 && stop + 1 < said.length;
      const what = two ? said.slice(stop + 1).trim() : said, why = two ? said.slice(0, stop) + (said[stop] === "!" ? "!" : "") : "";
      view.line = { text: what, why, tone: Number(h.tn) > 0 ? "lime" : Number(h.tn) < 0 ? "red" : "white", go: h.go === 1, size: fit(what, h.go === 1 ? MOST.gap : MOST.hint, wide - PLATE), whySize: why ? fit(why, MOST.why, wide - PLATE) : 0 };
    }
    if (h.cn && typeof h.cn === "object") {
      const number = whole(h.cn.n), who = h.cn.who === "p" ? "player" : "rival", rising = h.cn.up === 1;
      // The numerals go in the middle, over whoever is on the canvas; "Down!" as he falls and "Back up" as he rises beside him.
      view.count = { number, text: number > 0 ? String(number) : text(h.cn.dn || "DOWN!", 12), who, rising, middle: number > 0 && !rising, title: text(h.cn.w, 28),
        punches: whole(h.cn.pu), needs: clamp(whole(h.cn.of), 0, 16), showRise: who === "player" && !rising && whole(h.cn.of) > 0 };
      // (Beside the title: the punches to get up, a pip each, and their number, three letters or so.)
      const pips = view.count.showRise && view.count.middle ? view.count.needs * 17 : 0;
      view.count.titleSize = fit(view.count.title, view.count.middle ? MOST.rule : rising ? MOST.hint : MOST.why, (view.count.middle ? PLACES.middle[2] - 56 : wide - PLATE) - pips, view.count.showRise ? 3.2 : 0);
    }
    if (h.cv && typeof h.cv === "object" && h.cv.t) view.cover = { kind: h.cv.k === "lost" ? "lost" : "paused", title: text(h.cv.t, 60) };
    if (h.rs && typeof h.rs === "object") {
      const stats = Array.isArray(h.rs.st) ? h.rs.st.filter((s) => Array.isArray(s) && s.length >= 2).slice(0, 4).map((s) => ({ value: String(s[0]), name: text(s[1], 16), tone: TONES[s[2]] ? s[2] : "white" })) : [];
      view.rest = { left: whole(h.rs.left), of: Math.max(1, whole(h.rs.of)), eyebrow: text(h.rs.e || "REST", 16), title: text(h.rs.t, 28), next: text(h.rs.nx, 28), stats, skip: text(h.rs.sk, 48) };
    }
    return view;
  }

  // The ready card (the setup on the phone, and the round's pictures still loading).
  function readyView(ready, loading, mode) {
    const r = ready && typeof ready === "object" ? ready : {};
    return { eyebrow: text(r.eyebrow || "BOXING · BETA", 48),
      title: loading ? (mode === "shadow" || mode === "bag" ? "Getting the gym ready" : "Getting the ring ready") : text(r.title || "Get ready on your phone", 48),
      detail: loading && mode === "bag" ? "Start punching on your phone. The TV joins in a moment." : loading ? "The round starts on your phone; the TV joins in a moment." : text(r.detail, 120), line: text(r.line, 80) };
  }

  // The result card: the phone's own words and numbers.
  function resultView(result) {
    const r = result && typeof result === "object" ? result : {};
    const stats = Array.isArray(r.stats) ? r.stats.filter((s) => Array.isArray(s) && s.length >= 2).slice(0, 6).map((s) => ({ value: String(s[0]), name: text(s[1], 16), tone: TONES[s[2]] ? s[2] : "white" })) : [];
    const names = Array.isArray(r.names) ? r.names.slice(0, 2).map((n) => text(n, 16)) : null;
    const health = Array.isArray(r.health) && r.health.length >= 2 ? r.health.slice(0, 2).map((v) => clamp(Number(v) / 1000, 0, 1)) : null;
    return { eyebrow: text(r.eyebrow, 60), headline: text(r.headline || "Round over", 32), how: text(r.how, 32), tone: TONES[r.tone] ? r.tone : "white",
      names: names && health ? names : null, health: names && health ? health : null, stars: Number.isInteger(r.stars) ? clamp(r.stars, 0, 3) : null, stats, line: text(r.line, 60) };
  }

  // MARK: Pictures and memory

  // What a TV may hold decoded (docs/design/BOXING.md "The TV"; CastReceiver/README.md, receivers 97, 106, 112 and 117:
  // a Chromecast Ultra kept a match at full rate with 27 MB of decoded sheets and stalled for seconds with 61). A frame
  // is decoded off the page's thread a moment before it is drawn and let go when the budget is full, the least lately
  // wanted first, so the page never holds more than its plan:
  //   weak    a 32-bit Chromecast (the weak plan, an 854 canvas): small/ decoded at two thirds, 10 MB of frames
  //   dongle  a Chromecast on Linux (an Ultra, a 1280 canvas): small/, 24 MB (pickleball's look there: 27)
  //   narrow  an Android or Google TV that drew too slowly at 1920 and stays at 1280: small/, 32 MB
  //   tv      an Android or Google TV on a 1920 canvas: the full frames, 56 MB
  // and the plate on top of it (3, 4.6, 4.6 and 10.3 MB): one plate, the round's own.
  const PLANS = {
    weak: { name: "weak", set: "small", resize: 0.675, budget: 10e6 },
    dongle: { name: "dongle", set: "small", resize: 1, budget: 24e6 },
    narrow: { name: "narrow", set: "small", resize: 1, budget: 32e6 },
    tv: { name: "tv", set: "full", resize: 1, budget: 56e6 }
  };
  // `device`: {weak, linux (a Chromecast dongle: CrKey on Linux), canvas (its width in pixels)}.
  function memoryPlan(device) {
    const d = device || {};
    if (d.weak) return PLANS.weak;
    if (d.linux) return PLANS.dongle;
    return Number(d.canvas) > 1280 ? PLANS.tv : PLANS.narrow;
  }

  const frameKey = (sheet, frame) => sheet + "-" + frame;

  // A frame's file under a plan: where it is, the file's own pixels to a sheet pixel, and what it costs decoded.
  function frameFile(manifest, plan, sheet, frame) {
    const spec = manifest && manifest.sheets && manifest.sheets[sheet], entry = spec && spec.frames[frame];
    const set = entry && entry.files && entry.files[plan.set];
    // (This set does without some of the in-between pictures: another frame's file, and its place in its own cell.)
    if (set && Array.isArray(set.same)) return set.same[0] === sheet && set.same[1] === frame ? null : frameFile(manifest, plan, set.same[0], set.same[1]);
    const folder = manifest && manifest.sets && manifest.sets[plan.set] ? manifest.sets[plan.set].folder : "";
    if (!set) return null;
    const size = [Math.max(1, Math.round(set.size[0] * plan.resize)), Math.max(1, Math.round(set.size[1] * plan.resize))];
    return { key: frameKey(sheet, frame), url: folder + frameKey(sheet, frame) + ".webp", name: entry.name, trim: entry.trim, anchor: entry.anchor, fist: entry.fist || null, root: entry.root || null, size,
      resize: plan.resize !== 1 ? size : null, bytes: size[0] * size[1] * 4 };
  }

  function plateFile(manifest, plan, name) {
    const spec = manifest && manifest.plates && manifest.plates[name], set = spec && spec.files && spec.files[plan.set];
    if (!set) return null;
    const folder = manifest.sets && manifest.sets[plan.set] ? manifest.sets[plan.set].folder : "";
    const size = [Math.max(1, Math.round(set.size[0] * plan.resize)), Math.max(1, Math.round(set.size[1] * plan.resize))];
    return { key: name, url: folder + name + ".webp", plate: spec.size, size, resize: plan.resize !== 1 ? size : null, bytes: size[0] * size[1] * 4 };
  }

  // The frames of the sheets a phone names, in the order to fetch and decode them: the sheets' own order (the first
  // needed first: the guard, the gloves, the jab and the cross), each sheet's frames in theirs. Plates are not frames.
  function loadOrder(manifest, sheets) {
    const out = [];
    for (const sheet of Array.isArray(sheets) ? sheets : []) {
      const spec = manifest && manifest.sheets && manifest.sheets[sheet];
      if (!spec) continue;
      spec.frames.forEach((frame, index) => out.push([sheet, index]));
    }
    return out;
  }
  const platesOf = (manifest, sheets) => (Array.isArray(sheets) ? sheets : []).filter((name) => manifest && manifest.plates && manifest.plates[name]);

  // What a frame's operations say will be drawn next, so it is decoded before it is. A move is a chain of pictures on
  // several sheets (BoxingArt's clips, by the frames' names): the next few of whatever chain a picture is in, with the
  // picture halfway between two where there is one; his fist for the punch he winds up; the player's arm at full reach
  // once it is on its way, and what he does when it lands (the first pictures of each hit, his block coming up).
  const CHAINS = [
    "jab_t1 jab_w1 jab_load jab_w2 jab_u2 jab_t2 jab_reach jab_t3 jab_hit jab_t4 jab_back jab_t5",
    "cross_t1 cross_load cross_w2 cross_u2 cross_t2 cross_reach cross_t3 cross_hit cross_t4 cross_back cross_t5",
    "lhook_w1 lhook_u1 lhook_t1 lhook_load lhook_t2 lhook_swing lhook_t3 lhook_hit lhook_u4 lhook_v4 lhook_v5 lhook_u5 lhook_t5",
    "rhook_w1 rhook_u1 rhook_t1 rhook_load rhook_t2 rhook_swing rhook_t3 rhook_u3 rhook_hit rhook_t4 rhook_v4 rhook_v5 rhook_u5 rhook_t5 rhook_w5",
    "upper_u1 upper_w1 upper_v1 upper_t1 upper_load upper_w3 upper_v3 upper_u3 upper_t2 upper_rise upper_t3 upper_hit upper_v4 upper_u5 upper_u6 upper_t5",
    "hit_left_c hit_left_1 hit_left_m hit_left_2 hit_left_r1 hit_left_rm hit_left_r2", "hit_left_rm hit_right_r2",
    "hit_back_1 hit_back_m hit_back_2 hit_back_r1 hit_back_rl hit_back_rm hit_back_r2", "hit_body_1 hit_body_m hit_body_2 hit_body_r1 hit_body_rm hit_body_rr hit_body_r2",
    "buckle_in buckle_m buckle fall_l fall_m fall_in fall down_1 down_2 kneel rise", "dazed_1 dazed_m1 dazed_1", "taunt_1 taunt_2 taunt_1",
    "block_in block_1 block_2", "slip_left_in slip_left", "slip_right_in slip_right", "duck_in duck", "lean_back_in lean_back", "win_a win_b win_1", "nod_a nod_m nod", "beaten_l beaten_m beaten",
    "mitt_straight_l_in mitt_straight_l", "mitt_straight_r_in mitt_straight_r", "mitt_hook_l_in mitt_hook_l", "mitt_hook_r_in mitt_hook_r", "mitt_upper_l_in mitt_upper_l", "mitt_upper_r_in mitt_upper_r",
    "swing_l_0 swing_l_1 swing_l_in swing_l_2", "swing_r_0 swing_r_1 swing_r_in swing_r_2", "poke_in poke_1 poke_out poke_2", "cheer_a cheer", "rest_a rest", "ready_1 ready_2 ready_1"
  ].map((chain) => chain.split(" "));
  const AHEAD = 4;
  const FIST_FOR = { jab: "fist_straight", cross: "fist_straight", lhook: "fist_hook", rhook: "fist_hook", upper: "fist_upper" };
  const LANDS = ["hit_back_1", "hit_back_m", "hit_left_c", "hit_left_1", "hit_body_1", "block_in", "block_1"];
  // Every frame's name -> [sheet, index] (the trainer's two waiting pictures are on two sheets: the big ones), once a manifest.
  const indexes = new WeakMap();
  function whereIs(manifest) {
    if (indexes.has(manifest)) return indexes.get(manifest);
    const where = new Map();
    for (const sheet of Object.keys(manifest.sheets || {}).sort((a, b) => (b === "BoxingCoachReady") - (a === "BoxingCoachReady"))) {
      manifest.sheets[sheet].frames.forEach((frame, index) => { if (!where.has(frame.name)) where.set(frame.name, [sheet, index]); });
    }
    indexes.set(manifest, where);
    return where;
  }
  function coming(ops, manifest) {
    const out = [], seen = new Set();
    const sheets = (manifest && manifest.sheets) || {};
    if (!manifest) return out;
    const where = whereIs(manifest);
    const add = (sheet, frame) => { const key = frameKey(sheet, frame); if (sheets[sheet] && sheets[sheet].frames[frame] && !seen.has(key)) { seen.add(key); out.push([sheet, frame]); } };
    const named = (name) => { const at = where.get(name); if (at) add(at[0], at[1]); return !!at; };
    for (const op of ops) {
      if (op.kind !== "p" && op.kind !== "f" && op.kind !== "g") continue;
      const spec = sheets[op.sheet];
      if (!spec) continue;
      add(op.sheet, op.frame);
      const name = spec.frames[op.frame] ? spec.frames[op.frame].name : "";
      if (op.kind === "g") {
        if (/_half$/.test(name)) named(name.replace("_half", "_full"));
        if (/_(half|full)$/.test(name)) LANDS.forEach(named);
        continue;
      }
      if (op.kind !== "p") continue;
      const parts = name.split("+"), here = parts[parts.length - 1];
      for (const chain of CHAINS) {
        const at = chain.indexOf(here);
        if (at < 0) continue;
        if (parts.length > 1) named(here);
        for (let i = at; i < Math.min(chain.length - 1, at + AHEAD); i += 1) {
          if (!named(chain[i] + "+" + chain[i + 1])) named(chain[i + 1] + "+" + chain[i]);
          named(chain[i + 1]);
        }
        const punch = here.split("_")[0], lands = chain.indexOf(punch + "_hit");
        if (FIST_FOR[punch] && at <= lands) named(FIST_FOR[punch]);
      }
    }
    return out;
  }

  // What is held decoded, within a budget of bytes: `want(key, bytes, now)` marks a frame wanted at `now` (it is held
  // from then); `drop(now, keep)` answers the keys to let go so the rest fits, the least lately wanted first, never one
  // in `keep` (what the frame on screen draws). Pure bookkeeping: the page closes the bitmaps.
  function createHeld(budget) {
    const entries = new Map();
    let total = 0;
    return {
      get bytes() { return total; },
      get size() { return entries.size; },
      has: (key) => entries.has(key),
      keys: () => [...entries.keys()],
      want(key, bytes, now) {
        const entry = entries.get(key);
        if (entry) { entry.at = now; return false; }
        entries.set(key, { bytes, at: now });
        total += bytes;
        return true;
      },
      drop(keep) {
        const out = [];
        if (total <= budget) return out;
        const order = [...entries.entries()].filter(([key]) => !(keep && keep.has(key))).sort((a, b) => a[1].at - b[1].at);
        for (const [key, entry] of order) {
          if (total <= budget) break;
          entries.delete(key);
          total -= entry.bytes;
          out.push(key);
        }
        return out;
      },
      clear() { entries.clear(); total = 0; }
    };
  }

  // The decoded megabytes of a list of frames under a plan (tests and the README's numbers).
  function decodedMB(manifest, plan, frames) {
    let bytes = 0;
    for (const [sheet, frame] of frames) { const file = frameFile(manifest, plan, sheet, frame); if (file) bytes += file.bytes; }
    return bytes / 1e6;
  }

  // Whether a frame handled `sinceTick` ms after the TV's last animation frame says nothing of the trip (pickleball's
  // rule, receivers 79 and 106).
  const STALLED = { ms: 60, gap: 400, after: 300 };
  function arrivalStalled(sinceTick, lastTickGap, weak) {
    if (!(sinceTick >= 0)) return false;
    if (sinceTick > STALLED.ms) return true;
    return !!weak && lastTickGap >= STALLED.gap && sinceTick < STALLED.after;
  }

  return { VERSION, LETTERS, SPRITE_FIELDS, STAGE, DARK, DELAY, MAX_BLEND_GAP, WORD_SECONDS, PLACES, TONES, PLANS, LAYER_MOST,
    decodeOp, decodeFrame, opShape, blendFrames, percentile, createPlayout, noise, particles, onScreen, paint, stillFrame,
    matchWords, hudView, readyView, resultView, clockText, memoryPlan, frameKey, frameFile, plateFile, loadOrder, platesOf, coming, createHeld, decodedMB, arrivalStalled };
});
