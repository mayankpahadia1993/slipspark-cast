(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadePickleballCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  // Pickleball on the TV (receiver 74, Oct 27 2026; docs/design/CAST_SCENE.md
  // "Pickleball on the TV"). The phone sends each moment of its match as the
  // court's drawing operations (iOS PickleballCastScene, Android core
  // PickleballCastWire from PickleballCourtArt.scene), on a 1280 x 720 stage,
  // and the TV draws them with its own copies of the court photograph and the
  // keyed player sheets (CastReceiver/pickleball/, made by
  // scripts/pickleball/cast/export-receiver-art.sh).
  //
  // Numbers are whole: stage coordinates in tenths of a point, sheet pixels
  // in tenths, opacities in thousandths, a sprite's scale in ten-thousandths.
  //
  //   ["P", x, y, w, h]                         the court photograph in its rect
  //   ["S", x, y, w, h, a]                      a player's contact shadow (ellipse, black)
  //   ["p", sheet, frame, cx, cy, cw, ch, fx, fy, ax, ay, scale, mirrored, a]
  //                                             a sprite: the sheet's cell, its feet (cell pixels) at the anchor
  //   ["B", cx, cy, r, sx, sy, sw, sh, sa, tw, tx?, ty?]
  //                                             the ball: its shadow ellipse, a trail from (tx, ty) when fast
  //   ["N", a, x, y, w, h, x0, y0, x1, y1, ...] the photograph's net over a far ball: the plate's rect, the band
  //   ["F", cx, cy, r, a, blur]                 the contact flash (a glow)
  //   ["R", x, y, w, h, a, lw, arc?]            the contact ring and optional Arc sparks (locker 5)
  //   ["V", x, y, w, h]                         (receiver 78) a same-phone split screen's half: the ops after it, up
  //                                             to the next "V", are that half's, clipped to its rectangle; its "P" is
  //                                             that half's photograph
  const STAGE = { width: 1280, height: 720 };
  // The HUD's stage (receiver 75; the owner on 238: "Why is the scoreboard so
  // small now?"): phone height, 440 points tall and the TV's 16:9 wide, where
  // the phone's HUD keeps its sizes, scaled up to the TV, so the score bug,
  // banner and callout take the share of the screen they take on the phone
  // (as TVPickleballView's hudScale on an AirPlay TV).
  const HUD_STAGE = { width: 440 * 16 / 9, height: 440 };
  // Every court by its wire number (the "P" op's seventh value; shared/pickleball/tv-courts.json, the Locker's court row):
  // its pictures' names before "Wide.webp" / "Tall.webp" in pickleball/. 0 the classic court (PickleballCourt.webp), 1
  // Night Court; a number past the list (a newer phone's court) draws the classic court. Since Dec 1 2026 each venue's
  // Wide picture carries its floor (ice, sand, puddles...) as the phone's Ultra plate does (venue_ultra.py `tv_wide`).
  const COURTS = ["", "NightCourt", "venue-desert-sunset-", "venue-glow-night-", "venue-monsoon-lights-", "venue-snowy-mountain-",
    "venue-crosswind-roof-", "venue-ice-cavern-", "venue-sandstorm-canyon-", "venue-thunder-basin-", "venue-northern-lights-",
    "venue-crown-arch-", "venue-rio-sunset-", "venue-caldera-", "venue-ocean-dome-"];
  // (Receiver 129) Side by Side on a Chromecast dongle (CrKey on Linux: a 32-bit one or an Ultra) draws in the weak
  // plan: one opaque canvas that draws the two half courts' photographs itself. With the photographs as layers of their
  // own the Guest Room TV's Ultra drew a 90-second Side by Side stream at 25.7 a second (19.2 at worst, the 90th-percentile
  // gap up to 108 ms; Dec 5 2026), in the weak plan at 30.0 (24.8, 43 ms); one court (Quick Match, Doubles) keeps 29.5-30
  // either way. The phone's ready card says `split: 1` for Side by Side; a hello's `x.weak` (benches) still decides.
  function weakPlan(helloWeak, weakDongle, linuxDongle, split) {
    if (helloWeak === true || helloWeak === false) return helloWeak;
    return !!weakDongle || (!!split && !!linuxDongle);
  }
  // (Receiver 129) Doubles' plate: the tall plate widened to 16:9, the whole court and its four players. A "P" whose sixth
  // value is 2 draws it, as this court number (never a phone's: the court list ends long before it).
  const DOUBLES_COURT = 100;
  function courtFile(court, tall) {
    if (court === DOUBLES_COURT) return "PickleballCourtDoubles.webp";
    return court >= 1 && court < COURTS.length ? COURTS[court] + (tall ? "Tall.webp" : "Wide.webp")
      : (tall ? "PickleballCourtTall.webp" : "PickleballCourt.webp");
  }
  // 2 (receiver 78): play with friends: the players' names, sheets in each player's kit, and the split screen.
  const VERSION = 2;
  const BALL = { light: [245, 255, 140], body: [219, 240, 51], dark: [153, 173, 20] };
  const BALL_SPRITES = { ids: ["optic", "orange", "indoor", "tournament", "silent"], columns: 6, rows: 4, tile: 128 };
  const BALL_LOOKS = [
    BALL,
    { light: [255, 222, 122], body: [255, 152, 43], dark: [186, 74, 13] },
    { light: [255, 179, 115], body: [238, 116, 36], dark: [158, 51, 10] },
    { light: [234, 255, 131], body: [186, 245, 51], dark: [111, 169, 27] },
    { light: [255, 238, 147], body: [255, 205, 50], dark: [196, 138, 19] },
    { light: [228, 202, 255], body: [150, 122, 224], dark: [66, 41, 109] },
    { light: [246, 255, 154], body: [210, 234, 66], dark: [121, 136, 21] },
    { light: [255, 228, 164], body: [255, 151, 64], dark: [167, 74, 20] },
  ];
  const FLASH = [255, 245, 199];
  // Frames further apart than this are never blended (a pause, a redraw).
  const MAX_BLEND_GAP = 160;
  // How far behind the phone the TV draws: enough for a frame to arrive
  // (the trip and its jitter) and the next to blend toward.
  // Receiver 79 (dznf8p20, the owner on 274: "lagged a bit when it started
  // in chromecast, and then became better. Same for pickleball"): the TV's
  // own first-draw stalls counted as late arrivals and took the delay to
  // ~205 ms, and it came down 0.5 ms an animation frame (~15 ms a second),
  // so the picture sat ~300 ms behind the phone for the match's first ~20 s
  // (the bench on the owner's Ultra: 204 ms, 14 s to 70). Now it settles by
  // time, `up` and `down` ms a second; arrivals handled after the TV's page
  // had stalled (`stalled`), or in the match's first `warmup` ms, ask for
  // nothing; and its window is ~2 s of frames.
  // A contact's sound is asked for up to a frame (30 a second) and a little before the frame that shows it.
  const SOUND_AHEAD = 50;
  const DELAY = { start: 100, least: 60, most: 220, margin: 12, window: 60, up: 120, down: 40, warmup: 500 };

  const KINDS = new Set(["P", "S", "p", "B", "N", "F", "R", "V"]);
  // (Dec 6 2026, the owner: ship to production "without Pickleball Doubles and Side by Side") Side by Side and Doubles each
  // behind its server switch (features.pickleballSideBySide, features.pickleballDoubles), which the phone's hello passes on
  // as `modes: { sbs, dbl }` (1 on, 0 off). A mode the phone says is off is refused here too: the ready card says the TV
  // has no split screen (`ss`) or Doubles plate (`dbl`), and its frames, ready and result cards are not drawn. A hello
  // without `modes` (phones before it) leaves both as they were.
  function modesAllowed(modes) {
    const m = modes && typeof modes === "object" ? modes : {};
    return { sideBySide: m.sbs !== 0, doubles: m.dbl !== 0 };
  }
  // Whether a frame ("f") may be drawn: no split screen ("V" ops, the HUD's `sp`) with Side by Side off, no Doubles plate
  // (a "P" whose sixth value is 2, the HUD's DOUBLES) with Doubles off.
  function frameAllowed(frame, allowed) {
    if (!allowed || (allowed.sideBySide && allowed.doubles)) return true;
    const ops = frame && Array.isArray(frame.o) ? frame.o : [];
    const hud = frame && frame.h && typeof frame.h === "object" ? frame.h : null;
    if (!allowed.sideBySide && (ops.some((op) => Array.isArray(op) && op[0] === "V") || (hud && hud.sp === 1))) return false;
    if (!allowed.doubles && (ops.some((op) => Array.isArray(op) && op[0] === "P" && op[5] === 2) || (hud && hud.lt === "DOUBLES"))) return false;
    return true;
  }
  // Whether a view message's cards may show: Side by Side's ready card says `split: 1`; Doubles' cards' eyebrows name it.
  function viewAllowed(message, allowed) {
    if (!allowed || (allowed.sideBySide && allowed.doubles)) return true;
    const cards = [message && message.ready, message && message.result].filter((c) => c && typeof c === "object");
    if (!allowed.sideBySide && cards.some((c) => c.split === 1)) return false;
    if (!allowed.doubles && cards.some((c) => /\bDOUBLES\b/.test(String(c.eyebrow || "")))) return false;
    return true;
  }
  // A view message through the gate, `refused` carried from the last: a refused mode's ready card keeps its match view off
  // too (a match view carries no card to tell), until a card that is allowed (or none: "off") comes.
  function viewGate(message, allowed, refused) {
    const v = message && message.v;
    if (!viewAllowed(message, allowed)) return { show: false, refused: true };
    if (refused && v === "match") return { show: false, refused: true };
    return { show: true, refused: refused && v !== "ready" && v !== "off" && v !== "result" };
  }
  const n = (v) => Number(v) / 10;

  // A wire op as drawing values (stage points, 0–1 opacities).
  function decodeOp(op) {
    if (!Array.isArray(op) || !KINDS.has(op[0])) return null;
    switch (op[0]) {
      // (Receiver 96) a sixth value 1: the tall plate (a split screen's half filled by its court).
      // (Receiver 129) a sixth value 2: Doubles' plate (DOUBLES_COURT).
      case "P": return { kind: "P", x: n(op[1]), y: n(op[2]), w: n(op[3]), h: n(op[4]), tall: op[5] === 1, ...(op[6] === 1 ? { night: true } : {}), ...(Number.isInteger(op[6]) && op[6] >= 2 && op[6] < COURTS.length ? { court: op[6] } : op[5] === 2 ? { court: DOUBLES_COURT } : {}) };
      case "S": return { kind: "S", x: n(op[1]), y: n(op[2]), w: n(op[3]), h: n(op[4]), a: op[5] / 1000 };
      case "p": return { kind: "p", sheet: String(op[1]), frame: op[2] | 0, cx: n(op[3]), cy: n(op[4]), cw: n(op[5]), ch: n(op[6]),
        fx: n(op[7]), fy: n(op[8]), ax: n(op[9]), ay: n(op[10]), scale: op[11] / 10000, mirrored: op[12] === 1, a: op[13] / 1000 };
      case "B": return { kind: "B", cx: n(op[1]), cy: n(op[2]), r: n(op[3]), sx: n(op[4]), sy: n(op[5]), sw: n(op[6]), sh: n(op[7]),
        sa: op[8] / 1000, tw: n(op[9]), trail: op.length >= 12 && op[10] !== null ? { x: n(op[10]), y: n(op[11]) } : null,
        ...(op[12] === 1 ? { orange: true } : (op[12] >= 2 && op[12] <= 7 && Number.isInteger(op[12])) ? { look: op[12] } : {}),
        ...(Number.isInteger(op[13]) && op[13] >= 0 && op[13] < BALL_SPRITES.columns * BALL_SPRITES.rows &&
            BALL_SPRITES.ids[op[12]] ? { spriteFrame: op[13] } : {}) };
      case "N": {
        const band = [];
        for (let i = 6; i + 1 < op.length; i += 2) band.push({ x: n(op[i]), y: n(op[i + 1]) });
        return { kind: "N", a: op[1] / 1000, x: n(op[2]), y: n(op[3]), w: n(op[4]), h: n(op[5]), band };
      }
      case "F": return { kind: "F", cx: n(op[1]), cy: n(op[2]), r: n(op[3]), a: op[4] / 1000, blur: n(op[5]) };
      case "R": return { kind: "R", x: n(op[1]), y: n(op[2]), w: n(op[3]), h: n(op[4]), a: op[5] / 1000, lw: n(op[6]), ...(op[7] === 1 ? { arc: true } : {}) };
      case "V": return { kind: "V", x: n(op[1]), y: n(op[2]), w: n(op[3]), h: n(op[4]) };
    }
    return null;
  }

  // A split screen's halves (each "V" and the ops after it), or null for one court.
  function halves(ops) {
    if (!ops.some((op) => op && op.kind === "V")) return null;
    const out = [];
    for (const op of ops) {
      if (!op) continue;
      if (op.kind === "V") out.push({ rect: op, ops: [] });
      else if (out.length) out[out.length - 1].ops.push(op);
    }
    return out;
  }

  // What must be equal for two ops to blend number by number: the kind, and a
  // sprite's sheet, picture and mirroring; a ball with and without a trail differ.
  function opShape(op) {
    if (!Array.isArray(op)) return "";
    if (op[0] === "p") return "p" + op[1] + "/" + op[2] + "/" + op[12];
    if (op[0] === "B") return "B" + op.length + "/" + (op[12] ?? 0);
    if (op[0] === "N") return "N" + op.length;
    return op[0];
  }

  // Blends two frames' ops: those that match (same index, same shape) number
  // by number; the rest as the earlier frame has them. Different lists (a
  // ball appearing, a flash ending) draw the earlier frame's.
  function blendOps(a, b, u) {
    if (!b || u <= 0 || a.length !== b.length) return a;
    const out = new Array(a.length);
    for (let i = 0; i < a.length; i += 1) {
      const x = a[i], y = b[i];
      if (opShape(x) !== opShape(y)) { out[i] = x; continue; }
      const op = x.slice();
      for (let j = 1; j < x.length; j += 1) {
        const discrete = (x[0] === "p" && (j === 2 || j === 12)) || (x[0] === "B" && j >= 12) || (x[0] === "P" && j >= 5);
        if (!discrete && typeof x[j] === "number" && typeof y[j] === "number") op[j] = x[j] + (y[j] - x[j]) * u;
      }
      out[i] = op;
    }
    return out;
  }

  function blendPush(a, b, u) {
    if (!a) return null;
    if (!b) return a;
    return a.map((v, i) => v + (b[i] - v) * u);
  }

  // The p-th percentile (0..1).
  function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((x, y) => x - y);
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  // Each full frame already carries the live player, including any crossfade.
  // Swap that entire group (shadow + sprites) within its own viewport. A
  // layout change, doubles or an incomplete frame uses the normal playout.
  function playerGroups(ops) {
    const groups = [];
    let half = 0, views = 0;
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (!Array.isArray(op)) return null;
      if (op[0] === "V") half = views++;
      if (op[0] !== "p" || farSheet(op[1])) continue;
      const start = i && ops[i - 1][0] === "S" ? i - 1 : i;
      if (groups[half]) {
        if (groups[half].end !== i) return null;
        groups[half].end++;
      } else groups[half] = { start, end: i + 1 };
    }
    return groups.length === (views || 1) && groups.length <= 2 && groups[0] ? groups : null;
  }

  function livePlayers(ops, latest) {
    const from = playerGroups(latest), to = playerGroups(ops);
    if (!from || !to || from.length !== to.length) return ops;
    const next = ops.slice();
    for (let i = to.length - 1; i >= 0; i--) {
      next.splice(to[i].start, to[i].end - to[i].start, ...latest.slice(from[i].start, from[i].end));
    }
    return next;
  }

  function flash(frame) {
    return frame && frame.o.some(o => Array.isArray(o) && (o[0] === "F" && o[4] > 0 || o[0] === "R" && o[5] > 0));
  }

  // Stay within one missing frame. Only extrapolate a ball that kept its
  // depth slot and velocity through two intervals. The phone owns all hits.
  function flight(frames, extra) {
    const i = frames.length - 1, a = frames[i], b = frames[i - 1], c = frames[i - 2];
    if (!c || extra <= 0 || flash(a) || flash(b) || flash(c) ||
        a.o.length !== b.o.length || b.o.length !== c.o.length) return a.o;
    const dt = a.s - b.s, prior = b.s - c.s;
    if (dt < 12 || prior < 12 || dt > 85 || prior > 85) return a.o;
    extra = Math.min(extra, dt, 40);
    return a.o.map((op, j) => {
      if (op[0] !== "B" || op[3] <= 0) return op;
      const u = b.o[j], v = c.o[j];
      if (u[3] <= 0 || v[3] <= 0 || opShape(op) !== opShape(u) || opShape(op) !== opShape(v)) return op;
      const dx = (op[1] - u[1]) / dt, dy = (op[2] - u[2]) / dt;
      if (Math.hypot(dx - (u[1] - v[1]) / prior, dy - (u[2] - v[2]) / prior) > 1.5) return op;
      const lead = Math.min(extra, 450 / Math.hypot(dx, dy));
      const result = op.slice();
      for (const k of [1, 2, 4, 5, 10, 11]) {
        if (Number.isFinite(op[k]) && Number.isFinite(u[k])) result[k] += (op[k] - u[k]) * (lead / dt);
      }
      return result;
    });
  }

  // Frames on the phone's clock, shown `delay` behind it. `add(frame, local)`
  // as each arrives (local: the TV's performance.now()); `at(local)` the
  // frame to draw now. Before the phone's `sync`, the first frame's arrival
  // stands in for the clocks' offset.
  function createPlayout(options) {
    const keepMs = (options && options.keepMs) || 2000;
    const tv = root.RallycadeTVGame || require("./receiver-tv-game.js");
    const timing = tv.createDelay(DELAY);
    const queue = tv.createFrameWindow(keepMs), frames = queue.frames;
    let offset = null, provisional = null;
    let delay = DELAY.start;
    let fast = false, contact = -Infinity, contactAt = -Infinity;
    let lateCount = 0, received = 0;
    // The match's first arrival (`DELAY.warmup`).
    let firstLocal = null;
    function phoneTime(local) {
      const o = offset !== null ? offset : provisional;
      return o === null ? null : local - o;
    }
    return {
      get delay() { return delay; },
      get synced() { return offset !== null; },
      get frames() { return frames; },
      get counts() { return { received, late: lateCount }; },
      setOffset(value) { if (Number.isFinite(Number(value))) offset = Number(value); },
      phoneTime,
      // `stalled`: handled after the TV's page had stalled (its lateness is the
      // TV's own, not the trip's).
      add(frame, local, stalled) {
        if (!frame || !Number.isFinite(Number(frame.s)) || !Array.isArray(frame.o)) return false;
        const latest = frames[frames.length - 1];
        if (!latest || frame.s >= latest.s) {
          fast = frame.q === 1;
          if (!fast) { contact = -Infinity; }
          else if (latest && offset !== null && flash(frame) && !flash(latest)) {
            contact = frame.s;
            contactAt = Math.max(contact, phoneTime(local));
          }
        }
        received += 1;
        if (offset === null && provisional === null) provisional = local - frame.s;
        if (firstLocal === null) firstLocal = local;
        const arrived = phoneTime(local);
        if (arrived !== null && local - firstLocal >= DELAY.warmup) {
          const lateness = arrived - frame.s;
          timing.add(frame.s, local, lateness, offset !== null, stalled);
          if (!stalled && lateness > delay) lateCount += 1;
        }
        // A frame for a moment already held replaces it (the phone redrew it).
        queue.add(frame, frame.h);
        return true;
      },
      target(frameGap) { return timing.target(frameGap, fast && offset !== null); },
      settle(target, dt) { delay = timing.settle(delay, target, dt); return delay; },
      setDelay(value) { delay = value; },
      // The arrivals so far forgotten (receiver 97): those of a match's start came while the TV's page was busy loading and
      // warming its pictures, and their lateness, the TV's own, took the delay to ~215 ms for the match's first seconds.
      forgetLateness() { delay = DELAY.start; timing.reset(); lateCount = 0; firstLocal = null; },
      // Ms until the picture reaches the phone's moment `at` (negative: since it did), for the game's sound on the TV
      // (receiver-sound.js); null before the clocks have met. The same clock `at` draws by, turned round: in a fast game
      // the contact's own frame is shown as it arrives and the moments after it at three quarters of their pace, until the
      // usual delay is back. A sound can come a frame before its contact's picture, so its moment may be a little earlier.
      until(moment, local) {
        const now = phoneTime(local);
        if (now === null || !Number.isFinite(moment)) return null;
        const usual = moment + delay - now;
        if (!fast || contact === -Infinity || moment < contact - SOUND_AHEAD) return usual;
        return Math.min(usual, contactAt + Math.max(0, moment - contact) / 0.75 - now);
      },
      // The moment shown at `local`, the frame for it (blended) and how old
      // the picture is against the phone (`stale`, ms).
      at(local) {
        const now = phoneTime(local);
        if (now === null || !frames.length) return null;
        // Show the authoritative contact immediately, then rebuild the buffer
        // gradually. Holding a single impact frame for the entire delay stutters.
        const t = contact !== -Infinity && contact <= now ? Math.max(now - delay, contact + Math.max(0, now - contactAt) * 0.75) : now - delay;
        const index = queue.at(t);
        const a = frames[Math.max(0, index)];
        const b = index >= 0 ? frames[index + 1] : null;
        let u = 0;
        if (b && b.s - a.s <= MAX_BLEND_GAP) u = Math.max(0, Math.min(1, (t - a.s) / (b.s - a.s)));
        let ops = u > 0 ? blendOps(a.o, b.o, u) : a.o;
        if (fast && !b && index >= 0 && offset !== null) ops = flight(frames, t - a.s);
        const latest = frames[frames.length - 1];
        if (fast && latest !== a && now >= latest.s && now - latest.s <= 240 && !flash(a))
          ops = livePlayers(ops, latest.o);
        const push = u > 0 ? blendPush(a.k, b.k, u) : (a.k || null);
        const hud = queue.hud(Math.max(t, a.s));
        const shown = index >= 0 ? (b ? t : a.s) : a.s;
        return { moment: t, frame: a, ops, push, hud, stale: now - shown, ahead: frames.length - index - 1 };
      },
      reset() { fast = false; contact = -Infinity; queue.reset(); offset = null; provisional = null; delay = DELAY.start; timing.reset(); lateCount = 0; received = 0; firstLocal = null; }
    };
  }

  // MARK: Drawing

  // Where the court photograph sits: aspect fill anchored at the bottom
  // (PickleballCourtArt.plateLayout), for a stage of `width` x `height`.
  function plateLayout(plate, width, height) {
    const scale = Math.max(width / plate[0], height / plate[1]);
    const x = (width - plate[0] * scale) / 2, y = height - plate[1] * scale;
    return { x, y, w: plate[0] * scale, h: plate[1] * scale, scale };
  }

  function ellipse(ctx, x, y, w, h) {
    ctx.beginPath();
    if (ctx.ellipse) ctx.ellipse(x + w / 2, y + h / 2, Math.max(0, w / 2), Math.max(0, h / 2), 0, 0, Math.PI * 2);
    else ctx.arc(x + w / 2, y + h / 2, Math.max(0, w / 2), 0, Math.PI * 2);
  }

  const rgba = (c, a) => "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + Math.max(0, Math.min(1, a)).toFixed(4) + ")";

  // The ops' bounds (stage points), for clearing only what was drawn.
  function opBounds(op, plateRect) {
    switch (op.kind) {
      case "P": return { x: op.x, y: op.y, w: op.w, h: op.h };
      case "V": return null;
      case "S": case "R": {
        const pad = op.arc ? op.w * 0.65 + 4 : op.kind === "R" ? op.lw : 0;
        return { x: op.x - pad, y: op.y - pad, w: op.w + pad * 2, h: op.h + pad * 2 };
      }
      case "p": {
        const left = op.mirrored ? op.ax - (op.cw - op.fx) * op.scale : op.ax - op.fx * op.scale;
        return { x: left, y: op.ay - op.fy * op.scale, w: op.cw * op.scale, h: op.ch * op.scale };
      }
      case "B": {
        let x0 = Math.min(op.cx - op.r * 1.3, op.sx), y0 = Math.min(op.cy - op.r * 1.3, op.sy);
        let x1 = Math.max(op.cx + op.r * 1.3, op.sx + op.sw), y1 = Math.max(op.cy + op.r * 1.3, op.sy + op.sh);
        if (op.trail) { x0 = Math.min(x0, op.trail.x - op.tw); y0 = Math.min(y0, op.trail.y - op.tw); x1 = Math.max(x1, op.trail.x + op.tw); y1 = Math.max(y1, op.trail.y + op.tw); }
        return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      case "N": {
        const xs = op.band.map((p) => p.x), ys = op.band.map((p) => p.y);
        if (!xs.length) return null;
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      }
      case "F": { const r = op.r + op.blur * 2.5; return { x: op.cx - r, y: op.cy - r, w: r * 2, h: r * 2 }; }
    }
    return plateRect || null;
  }

  // Draws decoded ops into `ctx` (already scaled to stage points).
  // `picture(sheet)` answers {image, scale} (scale: the file's pixels per
  // phone sheet pixel) or null; `plate` the court photograph (an image) or
  // null. `withPlate` false leaves the "P" op to a layer under the canvas.
  // The courts with weather (iOS StadiumWeather, Android core StadiumWeather): rain on Monsoon Lights (4) and Thunder
  // Basin (9), snow on Snowy Mountain (5), dust on Sandstorm Canyon (8). Ice Cavern's frost and sparkle are in its picture.
  const WEATHER_COURTS = [4, 5, 8, 9];
  // Where a "P" op's weather draws (stage points), or null: its plate and the streaks' reach past it (a stroke runs
  // 0.042 of the plate's height right and 0.018 down from its head, its round cap half a line width more).
  // Dec 1 2026 (the owner on the Living Room TV's Ultra, Thunder Basin: "This is messed up on the tv. Phone is good"):
  // the layered canvas cleared only where the players and the ball had been, so each frame's rain stayed on it and 30
  // frames a second of streaks piled up into solid white columns over the whole court. The draw loop now clears this too.
  function weatherBounds(op) {
    if (!op || op.kind !== "P" || !WEATHER_COURTS.includes(op.court)) return null;
    const reach = op.h * 0.05;
    return { x: op.x - reach, y: op.y - reach, w: op.w + reach * 3, h: op.h + reach * 3 };
  }
  // `seconds` null draws no weather (a weak dongle, whose canvas repaints only where things moved).
  function drawWeather(ctx, op, seconds) {
    if (seconds === null || !WEATHER_COURTS.includes(op.court)) return;
    const rain = op.court === 4 || op.court === 9, dust = op.court === 8;
    const fraction = (value) => value - Math.floor(value);
    const cycle = fraction(seconds / 24);
    ctx.save();
    ctx.lineCap = "round";
    for (let layer = 0; layer < 2; layer += 1) {
      const count = rain ? 21 : 18;
      const depth = layer === 0 ? .66 : 1;
      ctx.lineWidth = Math.max(.5, op.h * (rain ? .0018 : .0035) * (layer === 0 ? .65 : 1));
      ctx.strokeStyle = (dust ? "rgba(240,194,122," : "rgba(214,237,255,") + (layer === 0 ? .28 : .46) + ")";
      ctx.beginPath();
      for (let i = layer * count; i < (layer + 1) * count; i += 1) {
        const rate = i % 3 + (rain ? 12 : 2);
        const sway = rain ? 0 : .016 * Math.sin(2 * Math.PI * (3 * cycle + i * .41));
        const x = op.x + op.w * fraction(i * .6180339887 + cycle * (dust ? 11 : 1) + sway);
        const y = op.y + op.h * fraction(i * .754877666 + rate * cycle);
        ctx.moveTo(x, y);
        ctx.lineTo(x + depth * op.h * (dust ? .042 : rain ? .005 : .0004), y + depth * op.h * (dust ? .004 : rain ? .018 : .0007));
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Northern Lights (10): its aurora moves over the photograph, behind the players and the ball, and brightens after a
  // point (RallyAurora, the same drawing as the cricket ground's).
  const AURORA_COURT = 10;
  // Where a "P" op's aurora draws (stage points), or null: cleared each frame, as the weather is.
  function auroraBounds(op) {
    return op && op.kind === "P" && op.court === AURORA_COURT ? { x: op.x, y: op.y, w: op.w, h: op.h } : null;
  }
  // The aurora's time (`seconds`, the TV's own clock) and the seconds since the last point, from the HUD's `pt` (the
  // phone's clock, as `moment` is; none from a phone that has not scored: -1). Null, the photograph alone, when the
  // phone's player asked for less motion (`rm`).
  function auroraView(h, moment, seconds) {
    if (h && h.rm === 1) return null;
    return { seconds, since: h && Number.isFinite(h.pt) && moment >= h.pt ? (moment - h.pt) / 1000 : -1 };
  }

  // Returns how many sprites it could not draw (pictures not loaded).
  // `tallPlate`: the tall photograph, for a "P" that names it and the "N" (its
  // net) after it. `aurora`: auroraView's, null for none (a weak dongle, less motion).
  function drawOps(ctx, ops, picture, plate, withPlate, tallPlate, nightWide, nightTall, ballAtlas, venueSource, weatherTime = 0, aurora = null) {
    let missing = 0;
    let clipped = false;
    const widePlate = plate;
    for (const op of ops) {
      if (!op) continue;
      switch (op.kind) {
        case "V":
          // A split screen's half: what follows stays inside it.
          if (clipped) ctx.restore();
          ctx.save();
          ctx.beginPath(); ctx.rect(op.x, op.y, op.w, op.h); ctx.clip();
          clipped = true;
          break;
        case "P":
          plate = (op.court && venueSource && venueSource(op.court, op.tall)) || (op.tall ? ((op.night && nightTall) || tallPlate || null) : ((op.night && nightWide) || widePlate));
          if (withPlate) {
            if (plate) ctx.drawImage(plate, op.x, op.y, op.w, op.h);
            else { ctx.fillStyle = "rgb(26,77,153)"; ctx.fillRect(op.x, op.y, op.w, op.h); }
          }
          drawWeather(ctx, op, weatherTime);
          if (aurora && op.court === AURORA_COURT) root.RallyAurora?.draw(ctx, op.tall ? "tall" : "wide", op.x, op.y, op.w, op.h, aurora.seconds, aurora.since);
          break;
        case "S":
          ctx.fillStyle = rgba([0, 0, 0], op.a);
          ellipse(ctx, op.x, op.y, op.w, op.h); ctx.fill();
          break;
        case "p": {
          const art = picture(op.sheet);
          if (!art || !art.image) { missing += 1; break; }
          const k = art.scale;
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, op.a));
          ctx.translate(op.ax, op.ay);
          if (op.mirrored) ctx.scale(-1, 1);
          ctx.drawImage(art.image, op.cx * k, op.cy * k, op.cw * k, op.ch * k, -op.fx * op.scale, -op.fy * op.scale, op.cw * op.scale, op.ch * op.scale);
          ctx.restore();
          break;
        }
        case "B": {
          const palette = BALL_LOOKS[op.orange ? 1 : op.look] ?? BALL;
          ctx.fillStyle = rgba([0, 0, 0], op.sa);
          ellipse(ctx, op.sx, op.sy, op.sw, op.sh); ctx.fill();
          if (op.trail) {
            ctx.save();
            ctx.strokeStyle = rgba(palette.body, 0.35); ctx.lineWidth = op.tw; ctx.lineCap = "round";
            ctx.beginPath(); ctx.moveTo(op.trail.x, op.trail.y); ctx.lineTo(op.cx, op.cy); ctx.stroke();
            ctx.restore();
          }
          const frame = op.spriteFrame;
          const atlas = op.r > 0 && frame !== undefined && ballAtlas?.(op.orange ? 1 : op.look ?? 0);
          if (atlas) {
            const { tile, columns } = BALL_SPRITES;
            const x = frame % columns * tile, y = Math.floor(frame / columns) * tile;
            ctx.drawImage(atlas, x, y, tile, tile, op.cx - op.r, op.cy - op.r, op.r * 2, op.r * 2);
            break;
          }
          const gx = op.cx - op.r * 0.35, gy = op.cy - op.r * 0.35;
          const gradient = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(0.01, op.r * 1.3));
          gradient.addColorStop(0, rgba(palette.light, 1)); gradient.addColorStop(0.5, rgba(palette.body, 1)); gradient.addColorStop(1, rgba(palette.dark, 1));
          ctx.fillStyle = gradient;
          ellipse(ctx, op.cx - op.r, op.cy - op.r, op.r * 2, op.r * 2); ctx.fill();
          break;
        }
        case "N": {
          if (!plate || op.band.length < 3) break;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(op.band[0].x, op.band[0].y);
          for (let i = 1; i < op.band.length; i += 1) ctx.lineTo(op.band[i].x, op.band[i].y);
          ctx.closePath(); ctx.clip();
          ctx.globalAlpha = op.a;
          ctx.drawImage(plate, op.x, op.y, op.w, op.h);
          ctx.restore();
          break;
        }
        case "F": {
          // StadiumCanvas.fillGlow: a disc blurred by `blur` as one radial gradient.
          const outer = Math.max(0.5, op.r + op.blur * 2.5);
          const at = (d) => Math.min(1, Math.max(0, d / outer));
          const gradient = ctx.createRadialGradient(op.cx, op.cy, 0, op.cx, op.cy, outer);
          const stops = [[0, 1], [op.r - op.blur * 2, 0.98], [op.r - op.blur, 0.84], [op.r, 0.5], [op.r + op.blur, 0.16], [op.r + op.blur * 2, 0.02], [outer, 0]];
          for (const [d, share] of stops) gradient.addColorStop(at(d), rgba(FLASH, op.a * share));
          ctx.fillStyle = gradient;
          ellipse(ctx, op.cx - outer, op.cy - outer, outer * 2, outer * 2); ctx.fill();
          break;
        }
        case "R":
          ctx.save();
          if (op.arc) {
            const r = op.w / 2, cx = op.x + r, cy = op.y + op.h / 2, width = Math.max(1, r * 0.055);
            ctx.beginPath();
            for (let i = 0; i < 8; i++) {
              const angle = i * Math.PI / 4 + 0.12 * (i % 3), dx = Math.cos(angle) * r, dy = Math.sin(angle) * r;
              const bend = i % 2 === 0 ? 1 : -1;
              const line = (x, y) => ctx.lineTo(cx + dx*x - dy*y, cy + dx*y + dy*x);
              ctx.moveTo(cx + 0.72*dx, cy + 0.72*dy);
              line(1.04, -0.16*bend); line(1.22, 0.06*bend); line(1.43, -0.04*bend);
              line(1.56 + 0.12*(i*7 % 5), 0.25*bend);
              if (i % 3 !== 1) {
                ctx.moveTo(cx + 1.22*dx - 0.06*bend*dy, cy + 1.22*dy + 0.06*bend*dx);
                line(1.20, 0.28*bend); line(1.50, 0.46*bend);
              }
            }
            ctx.lineJoin = "round";
            ctx.strokeStyle = rgba([0, 99, 255], op.a * 0.36); ctx.lineWidth = width * 6; ctx.stroke();
            ctx.strokeStyle = rgba([0, 161, 255], op.a); ctx.lineWidth = width * 2.8; ctx.stroke();
            ctx.strokeStyle = rgba([173, 255, 255], op.a * 1.25); ctx.lineWidth = width; ctx.stroke();
          }
          ctx.strokeStyle = rgba([255, 255, 255], op.a); ctx.lineWidth = op.lw;
          ellipse(ctx, op.x, op.y, op.w, op.h); ctx.stroke();
          ctx.restore();
          break;
      }
    }
    if (clipped) ctx.restore();
    return missing;
  }

  // MARK: The HUD

  const TONES = { good: "#ffc252", bad: "#ff8c80", call: "#fcf5de", neutral: "#fcf5de" };
  const CALLOUT_SECONDS = 1.2;

  // What the HUD shows at phone moment `t` (ms) from the phone's `h`:
  // { you, cpu, serving: "you"|"cpu", band: [title, value], banner?, callout? }.
  function bannerView(b) {
    if (!b || !b.tx) return undefined;
    return { text: String(b.tx), tone: TONES[b.tone] ? b.tone : "neutral", color: TONES[b.tone] || TONES.neutral,
      x: Number(b.x) || 0, y: Number(b.y) || 0, width: Number(b.w) || 340, fontSize: Number(b.f) || 16,
      // Receiver 134: a TV half's banner at its bottom (the phone's `yb`, its bottom edge; `ax`, the edge it holds).
      ...(b.yb !== undefined && b.yb !== null && Number.isFinite(Number(b.yb)) ? { bottom: Number(b.yb) } : {}),
      ...(b.ax === "l" || b.ax === "r" ? { hold: b.ax } : {}) };
  }

  // Receiver 127 (Dec 1 2026, the owner's photo on build 458 / receiver 126): Crosswind Roof's "Paused" chip drew "Pause" over
  // "d". The phone sizes the banner to its words in its own font (SF Rounded on an iPhone, the app's on Android) and sends that
  // width; the TV draws them in Nunito, which runs wider, and the card's 1 px border took 2 px more than the phone's chrome.
  // `overflow-wrap: anywhere` then split the word. Now the card is as wide as its words on the TV (never narrower than the
  // phone's width, never wider than its widest banner, at least the phone's), a word never splits, and it keeps the edge the
  // phone placed it against: the right edge under the controls, the left edge, or (a split screen's half) its centre.
  const BANNER_MAX = 340, BANNER_EDGE = 40;
  // Receiver 134 (Dec 8 2026, the owner: Side by Side's banner "just above that half's name tag"): a banner the phone placed
  // at a TV half's bottom (`bottom`, its bottom edge on the stage, and `hold`, the half's inner edge: "r" or "l") keeps that
  // bottom edge and that inner edge whatever its words take in the TV's font: a line more never reaches the name tag
  // below it, and it never grows across the middle.
  function bannerBox(b, stageWidth, stageHeight) {
    const width = Math.max(0, Number(b.width) || 0), x = Number(b.x) || 0, stage = Number(stageWidth) || HUD_STAGE.width;
    const box = { minWidth: width, maxWidth: Math.max(width, BANNER_MAX + 20), top: Number(b.y) || 0 };
    if (b.bottom !== undefined) { delete box.top; box.bottom = Math.max(0, (Number(stageHeight) || HUD_STAGE.height) - b.bottom); }
    const right = stage - (x + width);
    if (b.hold === "r") return Object.assign(box, { anchor: "right", right: Math.max(0, right) });
    if (b.hold === "l") return Object.assign(box, { anchor: "left", left: x });
    if (right <= BANNER_EDGE) return Object.assign(box, { anchor: "right", right: Math.max(0, right) });
    if (x <= BANNER_EDGE) return Object.assign(box, { anchor: "left", left: x });
    return Object.assign(box, { anchor: "centre", centre: x + width / 2 });
  }

  // The banner's left edge once drawn `drawn` wide: against its anchor, never off the stage.
  function bannerLeft(box, drawn, stageWidth) {
    const stage = Number(stageWidth) || HUD_STAGE.width, width = Math.max(0, Number(drawn) || 0);
    const left = box.anchor === "right" ? stage - box.right - width : box.anchor === "centre" ? box.centre - width / 2 : box.left;
    return Math.max(0, Math.min(stage - width, left));
  }

  function calloutView(c, t) {
    if (!c || !c.tx || !Number.isFinite(Number(c.at))) return undefined;
    const age = (t - Number(c.at)) / 1000;
    if (age < 0 || age >= CALLOUT_SECONDS) return undefined;
    const parts = String(c.tx).split(" · ");
    const grade = parts.slice(1).join(" · ");
    return { title: parts[0], grade, good: grade === "Perfect" || grade === "Good", leading: c.l === 1,
      alpha: Math.max(0, Math.min(1, age / 0.12, (CALLOUT_SECONDS - age) / 0.35)), lift: -8 * Math.min(1, age / 0.2) };
  }

  // A score row's name: the phone's (a friend's, "PLAYER 1"), or the computer match's own.
  const rowName = (names, i, fallback) => Array.isArray(names) && typeof names[i] === "string" && names[i] ? names[i].slice(0, 16) : fallback;

  function hudView(h, t) {
    if (!h) return null;
    const view = {
      you: Number(h.you) || 0, cpu: Number(h.cpu) || 0, serving: h.srv === "c" ? "cpu" : "you",
      band: [String(h.lt || "LEVEL"), String(h.lv || "")],
      names: [rowName(h.nm, 0, "YOU"), rowName(h.nm, 1, "COMPUTER")], split: h.sp === 1
    };
    const banner = bannerView(h.ban), banner2 = bannerView(h.ban2);
    if (banner) view.banner = banner;
    if (banner2) view.banner2 = banner2;
    const callout = calloutView(h.call, t), callout2 = calloutView(h.call2, t);
    // Receiver 108: the two-player split screen's words (receiver-split.js splitView reads them).
    if (h.ss && typeof h.ss === "object") view.screen = h.ss;
    if (callout) view.callout = callout;
    if (callout2) view.callout2 = callout2;
    return view;
  }

  // MARK: Words of the cards

  // The ready card (the setup on the phone, and the court still loading).
  function readyView(ready, loading) {
    const r = ready || {};
    return {
      eyebrow: String(r.eyebrow || "PICKLEBALL · SINGLES · BETA"),
      title: loading ? "Getting the court ready" : String(r.title || "Get ready on your phone"),
      detail: loading ? "The match starts on your phone; the TV joins in a moment." : String(r.detail || "Step into view, then raise a hand to start."),
      line: String(r.line || "")
    };
  }

  // The result card: the phone's result screen's words (PickleballResultText).
  function resultView(result) {
    const r = result || {};
    const stats = Array.isArray(r.stats) ? r.stats.filter((s) => Array.isArray(s) && s.length >= 2).slice(0, 6).map((s) => ({ title: String(s[0]), value: String(s[1]) })) : [];
    // Which score is crowned: the winner's. A match ended early (`early`, from phones that say so) has no winner, so
    // neither is, whoever was ahead; without the flag (an older phone) the far side is crowned when ahead, as before.
    const you = Number(r.you) || 0, cpu = Number(r.cpu) || 0, won = r.won === 1, early = r.early === 1;
    return {
      eyebrow: String(r.eyebrow || ""), headline: String(r.headline || "Match over"),
      you, cpu, won, early, crowned: early ? null : won ? "you" : cpu > you ? "cpu" : null,
      names: [rowName(r.names, 0, "YOU"), rowName(r.names, 1, "COMPUTER")],
      story: String(r.story || ""), coaching: String(r.coaching || ""), stats
    };
  }

  // MARK: Pictures

  // The Creator paddle (Nov 26 2026, docs/creator-kit.md "Creator paddle (pickleball)", shared/pickleball/paddle-looks.json):
  // the player's sheets with the gold paddle laid on, under the sheet's name and its kit's with "Creator" after them
  // ("PickleballDinkCreator", Player 2's "PickleballDinkCoralCreator"), marked `paddle` in the manifest. A phone whose
  // player owns the paddle names them (`sheets`) when this TV's ready says `paddle: 1`, and draws its player with them.
  const PADDLE_SUFFIX = "Creator";
  // The sheet a paddle's sheet is made from ("PickleballDinkCoralCreator" -> "PickleballDinkCoral"), else the name.
  const SERIES = ["Relay", "Sorbet", "Checkmate", "Summit", "Hibiscus", "Mirage", "Porcelain", "Pulse", "Eclipse", "Plumage"];
  const FINISHES = ["Pearl", "Prism", "Riptide", "Kestrel", "Arc", ...SERIES];
  function plainSheet(name) {
    const text = String(name);
    for (const finish of FINISHES) {
      if (text.length > finish.length && text.endsWith(finish)) return text.slice(0, -finish.length);
    }
    if (text.length > 2 && text.endsWith("UV")) return text.slice(0, -2);
    if (text.length > 6 && text.endsWith("Sunset")) return text.slice(0, -6);
    if (text.length > 4 && text.endsWith("Foam")) return text.slice(0, -4);
    return text.length > PADDLE_SUFFIX.length && text.endsWith(PADDLE_SUFFIX) ? text.slice(0, -PADDLE_SUFFIX.length) : text;
  }

  // Resolve only approved near sheets and suffixes. A mixed outfit needs at
  // most two transparent layers over one existing sheet, also on a weak TV.
  const PRINT_SHEET = new RegExp("^(Pickleball(?:Forehand|Backhand|Dink|Overhead|Volley|Serve|Shuffle)(?:Female)?)" +
    "(Coral|KestrelKit|RiptideKit|" + SERIES.join("Kit|") + "Kit)?(Foam|Sunset|UV|Creator|" + FINISHES.join("|") + ")?$");
  function printSheet(name) {
    const match = PRINT_SHEET.exec(name);
    if (!match) return null;
    const [, asset, outfit, finish] = match, layers = [], tiles = {};
    const kit = outfit && outfit.replace("Kit", "");
    if (SERIES.includes(kit)) tiles.outfit = kit.toLowerCase() + "-kit";
    else if (outfit) layers.push(asset + "-" + kit.toLowerCase() + "-kit");
    const paddle = ["Foam", "Sunset", "Riptide", "Kestrel"].includes(finish);
    if (SERIES.includes(finish) || finish === "Arc") tiles.paddle = finish.toLowerCase();
    if (paddle) layers.push(asset + "-" + finish.toLowerCase());
    const base = asset + (outfit === "Coral" ? "Coral" : "") + (paddle || tiles.paddle ? "" : finish || "");
    if (tiles.outfit || tiles.paddle) return { asset, base, layers, tiles };
    return layers.length ? { asset, base, layers } : null;
  }

  // One full-resolution map covers every outfit and paddle. Apply the
  // selected tiles together before downsampling the layer for small TVs.
  function paintMap(map, outfit, paddle) {
    for (let i = 0; i < map.length; i += 4) {
      if (!map[i + 3]) continue;
      const light = map[i + 2], ink = light & 128 ? paddle : outfit;
      if (!ink) { map[i + 3] = 0; continue; }
      const texel = (map[i + 1] * 256 + map[i]) * 4;
      for (let c = 0; c < 3; c++) map[i + c] = ink[texel + c] * (light & 127) / 80;
    }
  }

  // The pictures a look needs (manifest.json `sheets`, each with its `look`).
  // Receiver 78: and the sheets the phone names (`sheets`: a friend's look, each player's kit), those the TV has.
  // The Creator paddle: its sheets only when named, each in place of the sheet it is made from (unless that is named
  // too), so a match in the paddle holds no more pictures than one without it.
  function sheetsFor(manifest, look, named) {
    const sheets = (manifest && manifest.sheets) || {};
    const want = new Set(Object.keys(sheets).filter((name) => sheets[name].look === (look === "woman" ? "woman" : "man") && !sheets[name].kit && !sheets[name].paddle));
    const asked = Array.isArray(named) ? named.filter((name) => {
      if (typeof name !== "string") return false;
      const print = printSheet(name);
      return sheets[name] || (print && sheets[print.base]);
    }) : [];
    for (const name of asked) want.add(name);
    for (const name of asked) {
      const plain = plainSheet(name);
      const print = printSheet(name);
      if (print && !sheets[name] && !asked.includes(print.asset)) want.delete(print.asset);
      if (plain !== name && !asked.includes(plain)) want.delete(plain);
      // Riptide and Kestrel play against Navy. Their eight opponent
      // sheets replace the setup photos, unless both are on the court.
      if (farSheet(name) && name.endsWith("Navy")) {
        const original = name.slice(0, -4);
        if (!asked.includes(original)) want.delete(original);
      }
    }
    return [...want].sort();
  }

  // Whether a frame handled `sinceTick` ms after the TV's last animation frame says nothing of the trip (the playout's
  // `stalled`): handled long after that frame (`STALLED.ms`: the page was held up, receiver 79), or, on a weak dongle
  // (receiver 106), within `STALLED.after` ms of an animation frame that ended a stall of the TV's own (`lastTickGap`, the
  // gap before it, `STALLED.gap` or more): the frames the TV held up while it froze, handled once it drew again.
  const STALLED = { ms: 60, gap: 400, after: 300 };
  function arrivalStalled(sinceTick, lastTickGap, weak) {
    if (!(sinceTick >= 0)) return false;
    if (sinceTick > STALLED.ms) return true;
    return !!weak && lastTickGap >= STALLED.gap && sinceTick < STALLED.after;
  }

  // Where a sheet's file is and its scale (the file's pixels per phone sheet pixel, which the drawing commands name).
  // Receiver 106: a weak dongle (a 32-bit Chromecast, the weak plan) loads the smaller copy in small/ when the manifest
  // has one (`small`: its scale and size); other TVs, and manifests without it, the sheet itself. Null with no spec.
  // Receiver 112: the far player's sheets (drawn at most 0.20 of a phone sheet pixel in every recorded match, against
  // the near player's 0.66), which every TV loads from small/ at 0.2 (receiver-pickleball.js `farSmall`).
  function farSheet(name) { return /^PickleballOpponent/.test(String(name)); }
  // Receiver 133 (Dec 8 2026, the owner said yes to a sharper far player once Side by Side's halves are zoomed 1.25x):
  // where the far player's sheets come from. A Chromecast dongle (CrKey on Linux: a 32-bit one or an Ultra) keeps the
  // small copies (receiver 112: the Ultra let a look's full sheets go and stalled decoding them again); other TVs (an
  // Android or Google TV, whose 1920 canvas drew the small copies 1.5x up, 1.9x in a zoomed half) load the full sheets
  // (0.4 of a phone sheet pixel). The weak plan loads small/ for every sheet whatever this says. A hello's `x.far`
  // (benches) decides: 0 the full sheets, 1 the small ones.
  function farSmall(helloFar, weakDongle, linuxDongle) {
    if (helloFar === 0) return false;
    if (helloFar === 1) return true;
    return !!weakDongle || !!linuxDongle;
  }
  function sheetFile(spec, weak) {
    if (!spec) return null;
    const small = weak && spec.small && Number(spec.small.scale) > 0 ? spec.small : null;
    return small ? { folder: "small/", scale: Number(small.scale) } : { folder: "", scale: Number(spec.scale) || 1 };
  }

  return {
    STAGE, HUD_STAGE, COURTS, DOUBLES_COURT, courtFile, weakPlan, modesAllowed, frameAllowed, viewAllowed, viewGate, WEATHER_COURTS, weatherBounds, AURORA_COURT, auroraBounds, auroraView, VERSION, DELAY, MAX_BLEND_GAP, CALLOUT_SECONDS, BALL, BALL_SPRITES,
    decodeOp, halves, opShape, blendOps, blendPush, percentile, createPlayout, plateLayout, opBounds, drawOps, hudView, readyView, resultView,
    bannerBox, bannerLeft, sheetsFor, sheetFile, farSheet, farSmall, STALLED, arrivalStalled, PADDLE_SUFFIX, plainSheet, printSheet, paintMap
  };
});
