(function (root, factory) {
  const api = factory(typeof module === "object" && module.exports ? require("./receiver-game-core.js") : root.RallycadeGameCore);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadeBadmintonCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (game) {
  "use strict";

  // Badminton's drawing on the TV, apart from the page (receiver-badminton.js): what a phone's frame says (iOS
  // BadmintonWire, Android core BadmintonWire), the picture between two frames, and how each operation is painted, the twin
  // of iOS BadmintonPainter, over what every new game shares (receiver-game-core.js). Everything is in the pixels of a
  // 1280 x 720 screen: the court doesn't move, and where it lies is in the frame.
  const VERSION = 1;
  const looks = typeof module === "object" && module.exports ? require("./receiver-badminton-looks.js") : typeof window !== "undefined" && window.BadmintonLooks;
  const LETTERS = "psfntumqv";
  const { STAGE, DARK, number, text, lerp, share, people, rgba } = game;
  const WHITE = [255, 255, 255], GOLD = [255, 194, 82];
  // A player this far (the screen's pixels) from where the frame before had them was put there, not moved; and a shuttle
  // from where it was: further than the hardest smash goes between two frames at the slowest pace.
  const JUMP = 120, SHUTTLE_JUMP = 260;

  // MARK: A frame

  const who = (sheet) => (sheet.includes("Opponent") ? "far" : "near");
  const NEEDS = { p: 4, n: 4, s: 5, f: 7, t: 6, u: 5, m: 6, q: 6, v: 1 };

  // One operation, or null for one this receiver doesn't draw or that says nothing sensible.
  function decodeOp(op) {
    if (!Array.isArray(op) || typeof op[0] !== "string" || !Object.prototype.hasOwnProperty.call(NEEDS, op[0])) return null;
    const k = op[0], named = k === "f";
    if (named && (typeof op[1] !== "string" || !op[1])) return null;
    const v = op.slice(named ? 2 : 1).map(number);
    if (v.length < NEEDS[k] || v.slice(0, NEEDS[k]).includes(null)) return null;
    const c = (i) => v[i] / 100;
    switch (k) {
      case "p": case "n": return { k, x: c(0), y: c(1), w: c(2), h: c(3) };
      case "s": return { k, x: c(0), y: c(1), across: c(2), up: c(3), alpha: v[4] / 1000, of: v[5] === 1 ? "shuttle" : null };
      case "f": return { k, sheet: op[1], who: who(op[1]), frame: v[0], m: [v[1] / 10000, 0, v[2] / 10000, v[3] / 10000, c(4), c(5)], alpha: v[6] / 1000 };
      case "t": return { k, x0: c(0), y0: c(1), x1: c(2), y1: c(3), half: c(4), alpha: v[5] / 1000 };
      case "u": return { k, view: v[0], x: c(1), y: c(2), turn: v[3] / 1000, scale: v[4] / 10000 };
      case "m": return { k, x: c(0), y: c(1), across: c(2), up: c(3), near: v[4] === 1, width: c(5) };
      case "q": return { k, x: c(0), y: c(1), across: c(2), up: c(3), alpha: v[4] / 1000, width: c(5) };
      default: return { k, x: c(0) };
    }
  }

  // A frame's message as it is drawn: {n, s, o: [], h, scene: {ops}, skipped}. null for what is no frame.
  function decodeFrame(message) {
    const frame = game.readFrame(message, decodeOp);
    if (!frame) return null;
    const ops = frame.ops;
    // A player's shadows are just under them, several: soft ones on the floor, then two round each shoe that stands. The
    // shuttle's own says so.
    let whose = null;
    for (let i = ops.length - 1; i >= 0; i -= 1) {
      if (ops[i].k === "f") whose = ops[i].who;
      else if (ops[i].k !== "s") whose = null;
      else if (!ops[i].of) ops[i].of = whose || "shuttle";
    }
    const scene = { ops };
    if (looks && looks.valid(message.wear)) scene.wear = message.wear;
    return { n: frame.n, s: frame.s, o: [], h: frame.h, skipped: frame.skipped, scene };
  }

  // MARK: Between two frames

  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // The short way round from one angle to another.
  function turnTo(from, to) {
    let by = (to - from) % (Math.PI * 2);
    if (by > Math.PI) by -= Math.PI * 2; else if (by < -Math.PI) by += Math.PI * 2;
    return from + by;
  }

  // The scene `u` (0 to 1) of the way from `a` to `b`, two of a phone's frames one after the other: what both have moves
  // from one place to the other, in the order of the nearer one.
  function blend(a, b, u, manifest) {
    if (!b || !(u > 0)) return a;
    if (u >= 1) return b;
    const base = u < 0.5 ? a : b, other = base === a ? b : a, mine = base === a ? 1 - u : u;
    const blended = {}, done = new Set(), ops = [];
    for (const name of ["far", "near"]) blended[name] = game.blendPerson(people(a, name), people(b, name), u, manifest, JUMP);
    const mix = (op, match, keys) => { const out = Object.assign({}, op); for (const key of keys) out[key] = lerp(match[key], op[key], mine); return out; };
    const shuttle = (scene) => scene.ops.find((op) => op.k === "u") || null, one = shuttle(base), two = shuttle(other);
    // Hit from somewhere else altogether: two shuttles, never one between them.
    const flies = !!one && !!two && far(one, two) <= SHUTTLE_JUMP;
    // Each of a player's shadows goes with the same one of the other frame, while as many shoes stand in both.
    const shadows = (scene) => { const by = { shuttle: [], far: [], near: [] }; for (const op of scene.ops) if (op.k === "s") by[op.of].push(op); return by; };
    const here = shadows(base), there = shadows(other), twin = (op) => (here[op.of].length === there[op.of].length ? there[op.of][here[op.of].indexOf(op)] : null);
    for (const op of base.ops) {
      if (op.k === "f") {
        if (!done.has(op.who)) { done.add(op.who); blended[op.who].figures.forEach((figure) => ops.push(figure)); }
        continue;
      }
      const match = op.k === "s" ? twin(op) : other.ops.find((o) => o.k === op.k);
      if (op.k === "p" || op.k === "n") ops.push(op);
      else if (op.k === "s") {
        const together = op.of === "shuttle" ? flies : !blended[op.of].jumped;
        ops.push(match && together ? mix(op, match, ["x", "y", "across", "up", "alpha"]) : op);
      } else if (op.k === "u") {
        if (!match || !flies) { ops.push(op); continue; }
        const at = mix(op, match, ["x", "y", "scale"]);
        at.turn = lerp(turnTo(op.turn, match.turn), op.turn, mine);
        ops.push(at);
      } else if (op.k === "t") {
        ops.push(match && flies ? mix(op, match, ["x0", "y0", "x1", "y1", "half", "alpha"]) : Object.assign({}, op, { alpha: op.alpha * share(mine * 2 - 1) }));
      } else if (op.k === "v") ops.push(match && flies ? mix(op, match, ["x"]) : op);
      // The ring to step to, and the one that closes on it: another shuttle's is somewhere else.
      else ops.push(match && far(op, match) <= JUMP / 2 ? mix(op, match, op.k === "q" ? ["x", "y", "across", "up", "alpha", "width"] : ["x", "y", "across", "up", "width"]) : op);
    }
    return base.wear ? { ops, wear: base.wear } : { ops };
  }

  const sceneAt = (playout, local, manifest) => game.sceneAt(playout, local, manifest, blend);

  // MARK: Painting

  // The pictures made once by the page and laid down with a drawImage each: the round shadow on the floor, and a fast
  // shuttle's streak, white where the shuttle is and gone at its end. `make(width, height)` gives a canvas.
  const STREAK = { width: 128, height: 32 };
  function brushes(make) {
    const shadow = make(128, 128), streak = make(STREAK.width, STREAK.height);
    let c = shadow.getContext("2d");
    c.fillStyle = "#000";
    c.beginPath(); c.arc(64, 64, 63.5, 0, Math.PI * 2); c.fill();
    c = streak.getContext("2d");
    const fade = c.createLinearGradient(0, 0, STREAK.width, 0);
    fade.addColorStop(0, "rgba(255,255,255,1)"); fade.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = fade;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(STREAK.width, STREAK.height / 2); c.lineTo(0, STREAK.height); c.closePath(); c.fill();
    return { shadow, streak };
  }

  // Paints a scene on a canvas `width` x `height`. `pictures`: {plate(name), layer(name), sheet(name)} each a picture
  // {image, width, height} or null, {manifest, set} and {brushes}. What had no picture is returned, by name.
  function paint(ctx, scene, width, height, pictures) {
    const missing = [], k = width / STAGE.width, manifest = pictures.manifest || {}, set = pictures.set;
    const extra = scene.wear && pictures.appearance && pictures.appearance(scene.wear);
    if (extra && looks && !extra.painter) extra.painter = looks.painter();
    const outfit = extra && looks && extra.painter(scene.wear, extra.art, extra.image);
    const flat = () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; };
    // An ellipse on the floor.
    const ring = (op) => { ctx.beginPath(); ctx.ellipse(op.x * k, op.y * k, Math.max(0.1, op.across * k), Math.max(0.1, op.up * k), 0, 0, Math.PI * 2); };
    flat();
    const court = scene.ops.find((op) => op.k === "p"), plate = court ? pictures.plate("BadmintonCourt") : null;
    // The canvas has no clear pixels: what the court doesn't cover is painted first.
    const covers = plate && court.x * k <= 0.5 && court.y * k <= 0.5 && (court.x + court.w) * k >= width - 0.5 && (court.y + court.h) * k >= height - 0.5;
    if (!covers) { ctx.fillStyle = rgba(DARK, 1); ctx.fillRect(0, 0, width, height); }
    for (const op of scene.ops) {
      switch (op.k) {
        case "p": case "n": {
          const name = op.k === "p" ? "BadmintonCourt" : "BadmintonNetLayer", picture = op.k === "p" ? plate : pictures.layer(name);
          if (!picture) { missing.push(name); break; }
          flat();
          ctx.drawImage(picture.image, 0, 0, picture.width, picture.height, op.x * k, op.y * k, op.w * k, op.h * k);
          break;
        }
        case "s":
          if (!(op.across > 0.3) || !pictures.brushes) break;
          flat(); ctx.globalAlpha = share(op.alpha);
          ctx.drawImage(pictures.brushes.shadow, (op.x - op.across) * k, (op.y - op.up) * k, op.across * 2 * k, op.up * 2 * k);
          break;
        case "f": {
          const lacks = game.paintFigure(ctx, op, pictures, k, 0, 0);
          if (lacks) missing.push(lacks);
          else if (outfit && op.who === "near" && op.alpha > 0.01) outfit.player(ctx,op.sheet,op.frame);
          break;
        }
        case "t": {
          const dx = (op.x1 - op.x0) * k, dy = (op.y1 - op.y0) * k, long = Math.hypot(dx, dy);
          if (!(long > 1) || !(op.alpha > 0.01) || !pictures.brushes) break;
          ctx.globalAlpha = share(op.alpha);
          ctx.setTransform(dx / long, dy / long, -dy / long, dx / long, op.x0 * k, op.y0 * k);
          if (outfit && outfit.trail(ctx,long,op.half*k/0.75)) break;
          ctx.drawImage(pictures.brushes.streak, 0, 0, STREAK.width, STREAK.height, 0, -op.half * k, long, op.half * 2 * k);
          break;
        }
        case "u": {
          const spec = manifest.shuttle, cut = spec && spec[set + "Views"] && spec[set + "Views"][op.view], picture = cut ? pictures.sheet("BadmintonShuttle") : null;
          if (!picture) { missing.push("BadmintonShuttle/" + op.view); break; }
          const r = picture.width / spec[set][0], cork = spec.views[op.view].cork, c = Math.cos(op.turn) * op.scale * k, s = Math.sin(op.turn) * op.scale * k;
          ctx.globalAlpha = 1;
          ctx.setTransform(c, s, -s, c, op.x * k, op.y * k);
          if (outfit && outfit.bird(ctx,op.view,cork[0],cork[1])) break;
          ctx.drawImage(picture.image, cut[0] * r, cut[1] * r, cut[2] * r, cut[3] * r, cut[4] - cork[0], cut[5] - cork[1], cut[6], cut[7]);
          break;
        }
        // Where to step to: filled once the player is near enough.
        case "m":
          flat(); ring(op);
          ctx.fillStyle = rgba(WHITE, op.near ? 0.5 : 0.12); ctx.fill();
          ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineWidth = op.width * 2 * k; ctx.stroke();
          ctx.strokeStyle = rgba(WHITE, 0.95); ctx.lineWidth = op.width * k; ctx.stroke();
          break;
        case "q":
          flat(); ring(op);
          ctx.strokeStyle = rgba(GOLD, share(op.alpha).toFixed(3)); ctx.lineWidth = op.width * k; ctx.stroke();
          break;
        // The shuttle is above the picture: the phone's mark, as large on a TV as on its own screen.
        case "v":
          flat(); ctx.fillStyle = rgba(GOLD, 1);
          ctx.beginPath(); ctx.moveTo(op.x * k, 10 * k); ctx.lineTo((op.x - 13) * k, 30 * k); ctx.lineTo((op.x + 13) * k, 30 * k); ctx.closePath(); ctx.fill();
          break;
      }
    }
    flat();
    return missing;
  }

  // The court with nobody on it, where every match has it, under the cards.
  function emptyScene(manifest) {
    const op = (k, at) => ({ k, x: at[0], y: at[1], w: at[2], h: at[3] });
    return { ops: [op("p", manifest.plates.BadmintonCourt.at)] };
  }

  // MARK: Words

  const EYEBROW = "BADMINTON · BETA";
  function matchWords(match) {
    const m = match || {};
    return { eyebrow: text(m.eyebrow, EYEBROW), top: text(m.top, "YOU"), bottom: text(m.bottom, "COMPUTER"), band: text(m.band, "LEVEL"), level: text(m.level),
      hintSwipes: text(m.hintSwipes), hintCamera: text(m.hintCamera), paused: text(m.paused, "Paused"), lost: text(m.lost, "Step back into view"),
      loading: text(m.loading, "Getting the court ready"), loadingDetail: text(m.loadingDetail, "Play starts on your phone. The TV joins in a moment.") };
  }

  const points = (value) => (Number.isInteger(value) && value >= 0 && value < 10000 ? value : 0);

  // The score card, the last shot's word, the point's line, the hint and the pause as they are now.
  function hudView(h, words) {
    const w = words || matchWords(null), v = h || {}, paused = v.p === 1 || v.p === 2;
    const said = text(v.o);
    return { rows: [{ name: w.top, points: points(v.a), serving: v.s === 1 }, { name: w.bottom, points: points(v.b), serving: v.s === 2 }], foot: [w.band, w.level.toUpperCase()],
      callout: said ? { text: said, good: v.g === 1, going: v.e === 1 } : null,
      line: paused ? "" : text(v.l), detail: paused ? "" : text(v.d), tone: v.t === 1 || v.t === -1 ? v.t : 0,
      hint: paused ? "" : v.i === 1 ? w.hintSwipes : v.i === 2 ? w.hintCamera : "", pause: paused ? (v.p === 2 ? w.lost : w.paused) : null };
  }

  function readyView(ready, words, loading) {
    const r = ready || {};
    if (loading) return { eyebrow: words.eyebrow, title: words.loading, detail: words.loadingDetail };
    return { eyebrow: text(r.eyebrow, EYEBROW), title: text(r.title, "Get ready on your phone"), detail: text(r.detail) };
  }

  // A match's two scores, or practice's one number; and the four numbers under them.
  function resultView(result) {
    const r = result || {}, alone = r.b === undefined, stats = Array.isArray(r.stats) ? r.stats : [];
    const sides = [{ name: text(r.top, "YOU"), points: points(r.a), won: alone || r.won === 1 }].concat(alone ? [] : [{ name: text(r.bottom, "COMPUTER"), points: points(r.b), won: r.won !== 1 }]);
    return { eyebrow: text(r.eyebrow, EYEBROW), title: text(r.title), won: r.won === 1 || alone, sides, line: text(r.line), foot: [text(r.band, "LEVEL"), text(r.level).toUpperCase()],
      stats: stats.filter((s) => Array.isArray(s) && s.length === 2).slice(0, 4).map((s) => ({ name: text(s[0]), value: text(s[1]) })) };
  }

  // MARK: Pictures

  // Every file of a plan, what a match opens with first: [{key, url, width, height}] (the size it is decoded at).
  function files(manifest, plan) {
    const out = [], add = (name, size) => out.push(game.file(manifest, plan, name, size));
    const first = ["BadmintonReady", "BadmintonOpponentReady", "BadmintonOpponentServe", "BadmintonShuffle", "BadmintonOpponentShuffle"], sheets = Object.keys(manifest.sheets);
    add("BadmintonCourt", manifest.plates.BadmintonCourt[plan.set]);
    add("BadmintonNetLayer", manifest.plates.BadmintonNetLayer[plan.set]);
    add("BadmintonShuttle", manifest.shuttle[plan.set]);
    for (const name of first.filter((n) => sheets.includes(n)).concat(sheets.filter((n) => !first.includes(n)))) add(name, manifest.sheets[name][plan.set]);
    return out;
  }

  const gameAfter = (current, message) => game.gameAfter("badminton", current, message);

  return { VERSION, LETTERS, STAGE, DARK, JUMP, SHUTTLE_JUMP, decodeOp, decodeFrame, blend, turnTo, createPlayout: game.createPlayout, sceneAt, brushes, paint, emptyScene, matchWords, hudView, readyView, resultView,
    appearance(plan, wear) {
      if (wear && !looks.needsImage(wear)) return wear[3] ? { info:"looks.json" } : null;
      const n = wear && wear[1] >= 2 && wear[1] <= 4 ? wear[1] : "";
      // Keep the photographed kit at player density and within the complete
      // 22/48 MB working sets on Chromecast. Other three kits stay on disk.
      const scale = (plan.set === "small" ? .88 : 1) * plan.resize;
      return {key:"BadmintonLooks", url:"BadmintonLooks"+n+".webp", info:"looks.json",
        resize:scale < 1, width: Math.round(2048*scale), height: Math.round(2203*scale)};
    },
    memoryPlan: game.memoryPlan, files, frameOf: game.frameOf, gameAfter };
});
