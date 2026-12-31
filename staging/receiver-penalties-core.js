(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadePenaltiesCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // Penalty Shootout's drawing on the TV, apart from the page (receiver-penalties.js): what a phone's frame says (iOS
  // PenaltyWire, Android core PenaltyWire), the picture between two frames, and how each operation is painted, the twin of
  // iOS PenaltyPainter. Everything is in plate pixels; a frame says where the plate lies on a 1280 x 720 screen.
  const VERSION = 1;
  const LETTERS = "psftbgnd";
  const STAGE = { width: 1280, height: 720 };
  const DARK = [8, 15, 26];
  // A person who is this far from where the frame before had them (plate pixels) was cut to, not moved.
  const JUMP = 160;
  // Two frames this dark are the cut between two kicks: nothing is drawn between them.
  const UNSEEN = 0.8;
  // Stable sender indexes. Select only bundled files, never a user-supplied path.
  const GROUNDS = ["classic", "northern-lights", "crown-arch", "rio-sunset", "caldera", "ocean-dome"];
  const ground = (stadium) => stadium ? stadium.ground || 1 : 0;
  const SKY = { PenaltyGoal: "striker", PenaltyGoalmouth: "keeper" };

  // The game's own playout is pickleball's (its clock, its delay and how it follows the arrivals), so the shootout is no
  // further behind the phone than pickleball. Asked for when it is needed: this file may load before that one.
  function pickleball() {
    if (root && root.RallycadePickleballCore) return root.RallycadePickleballCore;
    return typeof require === "function" ? require("./receiver-pickleball-core.js") : null;
  }

  // MARK: A frame

  const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const who = (sheet) => (sheet.includes("Keeper") ? "keeper" : "kicker");

  // One operation, or null for one this receiver doesn't draw or that says nothing sensible.
  function decodeOp(op) {
    if (!Array.isArray(op) || typeof op[0] !== "string") return null;
    const named = op[0] === "p" || op[0] === "f" || op[0] === "g" || op[0] === "n";
    if (named && (typeof op[1] !== "string" || !op[1])) return null;
    const v = op.slice(named ? 2 : 1).map(number);
    const needs = { p: 0, g: 0, s: 5, f: 8, t: 6, b: 5, n: 5, d: 1 }[op[0]];
    if (needs === undefined || v.length < needs || v.slice(0, needs).includes(null)) return null;
    switch (op[0]) {
      case "p": return { k: "p", name: op[1] };
      case "g": return { k: "g", name: op[1] };
      case "s": return { k: "s", x: v[0] / 100, y: v[1] / 100, across: v[2] / 100, up: v[3] / 100, alpha: v[4] / 1000, of: "ball" };
      case "f": {
        const figure = { k: "f", sheet: op[1], who: who(op[1]), frame: v[0], m: [v[1] / 10000, v[2] / 10000, v[3] / 10000, v[4] / 10000, v[5] / 100, v[6] / 100], alpha: v[7] / 1000 };
        // Optional sleeve rotations in milliradians. Ignore malformed extensions and
        // leave the original affine figure intact for older senders and other sheets.
        if (op[1] === "PenaltyOwnKeeperReady" && v[0] === 0 && v.length === 10 &&
            v.slice(8).every(n => Number.isInteger(n) && Math.abs(n) <= 3142)) {
          figure.arms = [v[8] / 1000, v[9] / 1000];
        }
        return figure;
      }
      case "t": return { k: "t", x0: v[0] / 100, y0: v[1] / 100, x1: v[2] / 100, y1: v[3] / 100, width: v[4] / 100, alpha: v[5] / 1000 };
      case "b": return { k: "b", x: v[0] / 100, y: v[1] / 100, r: v[2] / 100, roll: v[3] / 1000, axis: v[4] / 1000 };
      case "n": return { k: "n", name: op[1], x: v[0] / 100, y: v[1] / 100, w: v[2] / 100, h: v[3] / 100, alpha: v[4] / 1000 };
      default: return { k: "d", alpha: v[0] / 1000 };
    }
  }

  const validLook = look => Number.isInteger(look) && look >= 0 && look < 128;
  const validKit = kit => Array.isArray(kit) && kit.length === 6 &&
    [62,17,16,5,4,11].every((max,i)=>Number.isInteger(kit[i]) && kit[i] >= (i===5?-2:0) && kit[i]<=max);
  function wear(message) {
    const look = validLook(message.look) ? message.look : -1;
    if (validKit(message.outfit)) return message.outfit.concat(look);
    return look < 0 ? null : [0,0,0,0,0,-1,look];
  }

  // A frame's message as it is drawn: {n, s, o: [], h, scene: {plate, camera, ops}, skipped}. null for what is no frame.
  // (`o` is there for the playout, which has its own idea of operations: the shootout's are in `scene`.)
  function decodeFrame(message) {
    if (!message || message.t !== "f" || number(message.s) === null || !Array.isArray(message.o)) return null;
    const c = Array.isArray(message.c) ? message.c.map(number) : [];
    if (c.length < 3 || c.includes(null) || !(c[2] > 0)) return null;
    const ops = [];
    let skipped = 0;
    for (const op of message.o) { const made = decodeOp(op); if (made) ops.push(made); else skipped += 1; }
    // Optional sender finish. Older phones and unknown finishes keep the default ball.
    const gear = message.gear === "ember" ? "#F2653B" : message.gear === "tide" ? "#18BFA8" : null;
    if (gear) for (const op of ops) if (op.k === "b") op.gear = gear;
    if (validLook(message.look)) {
      for (const op of ops) if (op.k === "f" && /^Penalty(Kicker|OwnKeeper)/.test(op.sheet)) op.look = message.look;
    }
    // A shadow is of what comes next.
    ops.forEach((op, i) => { if (op.k === "s" && ops[i + 1] && ops[i + 1].k === "f") op.of = ops[i + 1].who; });
    const plate = ops.find((op) => op.k === "p");
    const kit = message.outfit;
    // Fixed indices only. Ignore the entire optional layer on an incompatible packet.
    if (validKit(kit)) {
      for (const op of ops) {
        if (op.k === "f" && /^Penalty(Kicker|OwnKeeper)/.test(op.sheet)) op.outfit = kit;
        if (plate && plate.name === "PenaltyGoal" && kit[3] && (op.k === "t" || op.k === "b" || op.name === "PenaltyGoalNet")) op.outfit = kit;
      }
    }
    const scene = { plate: plate ? plate.name : null, camera: { x: c[0] / 100, y: c[1] / 100, scale: c[2] / 100000 }, ops };
    // Optional sender stadium: venue, motion and milliseconds since the goal, or -1. Anything else is the classic one.
    const sky = message.stadium;
    if (Array.isArray(sky) && sky.length === 3 && sky[0] === 1 && (sky[1] === 0 || sky[1] === 1) && Number.isInteger(sky[2]) && sky[2] >= -1 && sky[2] <= 60000) {
      scene.stadium = { moving: sky[1] === 1, since: sky[2] < 0 ? -1 : sky[2] / 1000 };
    } else if (Array.isArray(sky) && sky.length === 3 && Number.isInteger(sky[0]) && sky[0] > 1 &&
               sky[0] < GROUNDS.length && sky[1] === 0 && sky[2] === -1) {
      scene.stadium = { ground: sky[0], moving: false, since: -1 };
    }
    return { n: number(message.n) || 0, s: message.s, o: [], h: message.h && typeof message.h === "object" ? message.h : undefined, skipped, scene };
  }

  // MARK: Between two frames

  const lerp = (a, b, u) => a + (b - a) * u;
  const share = (value) => Math.max(0, Math.min(1, value));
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
  // Where the ball is in a picture photographed with it in the hands.
  function inHands(figures, manifest) {
    for (let i = figures.length - 1; i >= 0; i -= 1) {
      if (!(figures[i].alpha > 0.5)) continue;
      const frame = frameOf(manifest, figures[i].sheet, figures[i].frame);
      return frame && frame.holds ? place(figures[i].m, frame.holds) : null;
    }
    return null;
  }
  const same = (a, b) => a.sheet === b.sheet && a.frame === b.frame && (a.m[0] * a.m[3] - a.m[1] * a.m[2] > 0) === (b.m[0] * b.m[3] - b.m[1] * b.m[2] > 0);
  const moved = (f, by, alpha) => Object.assign({}, f, { m: [f.m[0], f.m[1], f.m[2], f.m[3], f.m[4] + by[0], f.m[5] + by[1]], alpha: alpha === undefined ? f.alpha : alpha });

  // One person `u` of the way from the figures `a` to the figures `b`: a picture both have moves from one place to the
  // other; what only one of them has comes in or goes over it, carried along with the body. With no picture in common it is
  // cut to halfway, as the phone cuts it, and the body still moves on.
  function blendPerson(a, b, u, manifest) {
    const base = u < 0.5 ? a : b;
    if (!a.length || !b.length) return { figures: base, common: false, jumped: true };
    const from = middle(main(a), manifest), to = middle(main(b), manifest);
    let by = from && to ? [to[0] - from[0], to[1] - from[1]] : null;
    const pairs = a.map((f) => b.find((g) => same(f, g)) || null), first = pairs.findIndex((g) => g !== null);
    if (!by && first >= 0) by = [pairs[first].m[4] - a[first].m[4], pairs[first].m[5] - a[first].m[5]];
    if (!by) by = [0, 0];
    if (Math.hypot(by[0], by[1]) > JUMP) return { figures: base, common: false, jumped: true };
    const on = [by[0] * u, by[1] * u], back = [-by[0] * (1 - u), -by[1] * (1 - u)];
    if (first < 0) return { figures: base.map((f) => moved(f, u < 0.5 ? on : back)), common: false, jumped: false };
    const out = [];
    a.forEach((f, i) => {
      const g = pairs[i];
      if (g) {
        const figure = Object.assign({}, f, { m: f.m.map((v, j) => lerp(v, g.m[j], u)), alpha: lerp(f.alpha, g.alpha, u) });
        if (f.arms || g.arms) figure.arms = (f.arms || [0, 0]).map((v, j) => lerp(v, g.arms ? g.arms[j] : 0, u));
        out.push(figure);
      }
      // Under the picture they share it stays whole, or the grass would show through the body.
      else out.push(moved(f, on, i < first ? f.alpha : f.alpha * (1 - u)));
    });
    const shared = b.findIndex((g) => a.some((f) => same(f, g)));
    b.forEach((g, i) => { if (i > shared && !a.some((f) => same(f, g))) out.push(moved(g, back, g.alpha * u)); });
    return { figures: out, common: true, jumped: false };
  }

  const fade = (scene) => { const op = scene.ops.find((o) => o.k === "d"); return op ? op.alpha : 0; };
  const wings = (scene) => {
    const at = scene.ops.findIndex((op) => op.k === "p"), out = [];
    for (let i = at + 1; i < scene.ops.length && scene.ops[i].k === "n"; i += 1) out.push(scene.ops[i]);
    return out;
  };
  const people = (scene, name) => scene.ops.filter((op) => op.k === "f" && op.who === name);

  // The scene `u` (0 to 1) of the way from `a` to `b`, two of a phone's frames one after the other.
  function blend(a, b, u, manifest) {
    if (!b || !(u > 0)) return a;
    if (u >= 1) return b;
    if (a.plate !== b.plate || (fade(a) >= UNSEEN && fade(b) >= UNSEEN)) return u < 0.5 ? a : b;
    const blended = {};
    for (const name of ["keeper", "kicker"]) blended[name] = blendPerson(people(a, name), people(b, name), u, manifest);
    const ballA = a.ops.find((op) => op.k === "b"), ballB = b.ops.find((op) => op.k === "b");
    // The ball goes into the keeper's hands, where the picture itself has it, or out of them: it goes all the way there, and
    // is drawn for as long as the picture that has it is only coming in.
    const heldA = ballA ? null : inHands(people(a, "keeper"), manifest), heldB = ballB ? null : inHands(people(b, "keeper"), manifest);
    let base = u < 0.5 ? a : b;
    if (blended.keeper.common && ballA && heldB) base = a;
    if (blended.keeper.common && ballB && heldA) base = b;
    const other = base === a ? b : a, mine = base === a ? 1 - u : u, comes = share(mine * 2 - 1);
    const mix = (x, y, keys) => { const out = Object.assign({}, x); for (const key of keys) out[key] = lerp(y[key], x[key], mine); return out; };
    const side = wings(a).length ? wings(a) : wings(b), own = new Set(wings(base)), done = new Set(), ops = [];
    for (const op of base.ops) {
      if (op.k === "p") { ops.push(op); side.forEach((wing) => ops.push(wing)); continue; }
      if (own.has(op) || op.k === "d") continue;
      if (op.k === "f") {
        if (!done.has(op.who)) { done.add(op.who); blended[op.who].figures.forEach((f) => ops.push(f)); }
        continue;
      }
      if (op.k === "s") {
        const match = blended[op.of] && blended[op.of].jumped ? null : other.ops.find((o) => o.k === "s" && o.of === op.of);
        ops.push(match ? mix(op, match, ["x", "y", "across", "up", "alpha"]) : op);
      } else if (op.k === "b") {
        const match = other.ops.find((o) => o.k === "b"), hands = base === a ? heldB : heldA;
        ops.push(match ? mix(op, match, ["x", "y", "r", "roll", "axis"]) : hands ? mix(op, { x: hands[0], y: hands[1] }, ["x", "y"]) : op);
      } else if (op.k === "t") {
        const match = other.ops.find((o) => o.k === "t");
        ops.push(match ? mix(op, match, ["x0", "y0", "x1", "y1", "width", "alpha"]) : Object.assign({}, op, { alpha: op.alpha * comes }));
      } else if (op.k === "n") {
        const match = other.ops.find((o) => o.k === "n" && o.name === op.name);
        ops.push(match ? mix(op, match, ["x", "y", "w", "h", "alpha"]) : Object.assign({}, op, { alpha: op.alpha * comes }));
      } else ops.push(op);
    }
    const dark = lerp(fade(a), fade(b), u);
    if (dark > 0.004) ops.push({ k: "d", alpha: dark });
    const scene = { plate: a.plate, camera: { x: lerp(a.camera.x, b.camera.x, u), y: lerp(a.camera.y, b.camera.y, u), scale: lerp(a.camera.scale, b.camera.scale, u) }, ops };
    const sky = u < 0.5 ? a.stadium : b.stadium;
    if (sky) scene.stadium = a.stadium && b.stadium && a.stadium.since >= 0 && b.stadium.since >= a.stadium.since ? { moving: sky.moving, since: lerp(a.stadium.since, b.stadium.since, u) } : sky;
    return scene;
  }

  function createPlayout() { return pickleball().createPlayout(); }

  // What to draw at the TV's moment `local`: {scene, hud, stale, ahead, key}, or null with no frame yet.
  function sceneAt(playout, local, manifest) {
    const shown = playout.at(local);
    if (!shown || !shown.frame.scene) return null;
    const a = shown.frame, frames = playout.frames, b = frames[frames.indexOf(a) + 1];
    let u = 0;
    if (b && b.scene && shown.moment > a.s && b.s - a.s <= pickleball().MAX_BLEND_GAP) u = Math.min(1, (shown.moment - a.s) / (b.s - a.s));
    return { scene: blend(a.scene, b ? b.scene : null, u, manifest), hud: shown.hud, stale: shown.stale, ahead: shown.ahead, key: a.s + ":" + (u > 0 ? u.toFixed(3) : "0") };
  }

  // MARK: Painting

  const rgba = (c, alpha) => "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")";

  // The ball's dark patches after it has rolled (PenaltyArt.patches): each one's middle, and how squarely it faces the eye.
  const CORNERS = (() => {
    const g = (1 + Math.sqrt(5)) / 2, n = Math.sqrt(1 + g * g), out = [];
    for (const a of [-1, 1]) for (const b of [-g, g]) { out.push([0, a / n, b / n], [a / n, b / n, 0], [b / n, 0, a / n]); }
    return out;
  })();
  function patches(roll, axis) {
    const c = Math.cos(roll), s = Math.sin(roll), ca = Math.cos(axis), sa = Math.sin(axis), out = [];
    for (const [x, y, z] of CORNERS) {
      const y1 = y * c - z * s, z1 = y * s + z * c;
      if (z1 > 0.12) out.push({ x: x * ca - y1 * sa, y: x * sa + y1 * ca, facing: z1 });
    }
    return out;
  }

  // The pictures made once by the page and laid down with a drawImage each, instead of a gradient a frame: the soft round
  // shadow, the lit ball and the dusk over it. `make(width, height)` gives a canvas.
  const BALL = 128;
  function brushes(make) {
    const shadow = make(128, 128), light = make(BALL, BALL), dusk = make(BALL, BALL);
    let c = shadow.getContext("2d"), g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(0.45, "rgba(0,0,0,0.72)"); g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    const r = BALL / 2, round = (canvas, fill) => {
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = fill(ctx);
      ctx.beginPath(); ctx.arc(r, r, r - 0.5, 0, Math.PI * 2); ctx.fill();
    };
    round(light, (ctx) => {
      const fill = ctx.createRadialGradient(r - r * 0.35, r - r * 0.4, 0, r, r, r * 1.08);
      fill.addColorStop(0, "rgb(255,255,255)"); fill.addColorStop(0.55, "rgb(230,235,242)"); fill.addColorStop(1, "rgb(133,145,163)");
      return fill;
    });
    round(dusk, (ctx) => {
      const x = r - r * 0.35, y = r - r * 0.4, fill = ctx.createRadialGradient(x, y, 0, x, y, r * 1.5);
      fill.addColorStop(0, "rgba(5,13,26,0)"); fill.addColorStop(0.55, "rgba(5,13,26,0)"); fill.addColorStop(1, "rgba(5,13,26,0.5)");
      return fill;
    });
    return { shadow, light, dusk, make };
  }

  // Even one JavaScript pixel pass can stall an Ultra for half a second.
  // Draw only the equipped, pre-fitted layers over the original photograph.
  // The transparent tile keeps the player's crossfade opacity on the whole
  // pose. No pixel readback, including during a cache miss or a failed fetch.
  function dressTile(c, tile, layers, key, pose, player, look, cut) {
    const layout = layers.layout;
    if (!layout) return;
    function draw(name, item, alpha) {
      const rect = layout[name].index[key], picture = layers.picture(item);
      if (!rect || !picture || !alpha) return;
      const [x,y,w,h,dx,dy,dw,dh] = rect;
      const sx = tile.width / cut[2], sy = tile.height / cut[3];
      c.globalAlpha = alpha;
      c.drawImage(picture.image, x,y,w,h, dx*sx,dy*sy,dw*sx,dh*sy);
    }
    c.globalCompositeOperation = "source-atop";
    if (look !== undefined) {
      const delta = player[1] - pose.normal;
      draw("skin", delta > 0 ? "light" : "dark", delta / ((delta > 0 ? 2.22 : .91) - pose.normal));
    }
    draw("kit", "kit", 1);
    draw("boots", "boots", 1);
    draw("gloves", "gloves", 1);
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
  }

  // Recolour once when the photographed pose changes. The compact player and the
  // shirt use exactly the same source pixels. Crossfades alternate two poses
  // on every display tick. Hold that pair only, plus the worn swatches.
  function fitted(ctx, op, pictures, art, atlas, pose, player, variant, sheet, cut, ratio) {
    const brushes = pictures.brushes;
    if (!brushes || !brushes.make || !pose.fit) return false;
    const tv = art.tv, unit = atlas.width / tv.size[0], alt = tv.body[variant];
    const a = alt || cut, k = alt ? unit : ratio, dest = alt ? pose.body : cut;
    const source = alt ? atlas.image : sheet.image;
    const [kit, boots, gloves] = op.outfit || [0,0,0];
    const keeper = op.sheet.startsWith("PenaltyOwnKeeper");
    const layers = pictures.layers;
    const key = [op.sheet, op.frame, variant, op.look, kit, boots, keeper && gloves, layers && layers.revision].join("/");
    const poses = brushes.poses || (brushes.poses = []);
    const hit = poses.findIndex(p => p.key === key && p.source === source && p.atlas === atlas.image);
    const entry = hit >= 0 ? poses.splice(hit, 1)[0] : poses.length === 2 ? poses.pop() : { tile: brushes.make(1,1) };
    const tile = entry.tile;
    const w = Math.ceil(a[2]*k), h = Math.ceil(a[3]*k);
    if (hit < 0 && layers) {
      tile.width = w; tile.height = h;
      const c = tile.getContext("2d");
      c.drawImage(source, a[0]*k,a[1]*k,a[2]*k,a[3]*k,0,0,w,h);
      // The layers are cut for the photograph just drawn: only some poses have one of their own.
      dressTile(c, tile, layers, alt ? variant : op.sheet+"#"+op.frame, pose, player, op.look, a);
    } else if (hit < 0) {
      const c = tile.getContext("2d", {willReadFrequently:true});
      if (!c || !c.getImageData) return false;
      const rig = pose.fit;
      const country = art.colors[kit-5] && art.colors[kit-5][+keeper].map(color =>
        [1,3,5].map(i=>parseInt(color.slice(i,i+2),16)));
      const series = kit-art.colors.length-5;
      const print = !country && tv.prints[series >= 0 ? series+4 : kit-1], style = art.patterns[kit-5];
      const boot = tv.boots[boots-1], glove = keeper && tv.gloves[gloves-1];
      // Offline TV and the full receiver fit directly from the compact
      // swatches. The dongle branch above uses the pre-baked layers only.
      function fabric(name,rect) {
        if (!rect) return null;
        const saved = brushes[name];
        if (saved && saved.rect === rect && saved.source === atlas.image) return saved.image;
        tile.width=rect[2]*unit; tile.height=rect[3]*unit;
        c.drawImage(atlas.image,rect[0]*unit,rect[1]*unit,tile.width,tile.height,0,0,tile.width,tile.height);
        const image=c.getImageData(0,0,tile.width,tile.height);
        brushes[name]={rect,source:atlas.image,image};
        return image;
      }
      let photo,swatch,palm,sole;
      try {
        swatch=fabric("shirt",print);
        palm=glove && fabric("glove",tv.palms && tv.palms[gloves-7]);
        sole=boot && fabric("boot",tv.soles && tv.soles[boots-8]);
        tile.width=w; tile.height=h;
        c.drawImage(source,a[0]*k,a[1]*k,a[2]*k,a[3]*k,0,0,w,h);
        photo=c.getImageData(0,0,w,h);
      } catch (_) {
        // Some older webviews disallow readback of local pictures.
        return false;
      }
      const buf=photo.data, H=rig.height;
      const exposure=op.look === undefined ? 0 : player[1]/pose.normal-1;
      function near(x,y,p,r) {
        return p && (x-p[0])*(x-p[0])+(y-p[1])*(y-p[1]) < H*H*r*r;
      }
      const redChannel=keeper || !kit ? null : new Uint8Array(w*h);
      if(redChannel)for(let i=0;i<buf.length;i+=4){
        if(buf[i+3]>120 && buf[i]-buf[i+1]>98 && buf[i]-buf[i+2]>105)redChannel[i/4]=1;
      }
      const sample = [0,0,0];
      function finish(image,point,x,y,hand){
        const u=.5+(x-point[0])/H/(hand?.102:.091);
        const v=(hand?.5:1)+(y-point[1])/H/(hand?.114:.067);
        const n=4*(Math.round(share(u)*(image.width-1))+image.width*Math.round(share(v)*(image.height-1)));
        for(let k=0;k<3;k++)sample[k]=image.data[n+k];
        return sample;
      }
      for(let j=0;j<h;j++) {
        const y=dest[5]+(j+.5)*dest[7]/h, v=(y-rig.waist[1])/H;
        for(let i=0;i<w;i++) {
          const n=(j*w+i)*4;
          if(buf[n+3]<12)continue;
          const r=buf[n],g=buf[n+1],b=buf[n+2], x=dest[4]+(i+.5)*dest[6]/w;
          // Keep isolated warm compression pixels on bare skin out of the shirt mask.
          // A dark fold still belongs to the shirt when a nearby sample is saturated.
          const red=r>g*1.5 && r>b*1.52 && g-b<(r-g)*.3 && r-g>50;
          let coral=red && r-g>88;
          if(red && !coral && redChannel) {
            for(let q=Math.max(0,j-2);q<=Math.min(j+2,h-1) && !coral;q++){
              for(let f=Math.max(0,i-2);f<=Math.min(i+2,w-1);f++){
                if(redChannel[q*w+f]){coral=true;break;}
              }
            }
          }
          const navy=b>r*1.19 && b>g*1.08 && b-r>9;
          const purple=b>g*1.17 && b>r*.88 && b-g>8;
          let color, light=1;
          if ((boot || glove) && Math.min(r,g,b)>74 && Math.max(r,g,b)-Math.min(r,g,b)<52) {
            if(near(x,y,rig.held,.072))continue;
            if(glove && (near(x,y,rig.palms[0],.084)||near(x,y,rig.palms[1],.084))) {
              const band=((x+.58*y)*47/H)%1;
              const hand=rig.palms[near(x,y,rig.palms[0],.084)?0:1];
              color=palm ? finish(palm,hand,x,y,true) : glove[band<.12?0:band<.25?2:1];
            } else if (boot && (rig.feet ? near(x,y,rig.feet[0],.115)||near(x,y,rig.feet[1],.115) : v>(rig.slide ? .08 : .21))) {
              const stripe=((v+x*.16/H)*18+10)%1;
              const foot=rig.feet && rig.feet[near(x,y,rig.feet[0],.115)?0:1];
              color=sole && foot ? finish(sole,foot,x,y,false) : boot[stripe<.12?2:stripe<.35?0:3];
            }
            light=(r+g+b)/580;
          } else if(kit && (keeper?purple:coral||navy)) {
            const u=(rig.reverse?-1:1)*((x-rig.waist[0])/H+(rig.bow ? .78*v : 0))/.235;
            // During a dive the two feet can be at very different heights.
            // Measure the sock from its own sole, never from the screen horizon.
            let foot=1;
            if(rig.feet && v>0){
              for(let f=0;f<rig.feet.length;f++){
                const sole=rig.feet[f],dx=x-sole[0],dy=y-sole[1];
                foot=Math.min(foot,Math.sqrt(dx*dx+dy*dy)/H);
              }
            }
            const sock=(keeper || coral) && (foot < .298 || v>.27);
            const shirt=!sock && (keeper?v<(series>=0?.008:.07):coral&&v<.12), shorts=!shirt&&!sock;
            const t=shirt ? .7+v*2.1 : .12+v*2.25;
            light=Math.max(country&&shorts ? .57 : .32, Math.min(1.42,(r+g+b)/(keeper?225:navy?116:369)));
            if(country) {
              const ax=Math.abs(u)*100, py=t*160, seam=Math.abs(py-26+ax/3)<2.6;
              const panel=style==="panel" && (ax>37+.15*py && py<116 || Math.abs(py+u*31-114)<6);
              const band=style==="arc" && Math.abs(Math.hypot(100*u+46,py-29)-79)<7;
              const stripe=style==="grid" && (Math.abs((u*100+75)%19)<1.6 || Math.abs(py%19)<1.6);
              const rise=style==="rise" && Math.abs((py+ax/3+6)%32-30)<3;
              color=country[shorts?2:shirt?(seam || panel || band || Math.abs(py-110)<2?1:0):v>.32&&v<.341?1:0];
              if(shirt && (stripe||rise))light*=stripe?1.16:.82;
            } else if (print) {
              const dye=series>=0 ? tv.colors[series] : tv.boots[kit-1];
              if(series>=0 && !shirt){
                color=dye[shorts ? 2 : foot<.102 || foot>.24 && foot<.257 ? 1 : 0];
              } else if(sock){
                color=dye[foot<.102 ? 3 : foot>.24 && foot<.257 ? 2 : 1];
              } else if(shorts) {
                const piping=Math.abs(u)>.44 && Math.abs(u)<.48;
                color=dye[piping ? 1 : 0];
                light*=.84;
              } else {
                // Bilinear sampling keeps the fine diagonal threads continuous.
                const X=share(.5+u/1.5)*(swatch.width-1),Y=share(t)*(swatch.height-1);
                const x0=Math.floor(X),y0=Math.floor(Y),fx=X-x0,fy=Y-y0;
                const first=4*(y0*swatch.width+x0),right=4*(Math.ceil(X)-x0);
                const below=4*(Math.ceil(Y)-y0)*swatch.width,raw=swatch.data;
                for(let z=0;z<3;z++){
                  const i=first+z;
                  sample[z]=(raw[i]*(1-fx)+raw[i+right]*fx)*(1-fy)
                    +(raw[i+below]*(1-fx)+raw[i+below+right]*fx)*fy;
                }
                color=sample;
              }
            }
          } else if(exposure && !red && r>g+5 && g>b && r-b>12) {
            const delta=exposure*Math.min(1,r/68,Math.max(0,(250-r)/165));
            buf[n]+=85*delta;buf[n+1]+=72*delta;buf[n+2]+=54*delta;
          }
          if(color)for(let z=0;z<3;z++)buf[n+z]=color[z]*light+Math.max(0,light-1)*36;
        }
      }
      c.putImageData(photo,0,0);
    }
    entry.key = key; entry.source = source; entry.atlas = atlas.image;
    poses.unshift(entry);
    ctx.drawImage(tile,dest[4],dest[5],dest[6],dest[7]);
    if(op.look!==undefined) {
      const id=op.look%8, p=tv.hair[id], hair=art.hair[id], head=pose.head;
      ctx.drawImage(atlas.image,p[0]*unit,p[1]*unit,p[2]*unit,p[3]*unit,
        head[0]+hair[4]*head[2],head[1]+hair[5]*head[2],hair[6]*head[2],hair[7]*head[2]);
    }
    return true;
  }

  function dressed(ctx, op, pictures, sheet, cut, ratio) {
    const art = pictures.manifest.people, atlas = art && art.tv && pictures.sheet("PenaltyPeople");
    if (!atlas) return false;
    const player = art.players[op.look >> 3], cell = art.cells[op.sheet + "#" + op.frame];
    if (!cell || !player) return false;
    const woman = op.look !== undefined && player[0];
    const alt = woman && (op.sheet !== "PenaltyKickerJoy" || op.frame >= 6);
    const move = op.outfit && op.outfit[4] && op.sheet === "PenaltyKickerJoy" && op.frame >= 4;
    if (op.look === undefined && !move && !op.outfit[0] && !op.outfit[1] &&
        !(op.outfit[2] && op.sheet.startsWith("PenaltyOwnKeeper"))) return false;
    const id = move ? (woman ? "w" : "m") + op.outfit[4] : alt ? op.sheet : "";
    return fitted(ctx, op, pictures, art, atlas, art.special[id] || cell, player, id, sheet, cut, ratio);
  }

  function effect(ctx,pictures,op,frame,x,y,w,h) {
    const art=pictures.manifest.people, atlas=art && art.tv && pictures.sheet("PenaltyPeople");
    if (!atlas) return false;
    const effects=art.tv.effects[op.outfit[3]-1];
    if(!effects) return false;
    const a=effects[frame];
    const u=atlas.width/art.tv.size[0],v=atlas.height/art.tv.size[1];
    ctx.drawImage(atlas.image,a[0]*u,a[1]*v,a[2]*u,a[3]*v,x,y,w,h);
    return true;
  }

  function paintBall(ctx, op, k, X, Y, pictures) {
    const x = op.x * k + X, y = op.y * k + Y, r = op.r * k;
    if (!(r > 0)) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!pictures.brushes) { ctx.fillStyle = "rgb(230,235,242)"; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); return; }
    ctx.drawImage(pictures.brushes.light, x - r, y - r, r * 2, r * 2);
    if(op.outfit) effect(ctx,pictures,op,14,x-r,y-r,2*r,2*r);
    ctx.fillStyle = op.outfit && op.outfit[3]===4 ? "#ffdb91" : op.gear || "rgba(23,28,38,0.92)";
    ctx.beginPath();
    const size = 0.36;
    for (const patch of patches(op.roll, op.axis)) {
      // A five-sided patch, flattened toward the rim and kept inside it.
      const out = Math.atan2(patch.y, patch.x), co = Math.cos(out), si = Math.sin(out), flat = Math.max(0.12, patch.facing);
      for (let i = 0; i < 5; i += 1) {
        const a = i * 2 * Math.PI / 5, px = Math.cos(a) * size * flat, py = Math.sin(a) * size;
        let qx = patch.x + px * co - py * si, qy = patch.y + px * si + py * co;
        const far = Math.hypot(qx, qy);
        if (far > 0.99) { qx *= 0.99 / far; qy *= 0.99 / far; }
        if (i === 0) ctx.moveTo(x + qx * r, y + qy * r); else ctx.lineTo(x + qx * r, y + qy * r);
      }
      ctx.closePath();
    }
    ctx.fill();
    ctx.drawImage(pictures.brushes.dusk, x - r, y - r, r * 2, r * 2);
  }

  // Paints a scene on a canvas `width` x `height`. `pictures`: {plate(name), posts(name), layer(name), sheet(name)} each a
  // picture {image, width, height} or null, {manifest, set} and {brushes}. What had no picture is returned, by name.
  // stadium(index, plate) returns a complete wide photograph or null. A null clock keeps the sky still.
  // PenaltyOwnKeeperReady cell zero. The edges run through the gaps between
  // the sleeves and shorts, in the same 418 x 470 cell units as the phones.
  const sleeve = [0,144, 132,144, 165,177, 173,190, 170,222, 125,310, 0,310];
  const torso = [0,0, 418,0, 418,144, 286,144, 269,190, 248,222, 293,310, 418,310, 418,470,
                 0,470, 0,310, 125,310, 170,222, 149,190, 132,144, 0,144];
  function liveKeeper(ctx, arms, draw) {
    for (let part = -1; part <= 1; part++) {
      ctx.save();
      if (part) {
        const pivot = part < 0 ? 163 : 255;
        ctx.translate(pivot, 190);
        ctx.rotate(arms[part < 0 ? 0 : 1]);
        ctx.translate(-pivot, -190);
      }
      const mask = part ? sleeve : torso;
      ctx.beginPath();
      for (let i = 0; i < mask.length; i += 2) {
        const x = part > 0 ? 418 - mask[i] : mask[i];
        if (i === 0) ctx.moveTo(x, mask[i + 1]);
        else ctx.lineTo(x, mask[i + 1]);
      }
      ctx.closePath();
      ctx.clip();
      draw();
      ctx.restore();
    }
  }

  function paint(ctx, scene, width, height, pictures) {
    const missing = [], k = scene.camera.scale * width / STAGE.width, X = scene.camera.x * width / STAGE.width, Y = scene.camera.y * height / STAGE.height;
    const manifest = pictures.manifest || {}, set = pictures.set;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    const wide = pictures.stadium && pictures.stadium(ground(scene.stadium), scene.plate);
    const spec = scene.plate && manifest.plates ? manifest.plates[scene.plate] : null, plate = spec ? wide || pictures.plate(scene.plate) : null;
    const keeper = scene.plate === "PenaltyGoalmouth";
    const side = wide ? (keeper ? 520 : 256) : 0, top = wide ? 155 : 0;
    // The canvas has no clear pixels: what the plate doesn't cover is painted first.
    const covers = plate && X <= 0.5 && Y <= 0.5 && X + spec.size[0] * k >= width - 0.5 && Y + spec.size[1] * k >= height - 0.5;
    if (!covers) { ctx.fillStyle = rgba(DARK, 1); ctx.fillRect(0, 0, width, height); }
    for (const op of scene.ops) {
      switch (op.k) {
        case "p":
          if (!plate) { missing.push(op.name); break; }
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
          ctx.drawImage(plate.image, 0, 0, plate.width, plate.height, X - side * k, Y - top * k, (spec.size[0] + 2 * side) * k, (spec.size[1] + top) * k);
          if (wide && root.RallyAurora && scene.stadium && scene.stadium.moving) {
            root.RallyAurora.draw(ctx, SKY[scene.plate], X, Y - top * k, spec.size[0] * k, spec.size[1] * (1 + top / (keeper ? 282 : 133)) * k, pictures.seconds, scene.stadium.since);
          }
          break;
        case "n": {
          if (!(op.alpha > 0.01)) break;
          if (wide && (op.name === "PenaltyGoalmouthLeft" || op.name === "PenaltyGoalmouthRight")) break;
          const layer = pictures.layer(op.name);
          if (!layer) { missing.push(op.name); break; }
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = share(op.alpha);
          ctx.drawImage(layer.image, 0, 0, layer.width, layer.height, op.x * k + X, op.y * k + Y, op.w * k, op.h * k);
          if (op.outfit && op.outfit[5]>=0) {
            ctx.globalAlpha=1;
            effect(ctx,pictures,op,op.outfit[5]+2,op.x*k+X,op.y*k+Y,op.w*k,op.h*k);
          }
          break;
        }
        case "g": {
          const own = manifest.plates && manifest.plates[op.name], posts = own && own[set] ? pictures.posts(op.name) : null;
          if (!posts) { missing.push(op.name + "Posts"); break; }
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
          const r = posts.width / own[set].postsSize[0];
          own.posts.forEach((to, i) => { const from = own[set].posts[i]; ctx.drawImage(posts.image, from[0] * r, from[1] * r, from[2] * r, from[3] * r, to[0] * k + X, to[1] * k + Y, to[2] * k, to[3] * k); });
          break;
        }
        case "s":
          if (!(op.across > 0.5) || !pictures.brushes) break;
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = share(op.alpha);
          ctx.drawImage(pictures.brushes.shadow, (op.x - op.across) * k + X, (op.y - op.up) * k + Y, op.across * 2 * k, op.up * 2 * k);
          break;
        case "f": {
          if (!(op.alpha > 0.01)) break;
          const frame = frameOf(manifest, op.sheet, op.frame), cut = frame && frame[set], sheet = cut ? pictures.sheet(op.sheet) : null;
          if (!sheet) { missing.push(op.sheet + "/" + op.frame); break; }
          const r = sheet.width / manifest.sheets[op.sheet][set][0], m = op.m;
          ctx.globalAlpha = share(op.alpha);
          ctx.setTransform(m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k + X, m[5] * k + Y);
          const original = () => ctx.drawImage(sheet.image, cut[0] * r, cut[1] * r, cut[2] * r, cut[3] * r, cut[4], cut[5], cut[6], cut[7]);
          const draw = () => {
            if ((op.look === undefined && !op.outfit) || !dressed(ctx, op, pictures, sheet, cut, r)) original();
          };
          if (op.arms) liveKeeper(ctx, op.arms, draw);
          else draw();
          break;
        }
        case "t":
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.lineCap = "round";
          if (op.outfit && op.outfit[5]!==-2) {
            const s=op.width*k/25.5;
            ctx.save(); ctx.translate(op.x1*k+X,op.y1*k+Y);
            ctx.rotate(Math.atan2(op.y0-op.y1,op.x0-op.x1));
            const active=effect(ctx,pictures,op,Math.floor(Math.abs(op.x1+op.y1)/8)%2,-96*s,-96*s,286*s,192*s);
            ctx.restore();
            if(active)break;
          }
          for (const [wide, part] of [[1, 0.45], [0.6, 0.7]]) {
            ctx.strokeStyle = rgba([255, 255, 255], (op.alpha * part).toFixed(4));
            ctx.lineWidth = op.width * wide * k;
            ctx.beginPath(); ctx.moveTo(op.x0 * k + X, op.y0 * k + Y); ctx.lineTo(op.x1 * k + X, op.y1 * k + Y); ctx.stroke();
          }
          break;
        case "b": ctx.globalAlpha = 1; paintBall(ctx, op, k, X, Y, pictures); break;
        case "d":
          ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
          ctx.fillStyle = rgba(DARK, share(op.alpha).toFixed(4)); ctx.fillRect(0, 0, width, height);
          break;
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    return missing;
  }

  // The goal with nobody at it, where the phone lays it on a 16:9 screen (PenaltyArt.empty), under the cards.
  function emptyScene(manifest, plate) {
    const name = plate || "PenaltyGoal", size = manifest.plates[name].size, scale = Math.max(STAGE.width / size[0], STAGE.height / size[1]);
    return { plate: name, camera: { x: (STAGE.width - size[0] * scale) / 2, y: (STAGE.height - size[1] * scale) / 2, scale }, ops: [{ k: "p", name }] };
  }

  // MARK: Words

  const text = (value, plain) => (typeof value === "string" && value ? value.slice(0, 160) : plain || "");
  const kicks = (value) => (typeof value === "string" ? value.replace(/[^01]/g, "").slice(0, 40).split("").map((c) => c === "1") : []);
  // A side's last kicks as dots: true scored, false not, null still to come (PenaltyDots).
  function dots(taken, places) {
    const shown = taken.length > places ? taken.slice(taken.length - places) : taken, out = [];
    for (let i = 0; i < places; i += 1) out.push(i < shown.length ? shown[i] : null);
    return out;
  }
  const places = (value, plain) => (Number.isInteger(value) && value >= 1 && value <= 12 ? value : plain);

  // `one`: a round of one side's kicks (Striker, Goalkeeping), whose score is the first row alone.
  function matchWords(match) {
    const m = match || {};
    return { one: m.one === 1, eyebrow: text(m.eyebrow, "SOCCER · PENALTIES"), you: text(m.you, "YOU"), computer: text(m.computer, "COMPUTER"), places: places(m.places, 5), level: text(m.level), sudden: text(m.sudden, "Sudden death"),
      paused: text(m.paused, "Paused"), lost: text(m.lost, "Step back into the picture"), loading: text(m.loading, "Getting the stadium ready"),
      loadingDetail: text(m.loadingDetail, "The shootout starts on your phone; the TV joins in a moment.") };
  }

  // The score card, the line and the pause as they are now.
  function hudView(h, words) {
    const w = words || matchWords(null), v = h || {}, you = kicks(v.y), computer = kicks(v.c), paused = v.p === 1 || v.p === 2;
    const row = (name, taken, side) => ({ name, goals: taken.filter(Boolean).length, dots: dots(taken, w.places), kicking: v.k === side });
    return { rows: w.one ? [row(w.you, you, 1)] : [row(w.you, you, 1), row(w.computer, computer, 2)], foot: v.s === 1 ? ["", w.sudden.toUpperCase()] : ["LEVEL", w.level.toUpperCase()],
      line: paused ? "" : text(v.l), tone: v.t > 0 ? 1 : v.t < 0 ? -1 : 0, pause: paused ? (v.p === 2 ? w.lost : w.paused) : null };
  }

  function readyView(ready, words, loading) {
    const r = ready || {};
    if (loading) return { eyebrow: words.eyebrow, title: words.loading, detail: words.loadingDetail };
    return { eyebrow: text(r.eyebrow, "SOCCER · PENALTIES"), title: text(r.title, "Get ready on your phone"), detail: text(r.detail) };
  }

  function resultView(result) {
    const r = result || {}, you = kicks(r.y), computer = kicks(r.c), n = Math.min(12, Math.max(places(r.places, 5), you.length, computer.length));
    const count = (taken) => taken.filter(Boolean).length, side = (name, taken) => ({ name, goals: count(taken), dots: dots(taken, n) });
    // One side's kicks: how many of them, named by the title over it.
    const one = () => ({ name: "", goals: count(you) + "/" + you.length, dots: dots(you, n) });
    return { eyebrow: text(r.eyebrow, "SOCCER · PENALTIES"), title: text(r.title), won: r.won === 1, sides: r.one === 1 ? [one()] : [side(text(r.you, "YOU"), you), side(text(r.computer, "COMPUTER"), computer)],
      level: text(r.level).toUpperCase(), facts: text(r.facts) };
  }

  // MARK: Pictures

  // How a TV holds the pictures: which set, and how much smaller it decodes them (a 32-bit Chromecast's 854 canvas).
  function memoryPlan(device) {
    const d = device || {};
    if (d.weak) return { name: "weak", set: "small", resize: 0.667 };
    return Number(d.canvas) > 1280 ? { name: "tv", set: "full", resize: 1 } : { name: "dongle", set: "small", resize: 1 };
  }

  // Packed TVs have the compact texture. It is small enough for decoders that cannot resize.
  function peopleFile(manifest, plan) {
    if (!manifest.people || !manifest.people.tv) return null;
    // Deployed screens and older offline bundles can still hold the 3x version.
    const tv = manifest.people.tv;
    const scale = plan.set === "small" ? 1 : tv.fullScale === 2 ? 2 : 3;
    const [width, height] = tv.size.map(n => n * scale);
    return { key: "PenaltyPeople", url: manifest.sets[plan.set].folder + "PenaltyPeople.webp", width, height };
  }

  // Two lazy photographs per stadium. Their decoded area stays within the classic budget.
  function stadiumFiles(manifest, plan, index) {
    return Object.keys(SKY).map((name) => {
      const size = manifest.plates[name][plan.set].size, keeper = name === "PenaltyGoalmouth";
      const key = GROUNDS[index] + "-" + name.slice(7);
      const aspect = (keeper ? 2712 : 2184) / 1096;
      const height = Math.max(1, Math.floor(Math.sqrt(size[0] * size[1] / aspect) * plan.resize));
      return { key, name, url: "../aurora/" + key + ".webp", width: Math.floor(aspect * height), height, fit: plan.set !== "full" };
    });
  }

  // Every file of a plan, what a shootout opens with first: [{key, url, width, height}] (the size it is decoded at).
  function files(manifest, plan) {
    const folder = manifest.sets[plan.set].folder, out = [];
    const add = (name, size) => out.push({ key: name, url: folder + name + ".webp", width: Math.max(1, Math.round(size[0] * plan.resize)), height: Math.max(1, Math.round(size[1] * plan.resize)) });
    const first = ["PenaltyKickerReady", "PenaltyKeeperReady", "PenaltyKickerRun", "PenaltyKickerKick"], sheets = Object.keys(manifest.sheets);
    for (const name of Object.keys(manifest.plates)) { add(name, manifest.plates[name][plan.set].size); add(name + "Posts", manifest.plates[name][plan.set].postsSize); }
    for (const name of Object.keys(manifest.layers)) add(name, manifest.layers[name][plan.set]);
    for (const name of first.filter((n) => sheets.includes(n)).concat(sheets.filter((n) => !first.includes(n)))) add(name, manifest.sheets[name][plan.set]);
    out.sort((a, b) => (b.key === "PenaltyGoal") - (a.key === "PenaltyGoal"));
    return out;
  }

  // The game a message on the shootout's channel leaves the TV on (`current`: "cricket", "pickleball", "penalties" or
  // null): a view other than off, or a frame, is the shootout; its view going off while it is on is no game chosen again
  // (as pickleball's, SlipSparkReceiverCore.gameAfterPickleball).
  function gameAfter(current, message) {
    if (!message || typeof message !== "object") return current;
    if ((message.t === "view" && message.v && message.v !== "off") || message.t === "f") return "penalties";
    if (message.t === "view" && message.v === "off" && current === "penalties") return null;
    return current;
  }

  return { fitted, VERSION, LETTERS, STAGE, DARK, JUMP, GROUNDS, ground, stadiumFiles, wear, decodeOp, decodeFrame, blend, createPlayout, sceneAt, patches, brushes, paint, emptyScene, dots, matchWords, hudView, readyView, resultView, memoryPlan, files, peopleFile, frameOf, inHands, gameAfter };
});
