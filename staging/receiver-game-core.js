(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadeGameCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // What every new game's drawing on the TV shares, apart from the page (receiver-game.js) and from the games' own cores
  // (receiver-penalties-core.js, receiver-badminton-core.js): how a frame's message is read, what is between two of a phone's
  // pictures of one person, the TV's clock, and which pictures a TV holds. A figure is {k: "f", sheet, who, frame, m, alpha},
  // `m` its picture's cell laid by [a, b, c, d, x, y].
  const STAGE = { width: 1280, height: 720 };
  const DARK = [8, 15, 26];

  // The games' own playout is pickleball's (its clock, its delay and how it follows the arrivals), so none is further behind
  // the phone than pickleball. Asked for when it is needed: this file may load before that one.
  function pickleball() {
    if (root && root.RallycadePickleballCore) return root.RallycadePickleballCore;
    return typeof require === "function" ? require("./receiver-pickleball-core.js") : null;
  }

  const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const text = (value, plain) => (typeof value === "string" && value ? value.slice(0, 160) : plain || "");
  const lerp = (a, b, u) => a + (b - a) * u;
  const share = (value) => Math.max(0, Math.min(1, value));

  // MARK: A frame

  // A frame's message: {n, s, o: [], h, ops, skipped}, its operations by the game's own `decodeOp`; null for what is no frame.
  // (`o` is there for the playout, which has its own idea of operations: a game's are in its `scene`.)
  function readFrame(message, decodeOp) {
    if (!message || message.t !== "f" || number(message.s) === null || !Array.isArray(message.o)) return null;
    const ops = [];
    let skipped = 0;
    for (const op of message.o) { const made = decodeOp(op); if (made) ops.push(made); else skipped += 1; }
    return { n: number(message.n) || 0, s: message.s, o: [], h: message.h && typeof message.h === "object" ? message.h : undefined, ops, skipped };
  }

  // MARK: One person between two frames

  const place = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

  function frameOf(manifest, sheet, frame) {
    const spec = manifest && manifest.sheets && manifest.sheets[sheet];
    return (spec && spec.frames && spec.frames[frame]) || null;
  }
  // The picture a person is mostly in, and where the middle of the body is in it.
  const main = (figures) => figures.filter((f) => f.alpha > 0.5).pop() || figures[figures.length - 1] || null;
  function middle(figure, manifest) {
    const frame = figure && frameOf(manifest, figure.sheet, figure.frame);
    return frame && frame.middle ? place(figure.m, frame.middle) : null;
  }
  const same = (a, b) => a.sheet === b.sheet && a.frame === b.frame && (a.m[0] * a.m[3] - a.m[1] * a.m[2] > 0) === (b.m[0] * b.m[3] - b.m[1] * b.m[2] > 0);
  const moved = (f, by, alpha) => Object.assign({}, f, { m: [f.m[0], f.m[1], f.m[2], f.m[3], f.m[4] + by[0], f.m[5] + by[1]], alpha: alpha === undefined ? f.alpha : alpha });
  const people = (scene, name) => scene.ops.filter((op) => op.k === "f" && op.who === name);

  // One person `u` of the way from the figures `a` to the figures `b`: a picture both have moves from one place to the
  // other; what only one of them has comes in or goes over it, carried along with the body. With no picture in common it is
  // cut to halfway, as the phone cuts it, and the body still moves on. A person further than `jump` from where the frame
  // before had them was cut to, not moved.
  function blendPerson(a, b, u, manifest, jump) {
    const base = u < 0.5 ? a : b;
    if (!a.length || !b.length) return { figures: base, common: false, jumped: true };
    const from = middle(main(a), manifest), to = middle(main(b), manifest);
    let by = from && to ? [to[0] - from[0], to[1] - from[1]] : null;
    const pairs = a.map((f) => b.find((g) => same(f, g)) || null), first = pairs.findIndex((g) => g !== null);
    if (!by && first >= 0) by = [pairs[first].m[4] - a[first].m[4], pairs[first].m[5] - a[first].m[5]];
    if (!by) by = [0, 0];
    if (Math.hypot(by[0], by[1]) > jump) return { figures: base, common: false, jumped: true };
    const on = [by[0] * u, by[1] * u], back = [-by[0] * (1 - u), -by[1] * (1 - u)];
    if (first < 0) return { figures: base.map((f) => moved(f, u < 0.5 ? on : back)), common: false, jumped: false };
    const out = [];
    a.forEach((f, i) => {
      const g = pairs[i];
      if (g) out.push(Object.assign({}, f, { m: f.m.map((v, j) => lerp(v, g.m[j], u)), alpha: lerp(f.alpha, g.alpha, u) }));
      // Under the picture they share it stays whole, or the grass would show through the body.
      else out.push(moved(f, on, i < first ? f.alpha : f.alpha * (1 - u)));
    });
    const shared = b.findIndex((g) => a.some((f) => same(f, g)));
    b.forEach((g, i) => { if (i > shared && !a.some((f) => same(f, g))) out.push(moved(g, back, g.alpha * u)); });
    return { figures: out, common: true, jumped: false };
  }

  // MARK: The TV's moment

  function createPlayout() { return pickleball().createPlayout(); }

  // What to draw at the TV's moment `local`: {scene, hud, stale, ahead, key}, or null with no frame yet. `blend`: the game's
  // own scene between two of its frames.
  function sceneAt(playout, local, manifest, blend) {
    const shown = playout.at(local);
    if (!shown || !shown.frame.scene) return null;
    const a = shown.frame, frames = playout.frames, b = frames[frames.indexOf(a) + 1];
    let u = 0;
    if (b && b.scene && shown.moment > a.s && b.s - a.s <= pickleball().MAX_BLEND_GAP) u = Math.min(1, (shown.moment - a.s) / (b.s - a.s));
    return { scene: blend(a.scene, b ? b.scene : null, u, manifest), hud: shown.hud, stale: shown.stale, ahead: shown.ahead, key: a.s + ":" + (u > 0 ? u.toFixed(3) : "0") };
  }

  // MARK: Painting

  const rgba = (c, alpha) => "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")";

  // One person's picture, on a stage laid at `k` canvas pixels a unit from (X, Y). Answers the name of a picture that isn't there.
  function paintFigure(ctx, op, pictures, k, X, Y) {
    if (!(op.alpha > 0.01)) return null;
    const manifest = pictures.manifest || {}, set = pictures.set, frame = frameOf(manifest, op.sheet, op.frame), cut = frame && frame[set], sheet = cut ? pictures.sheet(op.sheet) : null;
    if (!sheet) return op.sheet + "/" + op.frame;
    const r = sheet.width / manifest.sheets[op.sheet][set][0], m = op.m;
    ctx.globalAlpha = share(op.alpha);
    ctx.setTransform(m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k + X, m[5] * k + Y);
    ctx.drawImage(sheet.image, cut[0] * r, cut[1] * r, cut[2] * r, cut[3] * r, cut[4], cut[5], cut[6], cut[7]);
    return null;
  }

  // MARK: Pictures

  // How a TV holds the pictures: which set, and how much smaller it decodes them (a 32-bit Chromecast's 854 canvas).
  function memoryPlan(device) {
    const d = device || {};
    if (d.weak) return { name: "weak", set: "small", resize: 0.667 };
    return Number(d.canvas) > 1280 ? { name: "tv", set: "full", resize: 1 } : { name: "dongle", set: "small", resize: 1 };
  }
  // One file of a plan: {key, url, width, height}, the size it is decoded at.
  function file(manifest, plan, name, size) {
    return { key: name, url: manifest.sets[plan.set].folder + name + ".webp", width: Math.max(1, Math.round(size[0] * plan.resize)), height: Math.max(1, Math.round(size[1] * plan.resize)) };
  }

  // The game a message on the channel of `name` leaves the TV on (`current`: "cricket", "pickleball", a new game's name or
  // null): a view other than off, or a frame, is that game; its view going off while it is on is no game chosen again
  // (as pickleball's, SlipSparkReceiverCore.gameAfterPickleball).
  function gameAfter(name, current, message) {
    if (!message || typeof message !== "object") return current;
    if ((message.t === "view" && message.v && message.v !== "off") || message.t === "f") return name;
    if (message.t === "view" && message.v === "off" && current === name) return null;
    return current;
  }

  return { STAGE, DARK, number, text, lerp, share, place, readFrame, frameOf, main, middle, people, blendPerson, createPlayout, sceneAt, rgba, paintFigure, memoryPlan, file, gameAfter };
});
