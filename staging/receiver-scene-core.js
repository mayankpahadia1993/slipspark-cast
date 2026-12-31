(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.RallycadeSceneCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // The phone draws the stadium into a 1280 x 720 stage and sends each moment
  // as drawing commands (SlipSpark/Services/CastScene/StadiumSceneRecorder.swift).
  // Coordinates are tenths of a stage point, matrices' linear parts
  // ten-thousandths, opacities thousandths: all whole numbers, so two frames
  // of the same shapes blend number by number.
  const STAGE = { width: 1280, height: 720 };
  // "B" marks where the live batter goes (receiver 51): the phone draws the
  // frame ahead but the batter for now, in its own message ("b").
  const OPS = new Set(["f", "s", "i", "t", "L", "l", "B", "A"]);
  // Fields that name things rather than measure them: never blended, and a
  // difference means the frames are not the same shapes.
  const DISCRETE = {
    f: [2, 3, 6, 7, 8],
    s: [2, 3, 9, 10],
    i: [2, 3, 5, 6, 7],
    t: [2, 3, 5, 6, 10],
    L: [2, 3, 4],
    l: [],
    A: [2, 5, 6, 7, 9],
    B: []
  };
  // Frames further apart than this are not blended: something happened between.
  const MAX_BLEND_GAP = 120;
  // Frames kept behind the one on screen, and the most queued ahead.
  const MAX_QUEUE = 90;

  function isArray(value) { return Array.isArray(value); }

  // MARK: The bowler's-end inset (Oct 20 2026, ready's `inset: 1`)

  // The phone sends the inset as one command (iOS BowlerEndInsetArt.command,
  // Android core BowlersEndInset.command): ["N", A, [x, y, w, h], plate key,
  // parts far to near], its ~17 drawing commands a frame having taken the
  // Cast channel past 300 KB/s. Drawn here as the phone draws it: the
  // backing, the plate's view, the parts, the frame and its label. Parts:
  // ["i", key, matrix, A] a picture; ["e", [cx, cy, rx, ry], C] a filled
  // ellipse; ["w", [x, y, height, gap, width, outline, bail], splay, bails]
  // the stumps; ["o", [cx, cy, r, ring], [sx, sy]] the ball and its shadow. From Nov 19 2026 the phone also sends the
  // wood wicket, ["k", [[ax, ay, bx, by, wa, wb, spike] x 3], [[ax, ay, bx, by, w] x 2], look]: each stump from its foot
  // (or its spike's tip once knocked out) to its top, each bail from its short end on middle stump to its long end,
  // varnished ash (look 0) or LED plastic (1); a command with it skips its "w" (core BowlersEndCommand.wood).
  // A frame whose inset is unchanged says ["n"]: the last command's drawing, kept here (frames are read in the
  // order the phone sent them; it sends the command whole after a redraw, a lost frame and every 15 frames).
  let heldInset = null;
  let heldInsetAt = 0;
  let insetBetween = [];

  // A frame that said "~", `u` of the way from the command before it to the one after: each command whose shape is
  // the same (the same pictures, the same paths) drawn between the two, number by number; any other as before.
  function interpolateInset(waiting, from, fromAt, to, toAt) {
    if (from.length !== to.length || !(toAt > fromAt)) return;
    const u = Math.max(0, Math.min(1, (waiting.s - fromAt) / (toAt - fromAt)));
    for (let index = 0; index < from.length; index += 1) {
      const a = from[index], b = to[index];
      if (shapeKey({ o: [a], fl: [], cl: [] }) !== shapeKey({ o: [b], fl: [], cl: [] })) continue;
      const discrete = DISCRETE[a[0]] || [];
      const op = new Array(a.length);
      op[0] = a[0];
      for (let field = 1; field < a.length; field += 1) op[field] = discrete.indexOf(field) >= 0 ? a[field] : blendValue(a[field], b[field], u);
      waiting.ops[waiting.start + index] = op;
    }
  }
  const INSET_PLATE_WIDTH = 660;
  const INSET_INK = [18, 43, 38];
  const INSET_CREAM = [252, 245, 222];
  // The wood wicket's varnished ash (shared/stadium/wicket.json look.wood, warmed as core WicketArt tints it): its dark
  // rim, its light tone, its shade and the soil on a knocked-out stump's spike; the LED look's plastic.
  const WOOD = { rim: [128, 105, 64], light: [228, 209, 160], shade: [154, 127, 82], soil: [94, 64, 38] };
  const PLASTIC = { rim: [14, 31, 76], light: [31, 69, 168], shade: [22, 48, 118], soil: [94, 64, 38] };
  const INSET_BALL = [[0, [255, 107, 92, 1000]], [500, [255, 92, 82, 1000]], [1000, [128, 20, 20, 1000]]];

  function insetEllipse(cx, cy, rx, ry) {
    const k = 0.5523;
    return ["MCCCCZ", [cx + rx, cy, cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry, cx - rx * k, cy + ry, cx - rx, cy + ry * k,
      cx - rx, cy, cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry, cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy]
      .map((v) => Math.round(v * 10))];
  }

  function insetRounded(x, y, w, h, r) {
    const k = 0.5523;
    return ["MLCLCLCLCZ", [x + r, y, x + w - r, y, x + w - r + r * k, y, x + w, y + r - r * k, x + w, y + r, x + w, y + h - r,
      x + w, y + h - r + r * k, x + w - r + r * k, y + h, x + w - r, y + h, x + r, y + h, x + r - r * k, y + h, x, y + h - r + r * k,
      x, y + h - r, x, y + r, x, y + r - r * k, x + r - r * k, y, x + r, y].map((v) => Math.round(v * 10))];
  }

  // MARK: The batter's kit (receiver 73, Oct 25 2026)
  //
  // A command whose batter is dressed ends with his look (iOS
  // BowlerEndKitArt.receiverLook, Android core BowlerKit.receiverLook):
  // [fabric, trim, grip], each [r, g, b] in thousandths of sRGB or 0 for as
  // photographed. Each batter frame is then drawn dyed (receiver-scene.js
  // `dress`) through its masks (kit-masks-bowler-end-*: red the shirt and
  // trousers, green the collar and the sleeves' hems, blue the black grip),
  // as both phones dye their own: the colour multiplied in by each pixel's
  // share of cloth, the grip laid over the rubber. Before, every TV drew him
  // in the whites whoever was batting.
  const GRIP_OPACITY = 0.88;
  const GRIP_SHADE = [0.55, 0.9];

  function filmStyle(value) {
    return ["alpine-puffer", "street-casual", "monsoon-shell"].includes(value) ? value : "";
  }

  // The look as one string ("740,110,160|980,860,620|-"), or null.
  function readLook(value) {
    if (!isArray(value) || value.length !== 3) return null;
    const colours = value.map((colour) => (isArray(colour) && colour.length === 3 && colour.every((v) => Number.isFinite(Number(v)))
      ? colour.map((v) => Math.max(0, Math.min(1000, Math.round(Number(v))))) : null));
    if (!colours.some(Boolean)) return null;
    return colours.map((colour) => (colour ? colour.join(",") : "-")).join("|");
  }

  // [fabric, trim, grip] as 0-1 colours (null for as photographed).
  function lookColours(look) {
    return String(look).split("|").map((part) => (part === "-" ? null : part.split(",").map((v) => Number(v) / 1000)));
  }

  // MARK: The batter's gear (receiver 81, shopVersion 4, Nov 2026)
  //
  // The inset command's gear after its look (iOS BowlerEndKitArt.receiverGear, Android core GearArt.receiverGear):
  // [helmet, pads, bat], each 0 for the classic one, else thousandths: the helmet's shell [r, g, b, shade0, shade1],
  // the pads and gloves [r, g, b], the bat [sticker r, g, b, finish r, g, b, finish shade0, shade1] (a plain willow's
  // finish all 0). Worn through the gear masks (gear-masks-bowler-end-N, made by scripts/locker/gear-masks.py: green the
  // pads and gloves, blue the willow, red the shell where blue is 0 and the sticker zone where blue is above 0) with
  // shared/stadium/gear-art.json's two operations, as the phones wear it. An older receiver never reads it.
  const GEAR_HELMET_OPACITY = 1;
  const GEAR_FINISH_OPACITY = 1;
  const GEAR_STICKER = { opacity: 0.95, shade: [0.45, 0.76] };
  function readGear(value) {
    if (!isArray(value) || value.length !== 3) return null;
    const sizes = [5, 3, 8];
    const parts = value.map((part, index) => (isArray(part) && part.length === sizes[index] && part.every((v) => Number.isFinite(Number(v)))
      ? part.map((v) => Math.max(-5000, Math.min(5000, Math.round(Number(v))))) : null));
    if (!parts.some(Boolean)) return null;
    return "g" + parts.map((part) => (part ? part.join(",") : "-")).join("|");
  }
  // MARK: The Creator kit on the bowler's-end batter (Nov 25 2026, docs/creator-kit.md)
  //
  // gear-art.json's helmet-creator and bat-creator (career-rules.json `creatorKit`: never sold, granted for an approved
  // creator clip, or worn for one recorded game). The phones send gear as numbers, never ids (receiver 81's wire, above),
  // and the kit's numbers are its own: no other helmet or bat in gear-art.json has them (receiver-creator-kit.test.cjs). So
  // the receiver knows the kit by them and wears, on its own bowler's-end frames, what gear-art.json gives small
  // pictures: the `polish` (polished gold) without the blur, in place of the shell's and the finish's tint, and the
  // helmet's `far` black stripes down the crown. The rim, visor and crest, the bat's edges and stripes, and its black
  // sticker's crest and CREATOR are the batting end's: the phones draw those into their own dressed pictures and send
  // them (`kit-…helmet-creator-head-…`, `stroke-blade-face-bat-creator-…`), as every Locker look is sent. A receiver
  // before this one, or numbers that aren't exactly the kit's, wear the plain tints (a gold helmet, a gold bat with a
  // black sticker), and anything else the gear carries is ignored as before. Nothing new goes over the channel.
  const CREATOR_STOPS = [[0.25, [0.259, 0.149, 0.024]], [0.55, [0.525, 0.329, 0.063]], [0.8, [0.776, 0.541, 0.141]],
    [1.0, [0.925, 0.706, 0.259]], [1.22, [0.98, 0.824, 0.439]], [1.5, [1.0, 0.902, 0.627]], [1.85, [1.0, 0.957, 0.824]]];
  const CREATOR_INK = [0.063, 0.063, 0.071];
  const CREATOR_KIT = {
    // shell + shade in thousandths, as the phones send it; `polish` and `far` as gear-art.json has them.
    helmet: {
      id: "helmet-creator", value: [880, 640, 180, 300, 3200],
      polish: { stops: CREATOR_STOPS, contrast: 1.8 },
      far: { rows: 0.62, shade: [0.6, 1.4], minWidth: 1.0, lines: [
        { at: 0.0, width: 0.16, colour: CREATOR_INK }, { at: -0.24, width: 0.04, colour: CREATOR_INK }, { at: 0.24, width: 0.04, colour: CREATOR_INK }] }
    },
    // sticker + finish + finish shade in thousandths; `polish` without the sheen and the edges' darkening, which need the
    // batting end's blade line (trim.blade) the bowler's-end frames don't have.
    bat: {
      id: "bat-creator", value: [60, 60, 70, 860, 620, 160, -800, 2200],
      polish: { stops: CREATOR_STOPS, contrast: 1.7, clamp: [0.8, 1.3], offset: -0.04 }
    }
  };
  const CREATOR_VALUES = { helmet: CREATOR_KIT.helmet.value.join(","), bat: CREATOR_KIT.bat.value.join(",") };

  // {helmet, pads, bat} as 0-1 numbers (null for the classic one). The Creator kit's parts also carry their `item`,
  // `polish` and (the helmet) `far`.
  function gearColours(gear) {
    const raw = String(gear || "").replace(/^g/, "").split("|");
    const parts = raw.map((part) => (part === "-" || part === "" ? null : part.split(",").map((v) => Number(v) / 1000)));
    const [helmet, pads, bat] = [parts[0] || null, parts[1] || null, parts[2] || null];
    const creatorHelmet = helmet && raw[0] === CREATOR_VALUES.helmet ? CREATOR_KIT.helmet : null;
    const creatorBat = bat && raw[2] === CREATOR_VALUES.bat ? CREATOR_KIT.bat : null;
    return {
      helmet: helmet && Object.assign({ shell: helmet.slice(0, 3), shade: helmet.slice(3, 5) },
        creatorHelmet ? { item: creatorHelmet.id, polish: creatorHelmet.polish, far: creatorHelmet.far } : null),
      pads,
      bat: bat && Object.assign({ sticker: bat.slice(0, 3), finish: bat.slice(3, 6).some((v) => v !== 0) ? bat.slice(3, 6) : null, shade: bat.slice(6, 8) },
        creatorBat ? { item: creatorBat.id, polish: creatorBat.polish } : null)
    };
  }
  // Whether `gear` (a readGear string) wears any of the Creator kit (the compiled kernel has only the tints).
  function wearsCreatorKit(gear) {
    const worn = gearColours(gear);
    return !!((worn.helmet && worn.helmet.polish) || (worn.bat && worn.bat.polish));
  }
  function tintPixel(rgb, colour, share, shade) {
    const light = shade[0] + shade[1] * (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
    for (let c = 0; c < 3; c += 1) rgb[c] = rgb[c] * (1 - share) + Math.max(0, Math.min(1, colour[c] * light)) * share;
  }
  // gear-art.json `polish` (scripts/creators/kit-art.py `ramp`): the pixel's light `k` (its luminance over the mean of its
  // part's) clamped to `clamp` plus `offset` (a bat's), pushed by `contrast` about 1, clamped to the first and last stop
  // and read off `stops`, linear between them, into `out` (0-1 sRGB).
  function polishColour(polish, k, out) {
    const stops = polish.stops;
    let x = Number.isFinite(k) ? k : 1;
    if (polish.clamp) x = Math.max(polish.clamp[0], Math.min(polish.clamp[1], x)) + (polish.offset || 0);
    x = Math.max(stops[0][0], Math.min(stops[stops.length - 1][0], 1 + (x - 1) * polish.contrast));
    let n = 1;
    while (n < stops.length - 1 && x > stops[n][0]) n += 1;
    const a = stops[n - 1], b = stops[n];
    const u = b[0] > a[0] ? (x - a[0]) / (b[0] - a[0]) : 0;
    for (let c = 0; c < 3; c += 1) out[c] = a[1][c] + (b[1][c] - a[1][c]) * u;
    return out;
  }
  // The polish's luminance (kit-art.py's: Rec. 601) of the frame's own pixel at byte `i`, 0-1.
  function polishLuminance(rgba, i) { return (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) / 255; }
  // The mean polish luminance of a frame's helmet shell (red where blue is 0) or willow (blue): over its pixels whose share
  // is above half, else over any of them; 1 when it has none.
  function partLuminance(rgba, gearMask, willow) {
    let sum = 0, count = 0, anySum = 0, anyCount = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (!rgba[i + 3]) continue;
      const share = willow ? gearMask[i + 2] : gearMask[i + 2] ? 0 : gearMask[i];
      if (!share) continue;
      const l = polishLuminance(rgba, i);
      anySum += l; anyCount += 1;
      if (share > 127) { sum += l; count += 1; }
    }
    return Math.max(1 / 255, count ? sum / count : anyCount ? anySum / anyCount : 1);
  }
  // A thin line's centre on one pixel's centre (iOS StadiumGearTrim.snapped, Android GearTrim): the pixel `centre` falls
  // in; on a pixel edge, the side nearer the row above's, so the line runs straight down.
  function snappedCentre(centre, previous) {
    if (Math.abs(centre - Math.floor(centre)) < 1e-9 && previous != null) {
      return Math.abs(centre - 0.5 - previous) <= Math.abs(centre + 0.5 - previous) ? centre - 0.5 : centre + 0.5;
    }
    return Math.floor(centre) + 0.5;
  }
  // gear-art.json's helmet `far` over a frame `width` wide (iOS StadiumGearTrim.farHelmetShares, Android GearTrim.Far):
  // down the crown's middle row by row, each line `at` x the row's half width from its middle and `width` x the half
  // width wide (at least `minWidth` pixels), over the top `rows` of the shell; one share (0-255) a pixel per line. Null
  // without a usable width.
  function farStripes(far, gearMask, width, length) {
    if (!far || !isArray(far.lines) || !(width > 0) || width !== Math.floor(width) || length % (width * 4)) return null;
    const height = length / 4 / width, n = width * height;
    const shell = new Uint8Array(n);
    for (let k = 0; k < n; k += 1) shell[k] = gearMask[k * 4 + 2] ? 0 : gearMask[k * 4];
    const marks = far.lines.map(() => new Uint8Array(n));
    let top = -1, bottom = -1;
    for (let j = 0; j < height; j += 1) {
      for (let i = 0; i < width; i += 1) if (shell[j * width + i] > 127) { if (top < 0) top = j; bottom = j; break; }
    }
    if (top < 0) return marks;
    const limit = Math.floor(top + far.rows * (bottom - top));
    const previous = far.lines.map(() => null);
    for (let j = top; j <= limit; j += 1) {
      let left = -1, last = -1;
      for (let i = 0; i < width; i += 1) if (shell[j * width + i] > 127) { if (left < 0) left = i; last = i; }
      if (left < 0) continue;
      const right = last + 1, cx = (left + right) / 2, half = (right - left) / 2;
      if (half < 2) continue;
      far.lines.forEach((line, k) => {
        const w = Math.max(far.minWidth == null ? 1 : far.minWidth, line.width * half) / 2;
        let centre = cx + line.at * half;
        if (w < 1) { centre = snappedCentre(centre, previous[k]); previous[k] = centre; }
        for (let i = 0; i < width; i += 1) {
          const s = shell[j * width + i];
          if (s) marks[k][j * width + i] = Math.round(Math.max(0, Math.min(1, w + 0.5 - Math.abs(i + 0.5 - centre))) * s);
        }
      });
    }
    return marks;
  }

  function copyAtlasFrame(source, cut, target) {
    for (let y = 0; y < cut.h; y += 1) {
      const from = ((cut.y + y) * source.width + cut.x) * 4;
      const to = ((cut.oy + y) * cut.width + cut.ox) * 4;
      target.set(source.data.subarray(from, from + cut.w * 4), to);
    }
    return target;
  }

  // Receiver 160: a strip of a batting sheet (`rgba`, `width` x `rows`) as the pixels that hold anything, row by row, in
  // runs. `kept` says what counts (every device here is little-endian: alpha is the top byte): a photograph's any byte, a
  // mask's colours alone (its background is opaque black, and no recipe reads a mask's alpha). The batter is 40% of the
  // shared photograph, 31% of its clothes and 11% of its equipment. `starts` holds, for each row, its first run and pixel.
  const KEPT_PHOTO = 0xffffffff, KEPT_MASK = 0x00ffffff;
  function packRows(rgba, width, rows, kept) {
    const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * rows);
    let runs = 0, count = 0;
    for (let y = 0; y < rows; y += 1) {
      let inside = false;
      for (let at = y * width; at < (y + 1) * width; at += 1) {
        const here = (pixels[at] & kept) !== 0;
        if (here) { count += 1; if (!inside) runs += 1; }
        inside = here;
      }
    }
    const strip = { starts: new Uint32Array((rows + 1) * 2), runs: new Uint32Array(runs), data: new Uint32Array(count) };
    let run = 0, to = 0;
    for (let y = 0; y < rows; y += 1) {
      strip.starts[y * 2] = run;
      strip.starts[y * 2 + 1] = to;
      for (let x = 0; x < width; x += 1) {
        const from = x;
        while (x < width && (pixels[y * width + x] & kept) !== 0) { strip.data[to] = pixels[y * width + x]; to += 1; x += 1; }
        if (x > from) { strip.runs[run] = from * 65536 + (x - from); run += 1; }
      }
    }
    strip.starts[rows * 2] = run;
    strip.starts[rows * 2 + 1] = to;
    return strip;
  }
  // `copyAtlasFrame` from a packed sheet (`source.strips`, each `source.rows` high) into `target`, all zeros before.
  function copyPackedFrame(source, cut, target) {
    const out = new Uint32Array(target.buffer, target.byteOffset, target.length >> 2);
    const right = cut.x + cut.w;
    for (let y = 0; y < cut.h; y += 1) {
      const strip = source.strips[Math.floor((cut.y + y) / source.rows)];
      const row = (cut.y + y) % source.rows, shift = (cut.oy + y) * cut.width + cut.ox - cut.x;
      const last = strip.starts[row * 2 + 2];
      let at = strip.starts[row * 2 + 1];
      for (let run = strip.starts[row * 2]; run < last; run += 1) {
        const x = strip.runs[run] >>> 16, length = strip.runs[run] & 0xffff;
        if (x >= right) break;
        const start = Math.max(x, cut.x), end = Math.min(x + length, right);
        if (strip.palette) {
          for (let px = start; px < end; px++) out[shift + px] = strip.palette[strip.data[at + px - x]];
        } else {
          for (let px = start; px < end; px++) out[shift + px] = strip.data[at + px - x];
        }
        at += length;
      }
    }
    return target;
  }
  // The shared sheet's two masks packed ahead, as one file (scripts/stroke-clips/pack-cast-masks.cjs, gzipped): seven
  // words (PACKED_MASKS, width, height, then each mask's runs and pixels). RCM2 stores each mask as starts, runs,
  // 256 RGBA colours and one byte per pixel. Only the current pose is expanded. RCM1 keeps its direct RGBA view.
  // RCP2 stores one 13-bit swatch per retained pixel. copyPackedFrame widens
  // it directly into the red and green bytes that filmClothing samples.
  const PACKED_MASKS = 0x324d4352, PACKED_PRINT = 0x32504352;
  function readPackedMasks(buffer) { return readPackedLayers(buffer, false); }
  function readPackedPrint(buffer) { return readPackedLayers(buffer, true); }
  function readPackedLayers(buffer, print) {
    const head = print ? 5 : 7;
    if (buffer.byteLength < head * 4) throw new Error("Not packed masks");
    const [magic, width, height, ...counts] = new Uint32Array(buffer, 0, head);
    const valid = print ? magic === PACKED_PRINT : magic === PACKED_MASKS || magic === 0x314d4352;
    const starts = (height + 1) * 2;
    const indexed = magic !== 0x314d4352;
    const layerWords = (runs, length) => starts + runs +
      (print ? Math.ceil(length / 2) : indexed ? 256 + Math.ceil(length / 4) : length);
    const size = head + layerWords(counts[0], counts[1]) + (print ? 0 : layerWords(counts[2], counts[3]));
    if (!valid || !width || !height || buffer.byteLength !== 4 * size) throw new Error("Not packed masks");
    let at = head * 4;
    const words = (length) => { const part = new Uint32Array(buffer, at, length); at += length * 4; return part; };
    const mask = (runs, pixels) => {
      const strip = { starts: words(starts), runs: words(runs) };
      if (print) {
        strip.data = new Uint16Array(buffer, at, pixels);
      } else if (indexed) {
        strip.palette = words(256);
        strip.data = new Uint8Array(buffer, at, pixels);
        at += Math.ceil(pixels / 4) * 4;
      } else strip.data = words(pixels);
      return { width, height, rows: height, strips: [strip] };
    };
    if (print) return mask(counts[0], counts[1]);
    return { kit: mask(counts[0], counts[1]), gear: mask(counts[2], counts[3]) };
  }

  // Dyes `rgba` (a frame's pixels, straight alpha, as ImageData) through
  // `mask` (the same size: red fabric, green trim, blue grip) in `look`,
  // and wears `gear` through `gearMask` (receiver 81): the kit's cloth and
  // the pads in one dye, then the helmet's shell, the bat's finish and its
  // sticker, then the grip, in the phones' order. The Creator kit's helmet
  // and bat are polished instead of tinted, and its helmet takes its `far`
  // stripes when the frame's `width` is given (optional: without it, none).
  // Match the unchanged colour wire. A player can wear four unrelated
  // items. Each owns a disjoint range of the shared print sheet's indices.
  function filmPrints(look, gear, catalog) {
    if (!catalog) return null;
    const pieces = String(gear || "").replace(/^g/, "").split("|");
    pieces.push(String(look || "").split("|").slice(0, 2).join("|"));
    let palette = null;
    for (const id of Object.keys(catalog)) {
      const item = catalog[id];
      if (!pieces.includes(item.wire)) continue;
      if (!palette) palette = new Uint32Array(8192);
      palette.set(item.swatches, item.start);
    }
    return palette;
  }
  // Only the two garment coverage channels are sampled. A three-tap tent
  // along each axis gives the hard fabric/trim boundary subpixel coverage.
  // A guard tile is dressed once, before JS or WASM applies the colours.
  function smoothGuardSleeves(shares, width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3) return;
    const stride = width * 4;
    const left = Math.floor(width/5), right = Math.floor(width*9/10);
    const top = Math.floor(height/4), bottom = Math.floor(height/2);
    function line(first, last, step) {
      let fabric = shares[first], trim = shares[first+1];
      for (let i = first+step; i < last; i += step) {
        const f = shares[i], t = shares[i+1];
        shares[i] = (fabric + 2*f + shares[i+step] + 2) >> 2;
        shares[i+1] = (trim + 2*t + shares[i+step+1] + 2) >> 2;
        fabric = f;
        trim = t;
      }
    }
    for (let y = top; y <= bottom; y++) line(y*stride + left*4, y*stride + right*4, 4);
    for (let x = left; x <= right; x++) line(top*stride + x*4, bottom*stride + x*4, stride);
  }

  // The blue cloth channel selects a photographed garment swatch. Only the
  // gear mask's cyan denotes grip. Keep alpha and independent Locker slots.
  function filmClothing(rgba, cloth, gear, wardrobe, hasPads, print, palette, inset, guardWidth = 0) {
    if (guardWidth && !inset && !wardrobe && !palette) {
      smoothGuardSleeves(cloth, guardWidth, cloth.length / (4*guardWidth));
    }
    for (let i = 0; i < cloth.length; i += 4) {
      const paint = print && palette[print[i] | ((print[i+1] & 31) << 8)];
      if (paint) {
        const slot = paint >>> 24;
        // 1..4 are lit materials. Higher values are straight-alpha light,
        // baked solely into empty pixels around the Inferno blade.
        if (slot > 4 && !rgba[i+3]) {
          rgba[i] = (paint >>> 16) & 255;
          rgba[i+1] = (paint >>> 8) & 255;
          rgba[i+2] = paint & 255;
          rgba[i+3] = slot;
          continue;
        }
        const luma = (299*rgba[i] + 587*rgba[i+1] + 114*rgba[i+2]) / 1000;
        const scale = slot === 1 ? Math.max(0.17, (luma/227 - 1)*1.62 + 1)
          : slot === 2 ? 1 : slot === 3 ? Math.min(1, luma/238)*1.13 : luma/192;
        for (let c=0; c<3; c++) rgba[i+c] = Math.round(scale * ((paint >>> (16-8*c)) & 255));
        cloth[i] = cloth[i+1] = cloth[i+2] = 0;
        if (gear) gear[i] = gear[i+1] = gear[i+2] = 0;
        continue;
      }
      if (inset) continue; // Inset's blue channel is already the grip.
      const id = cloth[i+2], swatch = wardrobe && wardrobe[id];
      cloth[i+2] = 0;
      if (hasPads && gear && !gear[i] && !gear[i+2]) gear[i+1] = (id >= 225 && id <= 232) || id === 241 ? 255 : 0;
      if (swatch && !(hasPads && id >= 225 && id <= 232)) {
        const light = (299*rgba[i] + 587*rgba[i+1] + 114*rgba[i+2]) / (1000*(swatch >>> 24));
        for (let c=0; c<3; c++) rgba[i+c] = Math.round(light * ((swatch >>> (16-8*c)) & 255));
        cloth[i] = cloth[i+1] = 0;
      }
      if (gear && gear[i+1] === 255 && gear[i+2] === 255) {
        cloth[i+2] = 255;
        gear[i+1] = gear[i+2] = 0;
      }
    }
  }

  function dyeFrame(rgba, mask, look, gearMask, gear, width) {
    const [fabric, trim, grip] = look ? lookColours(look) : [null, null, null];
    const worn = gear && gearMask ? gearColours(gear) : { helmet: null, pads: null, bat: null };
    const rgb = [0, 0, 0], factor = [1, 1, 1], polished = [0, 0, 0];
    const helmetKit = worn.helmet && worn.helmet.polish ? worn.helmet : null;
    const batKit = worn.bat && worn.bat.polish ? worn.bat : null;
    const shellLight = helmetKit ? partLuminance(rgba, gearMask, false) : 1;
    const willowLight = batKit ? partLuminance(rgba, gearMask, true) : 1;
    const stripes = helmetKit ? farStripes(helmetKit.far, gearMask, width, rgba.length) : null;
    const polish = (part, k, share) => {
      polishColour(part.polish, k, polished);
      for (let c = 0; c < 3; c += 1) rgb[c] = rgb[c] * (1 - share) + polished[c] * share;
    };
    for (let i = 0; i < rgba.length; i += 4) {
      if (!rgba[i + 3]) continue;
      const f = fabric && mask ? mask[i] / 255 : 0, t = trim && mask ? mask[i + 1] / 255 : 0, g = grip && mask ? mask[i + 2] / 255 : 0;
      const red = worn.helmet || worn.bat ? gearMask[i] : 0, willow = worn.bat ? gearMask[i + 2] : 0;
      const p = worn.pads ? gearMask[i + 1] / 255 : 0, h = worn.helmet && !gearMask[i + 2] ? red / 255 : 0;
      const w = willow / 255, s = willow ? red / 255 : 0;
      if (!f && !t && !g && !p && !h && !w) continue;
      let r = rgba[i] / 255, gr = rgba[i + 1] / 255, b = rgba[i + 2] / 255;
      if (f || t || p) {
        for (let c = 0; c < 3; c += 1) {
          factor[c] = 1;
          if (f) factor[c] = factor[c] * (1 - f) + fabric[c] * f;
          if (t) factor[c] = factor[c] * (1 - t) + trim[c] * t;
          if (p) factor[c] = factor[c] * (1 - p) + worn.pads[c] * p;
        }
        r *= factor[0]; gr *= factor[1]; b *= factor[2];
      }
      if (h || w) {
        rgb[0] = r; rgb[1] = gr; rgb[2] = b;
        if (h) {
          if (helmetKit) polish(helmetKit, polishLuminance(rgba, i) / shellLight, h * GEAR_HELMET_OPACITY);
          else tintPixel(rgb, worn.helmet.shell, h * GEAR_HELMET_OPACITY, worn.helmet.shade);
          if (stripes) {
            for (let k = 0; k < stripes.length; k += 1) {
              const m = stripes[k][i >> 2];
              if (m) tintPixel(rgb, helmetKit.far.lines[k].colour, m / 255, helmetKit.far.shade);
            }
          }
        }
        if (w && batKit) polish(batKit, polishLuminance(rgba, i) / willowLight, w * GEAR_FINISH_OPACITY);
        else if (w && worn.bat.finish) tintPixel(rgb, worn.bat.finish, w * GEAR_FINISH_OPACITY, worn.bat.shade);
        if (s) tintPixel(rgb, worn.bat.sticker, s * GEAR_STICKER.opacity, GEAR_STICKER.shade);
        r = rgb[0]; gr = rgb[1]; b = rgb[2];
      }
      if (g) {
        const light = GRIP_SHADE[0] + GRIP_SHADE[1] * (0.2126 * r + 0.7152 * gr + 0.0722 * b);
        const m = g * GRIP_OPACITY;
        r = r * (1 - m) + Math.min(1, grip[0] * light) * m;
        gr = gr * (1 - m) + Math.min(1, grip[1] * light) * m;
        b = b * (1 - m) + Math.min(1, grip[2] * light) * m;
      }
      rgba[i] = Math.round(r * 255); rgba[i + 1] = Math.round(gr * 255); rgba[i + 2] = Math.round(b * 255);
    }
    return rgba;
  }

  // Old senders may draw this retired pose as a layer of a blend, as a
  // standalone image, or in a packed inset. Keep the feet registered when
  // replacing it, including on a mirrored bowling phone or during replay.
  function correctBatter(op) {
    if (op[0] !== "i" || op[3] !== "bowler-end-batter-lift2-147x339") return op;
    if (!isArray(op[4]) || op[4].length !== 6) return op;
    const [a, b, c, d, e, f] = op[4];
    const stance = op.slice();
    stance[3] = "bowler-end-batter-stance-135x341";
    // Atlas offsets (-69.2,-340.3) minus (-32.0,-338.7), converted to tenths.
    stance[4] = [a, b, c, d, e - Math.round((37.2*a + 1.6*c)/1000), f - Math.round((37.2*b + 1.6*d)/1000)];
    return stance;
  }

  function expandInset(op, out) {
    const rect = op[2], parts = op[4];
    const look = readLook(op[5]), gear = readGear(op[6]);
    if (!isArray(rect) || rect.length < 4 || !isArray(parts)) return;
    const [x, y, w, h] = rect.map((v) => Number(v) / 10);
    if (!(w > 0) || !(h > 0) || ![x, y].every(Number.isFinite)) return;
    const alpha = Math.max(0, Math.min(1000, Number(op[1]) || 0)) / 1000;
    const A = (share) => Math.round(Math.max(0, Math.min(1, alpha * share)) * 1000);
    const P = (v) => Math.round(v * 10);
    const k = w / INSET_PLATE_WIDTH, edge = Math.max(1, h * 0.018);
    const fill = (shape, color, share) => ["f", A(share == null ? 1 : share), "source-over", shape[0], shape[1], ["c", color], 0, -1, -1];
    const line = (points, color, width, cap) => ["s", A(1), "source-over", "ML", points.map(P), ["c", color], [P(width), cap, 0, P(10)], [], 0, -1, -1];
    out.push(fill(insetRounded(x - edge, y - edge, w + edge * 2, h + edge * 2, edge * 2), INSET_INK.concat(920)));
    const wood = parts.some((part) => isArray(part) && part[0] === "k" && isArray(part[1]) && part[1].length === 3);
    if (typeof op[3] === "string") out.push(["i", A(1), "source-over", op[3], [Math.round(k * 10000), 0, 0, Math.round(k * 10000), P(x), P(y)], -1, -1]);
    for (const part of parts) {
      if (!isArray(part)) continue;
      if (part[0] === "i" && typeof part[1] === "string" && isArray(part[2]) && part[2].length === 6) {
        const drawn = ["i", A((part[3] == null ? 1000 : Number(part[3])) / 1000), "source-over", part[1], part[2], -1, -1];
        // The batter in his kit: his frames carry the look, and his gear after it (receiver 81).
        if ((look || gear) && /^bowler-end-batter-/.test(part[1])) drawn.push(look || "");
        if (gear && /^bowler-end-batter-/.test(part[1])) drawn.push(gear);
        out.push(correctBatter(drawn));
      } else if (part[0] === "e" && isArray(part[1]) && part[1].length === 4 && isArray(part[2])) {
        const [cx, cy, rx, ry] = part[1].map((v) => Number(v) / 10);
        out.push(fill(insetEllipse(cx, cy, rx, ry), part[2]));
      } else if (part[0] === "k" && isArray(part[1]) && isArray(part[2])) {
        // The wood wicket at the inset's few pixels a stump: the dark rim (its shadow side, so it reads on the pitch),
        // then the wood's light tone, a shade down one side once it is wider; a knocked-out stump's spike soil-stained.
        const tone = Number(part[3]) === 1 ? PLASTIC : WOOD;
        part[1].forEach((stump) => {
          if (!isArray(stump) || stump.length !== 7) return;
          const [ax, ay, bx, by, wa, wb] = stump.slice(0, 6).map((v) => Number(v) / 10);
          if (![ax, ay, bx, by, wa, wb].every(Number.isFinite)) return;
          const width = Math.max(1.4 * k, wa, wb), spike = Number(stump[6]) === 1, rim = Math.max(0.6 * k, width * 0.4);
          const foot = spike ? [ax + (bx - ax) * 0.12, ay + (by - ay) * 0.12] : [ax, ay];
          // The sunlit wood with its dark rim beside it on the shadow side (as the phone's WicketArt draws a small stump).
          const l = Math.hypot(bx - ax, by - ay) || 1, off = (width + rim) / 2, nx = -(by - ay) / l * off, ny = (bx - ax) / l * off;
          out.push(line([ax - nx, ay - ny, bx - nx, by - ny], tone.rim.concat(750), rim, 0));
          out.push(line(foot.concat([bx, by]), tone.light.concat(1000), width, 0));
          if (width >= 3 * k) {
            const sx = -(by - ay) / l * width * 0.3, sy = (bx - ax) / l * width * 0.3;
            out.push(line([foot[0] - sx, foot[1] - sy, bx - sx, by - sy], tone.shade.concat(800), width * 0.3, 0));
          }
          if (spike) out.push(line([ax, ay].concat(foot), tone.soil.concat(900), width * 0.8, 0));
        });
        part[2].forEach((bail) => {
          if (!isArray(bail) || bail.length !== 5) return;
          const [ax, ay, bx, by, bw] = bail.map((v) => Number(v) / 10);
          if (![ax, ay, bx, by, bw].every(Number.isFinite)) return;
          const width = Math.max(0.9 * k, bw);
          out.push(line([ax, ay, bx, by], tone.rim.concat(750), width + 0.8 * k, 1));
          out.push(line([ax, ay, bx, by], tone.light.concat(1000), width, 1));
        });
      } else if (part[0] === "w" && !wood && isArray(part[1]) && part[1].length === 7) {
        const [bx, by, height, gap, width, outline, bail] = part[1].map((v) => Number(v) / 10);
        const splay = Number(part[2]) / 1000 || 0, bails = Number(part[3]) / 1000 || 0;
        for (let index = -1; index <= 1; index += 1) {
          const sx = bx + index * gap, lean = index === 0 ? splay : splay * 0.35 * index;
          const top = [sx + lean * height, by - height * (1 - Math.abs(lean) * 0.5)];
          out.push(line([sx, by].concat(top), [0, 0, 0, 350], outline, 0));
          out.push(line([sx, by].concat(top), INSET_CREAM.concat(1000), width, 0));
        }
        const top = by - height - height * 0.012 / 0.711, half = gap + width / 2;
        if (splay < 0.02 && bails < 0.02) {
          out.push(line([bx - half, top, bx + half, top], INSET_CREAM.concat(950), bail, 1));
        } else {
          [[0, -1], [1, 1]].forEach(([index, side]) => {
            const lift = bails * height * (0.9 + index * 0.35), drift = side * bails * gap * 2.5;
            const angle = bails * (index === 0 ? 3.2 : -2.6), length = gap * 0.7;
            const cx = bx + side * gap * 0.5 + drift, cy = top - lift;
            out.push(line([cx - Math.cos(angle) * length, cy - Math.sin(angle) * length, cx + Math.cos(angle) * length, cy + Math.sin(angle) * length],
              INSET_CREAM.concat(1000), bail, 1));
          });
        }
      } else if (part[0] === "o" && isArray(part[1]) && part[1].length === 4 && isArray(part[2]) && part[2].length === 2) {
        const [cx, cy, r, ring] = part[1].map((v) => Number(v) / 10);
        const [sx, sy] = part[2].map((v) => Number(v) / 10);
        out.push(fill(insetEllipse(sx, sy, r * 1.2, r * 0.35), [0, 0, 0, 300]));
        out.push(fill(insetEllipse(cx, cy, r + ring, r + ring), [255, 255, 255, 850]));
        out.push(["f", A(1), "source-over", ...insetEllipse(cx, cy, r, r),
          ["rg", [P(cx - r * 0.3), P(cy - r * 0.35), 0, P(r * 1.35)], INSET_BALL], 0, -1, -1]);
        // The seam: a short bright arc through the middle at 45 degrees.
        const length = r * 0.78, dx = Math.cos(Math.PI / 4) * length, dy = Math.sin(Math.PI / 4) * length;
        out.push(["s", A(1), "source-over", "MQ", [cx - dx, cy - dy, cx + dy * 0.3, cy - dx * 0.3, cx + dx, cy + dy].map(P),
          ["c", [255, 255, 255, 780]], [P(Math.max(k, r * 0.11)), 1, 0, P(10)], [], 0, -1, -1]);
      }
    }
    out.push(["s", A(0.85), "source-over", ...insetRounded(x, y, w, h, edge), ["c", INSET_CREAM.concat(1000)],
      [P(Math.max(1, edge * 0.6)), 0, 0, P(10)], [], 0, -1, -1]);
    out.push(["t", A(1), "source-over", "BOWLER'S END", P(Math.max(7, h * 0.085)), 800, 0, INSET_CREAM.concat(1000),
      [P(x + h * 0.06), P(y + h * 0.05)], [0, 0], -1]);
  }

  // Source pixels on the guard sheet: shirt, exposed pads, then sleeve to blade
  // for each of the ten pickup rows. Kept in sync with both apps by a parity test.
  // Trace both edges of the blade past the front pad. At the higher lifts
  // keep the near elbow inside the moving sleeve, overlapping the shirt.
  // A straight cut here carries a sliver of kit away from the planted body.
  // Keep the full collar and shoulder on the fixed shirt. The raised
  // sleeves overlap it along the fabric folds, below the neckline.
  const GUARD_OUTLINES = [
    [0,0,118,0,118,74,99,76,94,81,87,89,75,99,70,104,67,109,64,115,58,124,54,134,57,139,31,131,0,116],
    [0,116,29,122,34,124,53,132,55,138,70,146,82,158,108,166,121,171,121,312,0,312],
    [66,78,69,68,74,62,82,60,89,61,95,65,103,73,118,106,118,205,96,206,89,235,81,284,81,312,58,312,62,274,67,255,70,235,72,204,75,201,81,200,88,178,86,177,82,175,79,172,78,166,78,157,70,147,65,137,65,120,68,113,67,108,67,105,67,88],
    [66,78,69,68,74,62,82,60,89,61,95,65,103,73,118,106,118,205,97,206,90,235,82,284,82,312,58,312,62,276,67,255,71,234,73,205,77,201,82,201,89,179,85,177,81,175,80,172,79,165,79,158,70,145,66,132,66,120,69,115,69,111,67,106,67,88],
    [66,78,69,68,74,62,82,60,89,61,95,65,103,73,118,106,118,205,96,206,89,235,81,283,81,312,57,312,61,277,67,255,69,235,72,205,75,201,81,199,88,177,83,175,80,173,78,170,78,157,70,146,65,137,65,120,67,115,67,109,66,103,67,88],
    [65,78,68,68,73,62,81,60,89,61,95,65,103,73,119,106,119,203,97,204,91,235,83,284,83,312,59,312,63,276,67,259,71,234,74,204,77,199,82,199,89,178,85,176,81,174,79,171,79,156,68,144,64,133,63,121,65,118,64,115,63,113,64,109,65,102,66,89],
    [62,79,61,70,62,63,66,57,72,55,80,55,85,58,90,63,98,67,120,106,120,204,101,205,93,251,89,283,89,307,66,307,70,270,76,226,78,202,80,196,85,195,91,176,86,174,82,172,79,169,78,155,67,143,63,133,60,126,60,122,59,118,59,111,62,97],
    [57,84,55,74,56,65,59,60,64,55,71,53,77,54,83,60,89,65,98,69,120,105,120,242,104,243,101,306,75,306,78,268,82,227,83,197,89,193,94,174,88,173,83,171,82,168,81,162,80,153,69,141,63,132,60,127,56,121,56,114,57,103],
    [51,85,50,74,53,66,58,60,64,56,71,53,76,54,81,61,86,66,91,68,98,69,130,103,130,276,99,274,92,202,92,180,98,179,100,173,97,172,93,172,89,170,87,166,85,160,84,153,83,150,71,142,62,134,55,131,51,129,50,126,50,119,52,108],
    [46,86,46,78,50,71,55,63,60,59,65,56,71,55,75,57,80,64,85,67,91,68,98,69,138,100,138,241,111,241,104,204,96,170,86,151,84,143,69,138,58,133,50,129,46,127,45,124,46,117,47,104],
    [39,88,42,82,46,76,52,70,58,65,64,62,70,61,74,62,77,65,82,67,90,68,98,70,139,86,139,166,97,164,83,150,81,134,66,130,55,128,46,125,40,122,38,120,37,116,38,106],
    [33,94,35,88,39,82,44,76,50,70,57,65,64,62,69,61,73,62,78,66,84,68,91,69,98,72,135,88,135,157,83,157,78,124,63,123,49,120,41,117,35,113,32,110,32,108,32,102],
  ];

  function plantedGuard(entry, shot, tick, follow) {
    if (shot !== "onDrive" || tick > 270 || !entry.part || !isArray(follow) ||
        follow.length !== 3 || follow[2] !== 1 ||
        !follow.every(v => Number.isFinite(v) && Math.abs(v) <= 1000)) return null;
    const at = entry.row[0];
    if (at < 0 || at > 270 || at % 30 !== 0) return null;
    const shirt = at === 0 ? entry : entry.part(0);
    const pads = at === 240 ? entry : entry.part(240);
    if (!shirt || !pads || shirt.row[0] !== 0 || pads.row[0] !== 240) return null;
    return { shirt, pads, arm:2+at/30 };
  }

  // Rotate the photographed arm around the shoulder. Use the same affine map
  // for its cutout and texture, also when the striker is mirrored.
  function guardPiece(ops, clips, alpha, m, tile, index, angle = 0, lift = 0) {
    const r = tile.row, sx = r[7]/(10000*r[3]), sy = r[8]/(10000*r[4]);
    const c = Math.cos(angle), s = Math.sin(angle);
    // The near shoulder moves back through the final four lift photos.
    // Turn around the sleeve in that pose and taper the extra wrist lift
    // so the raised sleeve cannot climb over the back of the shirt.
    const turn = Math.max(0, index-7)/4;
    const cx = .022-.070*turn, cy = .203+.015*turn;
    const x = r[5]/10000-cx, y = r[6]/10000-cy;
    const px = cx+c*x-s*y, py = cy+lift*(1-.75*turn)+s*x+c*y;
    const a = sx*(m[0]*c+m[2]*s), b = sx*(m[1]*c+m[3]*s);
    const u = sy*(m[2]*c-m[0]*s), v = sy*(m[3]*c-m[1]*s);
    const tx = m[4]+(m[0]*px+m[2]*py)/1000, ty = m[5]+(m[1]*px+m[3]*py)/1000;
    const points = GUARD_OUTLINES[index], path = [];
    for (let j=0; j<points.length; j+=2) {
      const i = points[j], k = points[j+1];
      path.push(tx+(a*i+u*k)/1000,ty+(b*i+v*k)/1000);
    }
    const clip = clips.push([["M"+"L".repeat(points.length/2-1)+"Z",path,0]])-1;
    ops.push(["i",alpha,0,tile.key,[a,b,u,v,tx,ty],-1,clip]);
  }

  // A frame from the phone: `s` its moment (phone milliseconds), `o` the
  // commands, `fl` filter lists, `cl` clip lists, `h` the HUD when it changed,
  // `p` when the camera saw the pose its batter follows (phone milliseconds;
  // build 157 on). A live batter ("b") has the same members but `h`.
  // "A" is a filmed take followed by the sender's complete original drawing.
  // Old receivers ignore the marker. A current receiver holds the preceding
  // picture until it can draw the complete photographed striker.
  function resolveBatting(frame, picture, live = false) {
    if (!frame || !frame.o) return frame;
    const start = frame.o.findIndex(op => op[0] === "A");
    if (start < 0) return frame;
    const ops = frame.o.slice(0, start);
    let clips = frame.cl;
    for (let i = start; i < frame.o.length; i++) {
      const op = frame.o[i];
      if (op[0] !== "A") { ops.push(op); continue; }
      const [, alpha, shot, tick, m, count] = op;
      if (!Number.isInteger(count) || count < 0 || count > 80 || i + count >= frame.o.length ||
          !Number.isFinite(alpha) || alpha < 0 || alpha > 1000 || typeof shot !== "string" || !/^[A-Za-z]{1,32}$/.test(shot) ||
          !Number.isFinite(tick) || tick < 0 || tick > 2000 || !isArray(m) || m.length !== 6 || !m.every(Number.isFinite)) continue;
      let valid = true;
      for (let j = 1; j <= count; j++) {
        const kind = frame.o[i+j][0];
        if (kind !== "i" && kind !== "f" && kind !== "s") { valid = false; break; }
      }
      if (!valid) continue;
      const style = filmStyle(op[9]);
      const entry = picture(shot, tick, readLook(op[6]), readGear(op[7]), style);
      if (entry === undefined) continue; // A future take this receiver does not know.
      if (!entry) return null; // Keep the preceding picture, including its score and ball.
      const r = entry.row, x = r[5]/10000, y = r[6]/10000;
      const follow = op[8];
      const guard = plantedGuard(entry, shot, tick, follow);
      // A negotiated live cue is the entire batter. Ground the feet of the
      // actual TV photograph, including when the phone is on a finer row.
      // Older senders already supplied all three shadows before the marker.
      if (live && count === 0 && frame.o.length === 1) {
        const [ax, ay, bx, by] = (guard ? guard.pads.row : r).slice(9);
        function shadow(cx, cy, rx, ry, opacity) {
          const [cmd, path] = insetEllipse(cx, cy, rx, ry);
          // Row positions and matrix coefficients are both in ten-thousandths.
          // insetEllipse already converted the path to the wire's tenths.
          for (let j = 0; j < path.length; j += 2) {
            const px = path[j], py = path[j+1];
            path[j] = Math.round(m[4] + (m[0]*px + m[2]*py)/1e8);
            path[j+1] = Math.round(m[5] + (m[1]*px + m[3]*py)/1e8);
          }
          ops.push(["f",alpha,0,cmd,path,["c",[0,0,0,opacity]],0,-1,-1]);
        }
        shadow((ax+bx)/2, (ay+by)/2+25, Math.abs(ax-bx)/2+1150, 275, 180);
        shadow(ax, ay+10, 690, 130, 380);
        shadow(bx, by+10, 690, 130, 380);
      }
      if (guard) {
        if (clips === frame.cl) clips = (frame.cl || []).slice();
        guardPiece(ops, clips, alpha, m, guard.pads, 1);
        guardPiece(ops, clips, alpha, m, guard.shirt, 0);
        guardPiece(ops, clips, alpha, m, entry, guard.arm, -1.15*follow[0]/10000,
                   Math.max(-.017, Math.min(.002, .2*follow[1]/10000)));
        i += count;
        continue;
      }
      const sx = r[7]/(10000*r[3]), sy = r[8]/(10000*r[4]);
      // Linear coefficients on the wire are ten-thousandths, translations tenths.
      const transform = [m[0]*sx, m[1]*sx, m[2]*sy, m[3]*sy,
        m[4] + (m[0]*x + m[2]*y)/1000, m[5] + (m[1]*x + m[3]*y)/1000];
      // Two numbers are the older flexible cue. The explicit third value
      // opts into a planted body, including at a perfectly still wrist.
      if (Array.isArray(follow) && follow.length === 2 &&
          follow.every(v => Number.isFinite(v) && Math.abs(v) <= 1000) && (follow[0] || follow[1])) {
        if (clips === frame.cl) clips = (frame.cl || []).slice();
        const right = x + r[7]/10000, bottom = y + r[8]/10000;
        const dx = follow[0]/10000, dy = follow[1]/10000;
        function shift(v) {
          const w = Math.max(0, Math.min(1, (v-.16)/.22, (.89-v)/.27));
          return [w*dx*(1+1.75*(v-.5)), w*dy];
        }
        let a = y;
        for (const b of [.16,.38,.62,.89,bottom].filter(v => v > y && v <= bottom)) {
          if (b <= a) continue;
          const u = shift(a), v = shift(b);
          const shear = (v[0]-u[0])/(b-a), scale = 1+(v[1]-u[1])/(b-a);
          const tx = u[0]-shear*a, ty = u[1]-(scale-1)*a;
          const stage = (px,py) => [m[4]+(m[0]*px+m[2]*py)/1000, m[5]+(m[1]*px+m[3]*py)/1000];
          const path = [...stage(x+u[0],a+u[1]), ...stage(right+u[0],a+u[1]),
                        ...stage(right+v[0],b+v[1]), ...stage(x+v[0],b+v[1])];
          const clip = clips.push([["MLLLZ",path,0]])-1;
          const matrix = [m[0]*sx,m[1]*sx,(m[0]*shear+m[2]*scale)*sy,
                          (m[1]*shear+m[3]*scale)*sy,...stage(x+shear*y+tx,scale*y+ty)];
          ops.push(["i",alpha,0,entry.key,matrix,-1,clip]);
          a = b;
        }
      } else {
        ops.push(["i", alpha, 0, entry.key, transform, -1, -1]);
      }
      i += count;
    }
    // Discard cached bounds, shapes and picture runs belonging to the original.
    return { s: frame.s, o: ops, fl: frame.fl, cl: clips, h: frame.h, p: frame.p, ph: frame.ph };
  }

  function normalizeFrame(raw) {
    if (!raw || typeof raw !== "object" || !Number.isFinite(Number(raw.s)) || !isArray(raw.o)) return null;
    const ops = [];
    const moment = Number(raw.s);
    let insetSeen = false;
    for (const op of raw.o) {
      if (!isArray(op)) continue;
      if (op[0] === "N") {
        const start = ops.length;
        expandInset(op, ops);
        const fresh = ops.slice(start);
        // The frames that said "~" since the last command: between it and this one.
        if (heldInset) for (const waiting of insetBetween) interpolateInset(waiting, heldInset, heldInsetAt, fresh, moment);
        insetBetween = [];
        heldInset = fresh;
        heldInsetAt = moment;
        insetSeen = true;
      } else if (op[0] === "n" || op[0] === "~") {
        // "n": the inset as the last command drew it; "~": it moved, and the next command (sent at half the frame
        // rate) says where to, so it is drawn between the two when that arrives (the phone sends it whole at least
        // every 15 frames).
        if (!heldInset) continue;
        const start = ops.length;
        for (const held of heldInset) ops.push(held);
        if (op[0] === "~") insetBetween.push({ ops, start, s: moment });
        insetSeen = true;
      } else if (OPS.has(op[0])) ops.push(correctBatter(op));
    }
    if (!insetSeen) insetBetween = [];
    return {
      s: Number(raw.s),
      o: ops,
      fl: isArray(raw.fl) ? raw.fl : [],
      cl: isArray(raw.cl) ? raw.cl : [],
      h: raw.h && typeof raw.h === "object" ? raw.h : null,
      p: raw.p != null && Number.isFinite(Number(raw.p)) ? Number(raw.p) : null,
      // How far ahead of its pose the phone drew the live batter (ms,
      // receiver 55): it shows the hands that much later than `p`.
      ph: raw.ph != null && Number.isFinite(Number(raw.ph)) ? Math.max(0, Number(raw.ph)) : 0
    };
  }

  // A frame that stands alone (the receiver's rehearsal, receiver 65): its
  // inset commands drawn out, and nothing kept between frames, so the live
  // stream's inset ("n", "~") is never touched.
  function plainFrame(raw) {
    if (!raw || typeof raw !== "object" || !Number.isFinite(Number(raw.s)) || !isArray(raw.o)) return null;
    const ops = [];
    for (const op of raw.o) {
      if (!isArray(op)) continue;
      if (op[0] === "N") expandInset(op, ops);
      else if (OPS.has(op[0])) ops.push(correctBatter(op));
    }
    return { s: Number(raw.s), o: ops, fl: isArray(raw.fl) ? raw.fl : [], cl: isArray(raw.cl) ? raw.cl : [], h: null, p: null, ph: 0 };
  }

  // Whether a frame leaves its batter to the live layer.
  function hasLiveSlot(frame) {
    if (frame.__live === undefined) frame.__live = frame.o.some((op) => op[0] === "B");
    return frame.__live;
  }

  // Between two frames' poses, as between their moments.
  function blendPose(a, b, u) {
    return a.p != null && b.p != null ? a.p + (b.p - a.p) * u : a.p;
  }

  // The frame's shapes without their measurements: two frames with the same
  // key differ only in numbers, so they can be blended.
  function walkShape(value, parts) {
    if (isArray(value)) {
      parts.push("[" + value.length);
      for (let index = 0; index < value.length; index += 1) walkShape(value[index], parts);
      parts.push("]");
    } else if (typeof value === "string") {
      parts.push("'" + value);
    } else {
      parts.push("#");
    }
  }

  // One command's shape: its kind, what it names and how many numbers it has.
  const opShapes = new WeakMap();
  function opShape(op) {
    let shape = opShapes.get(op);
    if (shape !== undefined) return shape;
    const parts = [];
    const discrete = DISCRETE[op[0]] || [];
    parts.push("<" + op[0] + op.length);
    for (let index = 1; index < op.length; index += 1) {
      if (discrete.indexOf(index) >= 0 && !isArray(op[index])) parts.push("=" + op[index]);
      else if (op[0] === "s" && index === 6 && isArray(op[6])) parts.push("g" + op[6].length + ":" + op[6][1] + ":" + op[6][2]);
      else walkShape(op[index], parts);
    }
    // A picture drawn mirrored (Nov 19 2026: the bowler's run-on steps on the other foot, the same photograph flipped) is
    // another one: blending it into the unmirrored one would squash it through zero width between two frames.
    const m = op[0] === "i" ? op[4] : null;
    if (isArray(m) && m.length >= 4 && m[0] * m[3] - m[1] * m[2] < 0) parts.push("~");
    shape = parts.join("");
    opShapes.set(op, shape);
    return shape;
  }

  function listsShape(frame) {
    const parts = ["|fl"];
    walkShape(frame.fl, parts);
    parts.push("|cl");
    for (const clip of frame.cl) {
      if (!isArray(clip)) { parts.push("?"); continue; }
      parts.push("{" + clip.length);
      for (const entry of clip) {
        if (isArray(entry)) { parts.push(String(entry[0]) + ":" + (isArray(entry[1]) ? entry[1].length : 0) + ":" + entry[2]); }
      }
    }
    return parts.join("");
  }

  function shapeKey(frame) {
    if (frame.__shape) return frame.__shape;
    const parts = [];
    for (const op of frame.o) parts.push(opShape(op));
    if (frame.__lists === undefined) frame.__lists = listsShape(frame);
    parts.push(frame.__lists);
    frame.__shape = parts.join("");
    return frame.__shape;
  }

  // MARK: Blending what matches (receiver 65)
  //
  // Oct 21 2026 (the owner: "lag with chromecast"; the batting-feel plan's TV
  // item): two frames whose shapes differed anywhere were not blended at all.
  // After contact that is nearly every pair: a running fielder's stride
  // picture changes every few frames, a trail comes and goes. So the struck
  // ball, the fielders and the camera stepped at the 25–30 frames a second the
  // phone sends while an onn drew 45–60. Now the commands of the frame due are
  // matched, in order, to the commands of the same shape in the next one (a
  // longest common run of shapes), and each match is blended toward its
  // partner; a command with no partner is drawn as it is. Never across a cut
  // (the photo that covers the stage changes: the stadium to the replay's
  // field), and never a match that would move further than `MAX_STEP` between
  // two frames (two fielders of the same picture trading places in the
  // drawing order would otherwise slide into each other).
  const MAX_STEP = 2000;
  // The most cells the matching may use: frames of ~60 commands need 3,600.
  const MAX_MATCH_CELLS = 40000;

  // The photo that covers the stage (the stadium, the replay's outfield):
  // the key of the last plain top-level picture whose rect, from its key's
  // size, covers the whole stage. Null when none does.
  function viewOf(frame) {
    if (frame.__view !== undefined) return frame.__view;
    let depth = 0;
    let view = null;
    for (const op of frame.o) {
      if (op[0] === "L") { depth += 1; continue; }
      if (op[0] === "l") { depth -= 1; continue; }
      if (depth || op[0] !== "i" || !(op[1] >= 1000) || !isArray(op[4])) continue;
      const size = pictureSize(op[3]);
      const m = op[4];
      if (!size || m[1] !== 0 || m[2] !== 0 || !(m[0] > 0) || !(m[3] > 0)) continue;
      const left = m[4] / 10, top = m[5] / 10;
      const right = left + size.width * m[0] / 10000, bottom = top + size.height * m[3] / 10000;
      if (left <= 0.5 && top <= 0.5 && right >= STAGE.width - 0.5 && bottom >= STAGE.height - 0.5) view = op[3];
    }
    frame.__view = view;
    return view;
  }

  // Where a command is (tenths), to tell a move from a jump: a picture's
  // translation, a path's first point, words' anchor; null when it has none.
  function anchorOf(op) {
    switch (op[0]) {
      case "i": return isArray(op[4]) && op[4].length === 6 ? [op[4][4], op[4][5]] : null;
      case "f":
      case "s": return isArray(op[4]) && op[4].length >= 2 ? [op[4][0], op[4][1]] : null;
      case "t": return isArray(op[8]) && op[8].length >= 2 ? [op[8][0], op[8][1]] : null;
      default: return null;
    }
  }

  function jumps(a, b) {
    const from = anchorOf(a), to = anchorOf(b);
    if (from && to && (Math.abs(to[0] - from[0]) > MAX_STEP || Math.abs(to[1] - from[1]) > MAX_STEP)) return true;
    // A picture growing or shrinking more than twice over between two frames is another one.
    if (a[0] === "i" && isArray(a[4]) && isArray(b[4])) {
      const sa = Math.abs(a[4][0]) + Math.abs(a[4][1]), sb = Math.abs(b[4][0]) + Math.abs(b[4][1]);
      if (sa > 0 && sb > 0 && (sa > sb * 2 || sb > sa * 2)) return true;
    }
    return false;
  }

  // For each command of `a`, the index of its partner in `b` (or -1), and how
  // many have one: the longest run of commands of the same shapes in the
  // same order, less any that would jump. Kept on `a` for the next draw.
  function matchOps(a, b) {
    if (a.__matchWith === b) return a.__match;
    const n = a.o.length, m = b.o.length;
    const pairs = new Int32Array(n).fill(-1);
    let count = 0;
    if (viewOf(a) === viewOf(b)) {
      const ka = a.o.map(opShape), kb = b.o.map(opShape);
      let start = 0;
      while (start < n && start < m && ka[start] === kb[start]) { pairs[start] = start; start += 1; }
      let endA = n, endB = m;
      while (endA > start && endB > start && ka[endA - 1] === kb[endB - 1]) { endA -= 1; endB -= 1; pairs[endA] = endB; }
      const rows = endA - start, cols = endB - start;
      if (rows > 0 && cols > 0 && (rows + 1) * (cols + 1) <= MAX_MATCH_CELLS) {
        const width = cols + 1;
        const run = new Uint16Array((rows + 1) * width);
        for (let i = rows - 1; i >= 0; i -= 1) {
          for (let j = cols - 1; j >= 0; j -= 1) {
            run[i * width + j] = ka[start + i] === kb[start + j] ? run[(i + 1) * width + j + 1] + 1
              : Math.max(run[(i + 1) * width + j], run[i * width + j + 1]);
          }
        }
        let i = 0, j = 0;
        while (i < rows && j < cols) {
          if (ka[start + i] === kb[start + j]) { pairs[start + i] = start + j; i += 1; j += 1; }
          else if (run[(i + 1) * width + j] >= run[i * width + j + 1]) i += 1;
          else j += 1;
        }
      }
      for (let index = 0; index < n; index += 1) {
        if (pairs[index] >= 0 && jumps(a.o[index], b.o[pairs[index]])) pairs[index] = -1;
      }
      // A command left without a partner (the longest run paired it with
      // another of its shape, too far away: the inset's ball for the
      // stadium's) takes the nearest free command of its shape between its
      // neighbours' partners, so the order still holds.
      const used = new Uint8Array(m);
      for (let index = 0; index < n; index += 1) if (pairs[index] >= 0) used[pairs[index]] = 1;
      let low = 0;
      for (let index = 0; index < n; index += 1) {
        if (pairs[index] >= 0) { low = pairs[index] + 1; continue; }
        let high = m;
        for (let after = index + 1; after < n; after += 1) if (pairs[after] >= 0) { high = pairs[after]; break; }
        const from = anchorOf(a.o[index]);
        let best = -1, bestDistance = Infinity;
        for (let candidate = low; candidate < high; candidate += 1) {
          if (used[candidate] || kb[candidate] !== ka[index] || jumps(a.o[index], b.o[candidate])) continue;
          const to = anchorOf(b.o[candidate]);
          const distance = from && to ? Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]) : 0;
          if (distance < bestDistance) { best = candidate; bestDistance = distance; }
        }
        if (best >= 0) { pairs[index] = best; used[best] = 1; low = best + 1; }
      }
      for (let index = 0; index < n; index += 1) if (pairs[index] >= 0) count += 1;
    }
    a.__matchWith = b;
    a.__match = { pairs, count, lists: (a.__lists === undefined ? (a.__lists = listsShape(a)) : a.__lists)
      === (b.__lists === undefined ? (b.__lists = listsShape(b)) : b.__lists) };
    return a.__match;
  }

  // Blends `a` toward `b` into `out` (a frame of a's shapes, from
  // `cloneFrame`) where `match` pairs their commands; every other command,
  // and the filter and clip lists when theirs differ, as `a` has them.
  function blendMatchedInto(out, a, b, match, u) {
    const pairs = match.pairs;
    for (let index = 0; index < a.o.length; index += 1) {
      const opA = a.o[index];
      const partner = pairs[index];
      const opB = partner >= 0 ? b.o[partner] : opA;
      const t = partner >= 0 ? u : 0;
      const op = out.o[index];
      const discrete = DISCRETE[opA[0]] || [];
      op[0] = opA[0];
      for (let field = 1; field < opA.length; field += 1) {
        const x = opA[field];
        if (discrete.indexOf(field) >= 0) op[field] = x;
        else if (typeof x === "number") op[field] = x + (opB[field] - x) * t;
        else if (isArray(x) && isArray(op[field])) blendInto(op[field], x, opB[field], t);
        else op[field] = x;
      }
    }
    out.s = a.s + (b.s - a.s) * u;
    out.p = blendPose(a, b, u);
    blendInto(out.fl, a.fl, match.lists ? b.fl : a.fl, match.lists ? u : 0);
    blendInto(out.cl, a.cl, match.lists ? b.cl : a.cl, match.lists ? u : 0);
    return out;
  }

  // A fresh frame `u` of the way from `a` to `b`, blending what matches (as
  // the timeline does; for films and previews).
  function blendMatched(a, b, u) {
    if (shapeKey(a) === shapeKey(b)) return blendFrames(a, b, u);
    const out = cloneFrame(a);
    return blendMatchedInto(out, a, b, matchOps(a, b), u);
  }

  function blendValue(a, b, u) {
    if (typeof a === "number" && typeof b === "number") return a + (b - a) * u;
    if (isArray(a) && isArray(b)) {
      const out = new Array(a.length);
      for (let index = 0; index < a.length; index += 1) out[index] = blendValue(a[index], b[index], u);
      return out;
    }
    return a;
  }

  // The moment between two frames of the same shapes, `u` of the way from a to b.
  function blendFrames(a, b, u) {
    const ops = new Array(a.o.length);
    for (let index = 0; index < a.o.length; index += 1) {
      const opA = a.o[index];
      const opB = b.o[index];
      const discrete = DISCRETE[opA[0]] || [];
      const op = new Array(opA.length);
      op[0] = opA[0];
      for (let field = 1; field < opA.length; field += 1) {
        op[field] = discrete.indexOf(field) >= 0 ? opA[field] : blendValue(opA[field], opB[field], u);
      }
      ops[index] = op;
    }
    return { s: a.s + (b.s - a.s) * u, o: ops, fl: blendValue(a.fl, b.fl, u), cl: blendValue(a.cl, b.cl, u), h: null,
      p: blendPose(a, b, u) };
  }

  // Blends `a` toward `b` into `out`, a frame of the same shapes from
  // `cloneFrame`. Drawing thirty blended frames a second as new arrays kept
  // the Chromecast's garbage collector busy, and each collection cost a
  // frame (build 121: ~26 a 15 s innings stretch, up to 13 ms each).
  function blendInto(out, a, b, u) {
    for (let index = 0; index < a.length; index += 1) {
      const x = a[index];
      const y = b[index];
      if (typeof x === "number" && typeof y === "number") out[index] = x + (y - x) * u;
      else if (isArray(x) && isArray(y) && isArray(out[index])) blendInto(out[index], x, y, u);
      else out[index] = x;
    }
  }

  function cloneValue(value) {
    return isArray(value) ? value.map(cloneValue) : value;
  }

  function cloneFrame(frame) {
    return { s: frame.s, o: frame.o.map(cloneValue), fl: cloneValue(frame.fl), cl: cloneValue(frame.cl), h: null, p: frame.p };
  }

  function blendFramesInto(out, a, b, u) {
    for (let index = 0; index < a.o.length; index += 1) {
      const opA = a.o[index];
      const opB = b.o[index];
      const op = out.o[index];
      const discrete = DISCRETE[opA[0]] || [];
      op[0] = opA[0];
      for (let field = 1; field < opA.length; field += 1) {
        const x = opA[field];
        if (discrete.indexOf(field) >= 0) op[field] = x;
        else if (typeof x === "number") op[field] = x + (opB[field] - x) * u;
        else if (isArray(x) && isArray(op[field])) blendInto(op[field], x, opB[field], u);
        else op[field] = x;
      }
    }
    out.s = a.s + (b.s - a.s) * u;
    out.p = blendPose(a, b, u);
    blendInto(out.fl, a.fl, b.fl, u);
    blendInto(out.cl, a.cl, b.cl, u);
    return out;
  }

  // MARK: The same commands, the same arrays (receiver 114, Nov 27 2026)
  //
  // qqxemq6y (the owner's AB iPhone game on staging 113, the Living Room TV's Ultra): the frame loop every 41-66 ms at
  // pace 26, drawMs 12-16 in play, the page's own script 430-510 ms a second. Each frame and live batter arrives as new
  // arrays though most of its commands are the frame before's again (the stadium, the pitch's marks, the standing
  // fielders; the batter's legs, pelvis, torso and head), and the receiver wrote each one out as text again (opKey),
  // worked out its shape (opShape) and its bounds again, every frame. Now a command equal to its partner in the frame
  // before is that very array: what is worked out from a command once (keyed by the array) is worked out once. Partners
  // are found by place, allowing for up to two commands inserted or removed at a time (`shift`), so commands that changed in
  // place (a fielder moving) keep the rest in step. Commands are never written to once received, so sharing is safe.
  function sameValue(a, b) {
    if (a === b) return true;
    if (!isArray(a) || !isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      const x = a[index], y = b[index];
      if (x === y) continue;
      if (!isArray(x) || !isArray(y) || !sameValue(x, y)) return false;
    }
    return true;
  }
  // `ops`' commands equal to their partners in `before` replaced by those (in place); how many were.
  const SHARE_REACH = [1, -1, 2, -2];
  function shareOps(ops, before) {
    if (!before || !before.length || !ops.length) return 0;
    let shift = 0, shared = 0;
    for (let index = 0; index < ops.length; index += 1) {
      const at = index + shift, op = ops[index];
      if (at >= 0 && at < before.length && sameValue(op, before[at])) { ops[index] = before[at]; shared += 1; continue; }
      // Up to two removed here (a fielder's shadow and picture together), or inserted.
      for (const step of SHARE_REACH) {
        const near = at + step;
        if (near >= 0 && near < before.length && sameValue(op, before[near])) { ops[index] = before[near]; shift += step; shared += 1; break; }
      }
    }
    return shared;
  }
  const opsShared = { shared: 0, total: 0 };

  // MARK: Commands sent as references (receiver 115, Nov 27 2026)
  //
  // The iPhone's redraw sets ("fs", 22-55 KB, up to 9 a second in qqxemq6y) were the 20-40 ms message tasks behind most
  // of the Living Room Ultra's 100 ms frames (receiver 114 traced): the Cast framework parses every byte twice, and most
  // of a frame's commands are the frame before's again. With `ready.refs`, a phone may send a frame (`f`, or each frame
  // of an `fs`) with `r`, the stamp of a frame it sent before, and in its `o` a whole number k for "command k of that
  // frame" (its `o` as sent, before the inset is drawn out); its hello says `refs: 1`. The receiver keeps each frame's
  // commands by stamp (`createRefBook`, the last REF_FRAMES, only for such a phone) and puts the very arrays back (so receiver 114's shared commands see them as
  // the same at once); a frame whose `r` it no longer holds, or a number that names no command, isn't drawn and the
  // phone is told (`{t: "refs", miss}`) to send its next frame whole. A frame without `r` is as before: old phones
  // never send one, and a phone sends whole frames to a receiver that doesn't say `refs` (114 and older).
  // Nov 27 2026 (the plain stream ran worse on 115 than on 114 in one A/B): 16, not 48 (a phone refers to the frame it
  // sent last, a redraw set's frames to the one before them); and only for a phone whose hello says `refs: 1`, so an old
  // phone's frames cost the receiver nothing more than on 114 (receiver-scene.js `helloRefs`).
  const REF_FRAMES = 16;
  function createRefBook(limit) {
    const kept = new Map();
    const most = limit || REF_FRAMES;
    function remember(raw) {
      const stamp = Number(raw.s);
      if (!Number.isFinite(stamp) || !isArray(raw.o)) return;
      kept.delete(stamp);
      kept.set(stamp, raw.o);
      if (kept.size > most) kept.delete(kept.keys().next().value);
    }
    return {
      get size() { return kept.size; },
      // `raw` with its references put back (in place), kept as a base for later frames; null when one can't be.
      resolve(raw) {
        if (!raw || typeof raw !== "object" || !isArray(raw.o)) return raw;
        if (raw.r == null) { remember(raw); return raw; }
        const base = kept.get(Number(raw.r));
        if (!base) return null;
        const ops = raw.o;
        for (let index = 0; index < ops.length; index += 1) {
          const entry = ops[index];
          if (typeof entry !== "number") continue;
          const op = Number.isInteger(entry) && entry >= 0 ? base[entry] : undefined;
          if (!isArray(op)) return null;
          ops[index] = op;
        }
        remember(raw);
        return raw;
      },
      clear() { kept.clear(); }
    };
  }
  // The phones' rule (iOS CastFrameRefs, Android core CastFrameRefs), for the benches and tests: each command equal to
  // its partner in `base` (by place, up to two inserted or removed at a time, as shareOps) as that partner's index.
  // `same` compares two commands (their text, as a phone has them).
  function encodeRefs(ops, base, same) {
    const equal = same || ((a, b) => JSON.stringify(a) === JSON.stringify(b));
    const out = new Array(ops.length);
    let shift = 0, refs = 0;
    for (let index = 0; index < ops.length; index += 1) {
      const at = index + shift, op = ops[index];
      out[index] = op;
      if (!base) continue;
      if (at >= 0 && at < base.length && equal(op, base[at])) { out[index] = at; refs += 1; continue; }
      for (const step of SHARE_REACH) {
        const near = at + step;
        if (near >= 0 && near < base.length && equal(op, base[near])) { out[index] = near; shift += step; refs += 1; break; }
      }
    }
    return { o: out, refs };
  }

  // The frames on their way to the screen, by moment. A redraw (a newer
  // epoch) replaces everything from its first moment on, and frames of an
  // older epoch still arriving are dropped.
  function createTimeline(options) {
    let frames = [];
    let epoch = 0;
    // Whether frames of different shapes blend the commands that match
    // (receiver 65; the bench's `x.blend: "whole"` turns it off).
    let blendsMatches = !(options && options.matches === false);
    // How a message becomes a frame (`plainFrame` for the rehearsal).
    const normalize = (options && options.normalize) || normalizeFrame;
    // The blended frame `at` hands out, reused while the shapes stay the same.
    let scratch = null;
    let scratchShape = null;
    // The HUD changes waiting for their moment, oldest first.
    let huds = [];
    // Receiver 114: the frame that came last, whose commands the next one shares where they are the same.
    let last = null;
    const sharing = !(options && options.share === false);
    function share(frame, before) {
      if (!sharing || !before) return;
      opsShared.shared += shareOps(frame.o, before.o);
      opsShared.total += frame.o.length;
    }

    function insert(frame) {
      let index = frames.length;
      while (index > 0 && frames[index - 1].s > frame.s) index -= 1;
      if (index > 0 && frames[index - 1].s === frame.s) frames[index - 1] = frame;
      else frames.splice(index, 0, frame);
      if (frame.h) {
        huds = huds.filter((entry) => entry.s !== frame.s);
        huds.push({ s: frame.s, h: frame.h });
        huds.sort((x, y) => x.s - y.s);
      }
      if (frames.length > MAX_QUEUE) frames = frames.slice(frames.length - MAX_QUEUE);
    }

    return {
      get epoch() { return epoch; },
      get length() { return frames.length; },
      get blendsMatches() { return blendsMatches; },
      // The frames held, oldest first (tests).
      get frames() { return frames.slice(); },
      set blendsMatches(value) { blendsMatches = !!value; },
      get newest() { return frames.length ? frames[frames.length - 1] : null; },

      // One frame ("f"): ignored when an older epoch's.
      add(rawFrame, frameEpoch) {
        const frame = normalize(rawFrame);
        if (!frame) return null;
        const e = Number(frameEpoch) || 0;
        if (e < epoch) return null;
        epoch = e;
        // Receiver 114: its commands the same as the frame before's are those arrays.
        share(frame, last);
        last = frame;
        insert(frame);
        return frame;
      },

      // A redraw ("fs"): its frames replace those from its first moment on.
      replace(rawFrames, frameEpoch) {
        const e = Number(frameEpoch) || 0;
        if (e < epoch || !isArray(rawFrames)) return [];
        epoch = e;
        const incoming = rawFrames.map((raw) => normalize(raw)).filter(Boolean).sort((x, y) => x.s - y.s);
        if (!incoming.length) return [];
        // Receiver 114: each frame's commands shared with the one before it (the first with the last frame that came).
        incoming.forEach((frame) => { share(frame, last); last = frame; });
        const from = incoming[0].s;
        frames = frames.filter((frame) => frame.s < from);
        huds = huds.filter((entry) => entry.s < from);
        incoming.forEach(insert);
        return incoming;
      },

      // What to draw at phone moment `now`: the frame due, blended toward
      // the next when they are the same shapes. Frames before the one due
      // are let go.
      at(now) {
        let due = -1;
        for (let index = 0; index < frames.length; index += 1) {
          if (frames[index].s <= now) due = index; else break;
        }
        if (due < 0) return null;
        if (due > 0) frames = frames.slice(due);
        const a = frames[0];
        const b = frames[1];
        if (b && b.s - a.s <= MAX_BLEND_GAP && b.s > a.s) {
          const same = shapeKey(a) === shapeKey(b);
          // Receiver 65: frames of different shapes blend what matches.
          const match = same || !blendsMatches ? null : matchOps(a, b);
          if (same || (match && match.count > 0)) {
            const u = Math.min(1, Math.max(0, (now - a.s) / (b.s - a.s)));
            if (u <= 0) return { frame: a, stamp: a.s, blended: false };
            if (scratchShape !== shapeKey(a)) { scratch = cloneFrame(a); scratch.scratch = true; scratchShape = shapeKey(a); }
            const frame = same ? blendFramesInto(scratch, a, b, u) : blendMatchedInto(scratch, a, b, match, u);
            // Receiver 112: the frames it is blended from, and which of b's commands each of its own is blended toward
            // (null: the same place), so a command the same in both can be known without reading the scratch's numbers.
            scratch.__from = a; scratch.__to = b; scratch.__pairs = same ? null : match.pairs;
            return { frame, stamp: a.s, blended: true, partly: !same };
          }
        }
        return { frame: a, stamp: a.s, blended: false };
      },

      // The newest HUD due at `now`, once; null when nothing new.
      hudAt(now) {
        let latest = null;
        while (huds.length && huds[0].s <= now) latest = huds.shift().h;
        return latest;
      },

      clear() { frames = []; huds = []; last = null; },

      // A new phone (or the same one, started again) counts epochs afresh.
      reset() { frames = []; huds = []; epoch = 0; last = null; }
    };
  }

  // The live batter (receiver 51): the newest "b" message, drawn into each
  // frame's "B" slot from the moment it arrives. It is not held for its
  // moment or blended with the one before: either would show an older pose.
  // The phone draws it for about the moment it lands here.
  function createLiveLayer() {
    let current = null;
    return {
      get current() { return current; },
      // Newest wins; one older than the batter held (out of order) is dropped.
      set(raw) {
        const frame = normalizeFrame(raw);
        if (!frame) return null;
        if (current && frame.s < current.s) return null;
        frame.h = null;
        // Receiver 114: his commands the same as the live batter before's are those arrays.
        if (current) { opsShared.shared += shareOps(frame.o, current.o); opsShared.total += frame.o.length; }
        current = frame;
        return frame;
      },
      clear() { current = null; }
    };
  }

  // How old the pose of the batter drawn at phone moment `now` is, in ms:
  // the live batter's for a frame with a slot, the frame's own otherwise.
  // Null when the phone didn't say (before build 157, or no camera).
  function poseAge(now, frame, live) {
    if (!frame || !Number.isFinite(now)) return null;
    const pose = hasLiveSlot(frame) ? (live ? live.p : null) : frame.p;
    return pose == null ? null : now - pose;
  }

  // How far ahead of its pose the batter drawn for this frame was drawn
  // (ms): the live batter's for a frame with a slot, else none. Null when
  // its pose age is unknown, as `poseAge`.
  function poseAhead(frame, live) {
    if (!frame) return null;
    const source = hasLiveSlot(frame) ? live : frame;
    if (!source || source.p == null) return null;
    return source.ph || 0;
  }

  // Maps the phone's moments to this TV's clock. The phone measures the
  // offset (this clock minus its own) from round trips and sends it; until
  // then, a frame is shown as soon as it arrives.
  function createClock() {
    let offset = null;
    let provisional = null;
    return {
      get synced() { return offset !== null; },
      get offset() { return offset !== null ? offset : provisional; },
      set(value) { if (Number.isFinite(Number(value))) offset = Number(value); },
      // A frame arrived at local `local` for phone moment `stamp`.
      noteArrival(stamp, local) {
        if (offset === null && provisional === null) provisional = local - stamp;
      },
      phoneNow(local) {
        const o = offset !== null ? offset : provisional;
        return o === null ? null : local - o;
      },
      reset() { offset = null; provisional = null; }
    };
  }

  // The test builds' status line on the TV (`debug: 1` hellos), from a `stats` report. Receiver 110 (Nov 23 2026,
  // tbvfx4s3): it read "scene 27 fps · draw 3.8/24.7 ms", and the owner read that as "drawing at 3 or 4 out of 30". Each
  // number now says what it is: draws a second, the phone's frames arriving a second, and each draw's milliseconds.
  function debugLine(stats) {
    const seconds = 2; // `stats` go every 2 s (receiver-scene.js housekeeping)
    const parts = [stats.fps + " draws a second", Math.round((stats.frames || 0) / seconds) + " frames a second in",
      "each draw " + stats.drawMs + " ms (longest " + stats.drawMax + ")", "frames late " + stats.behind + " ms"];
    if (stats.pose != null) {
      parts.push("batter's pose " + stats.pose + "/" + stats.pose90 + " ms old"
        + (stats.ahead ? ", drawn " + stats.ahead + " ahead = " + stats.eff + "/" + stats.eff90 + " ms" : ""));
    }
    parts.push("queue " + stats.queue, "images " + stats.images, stats.w + " wide (" + stats.canvas + ")");
    return parts.join(" · ") + (stats.synced ? "" : " · not synced");
  }

  // The p-th percentile (0..1) of a list of numbers.
  function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  // MARK: Pictures

  // A named picture's key ends in its size on the phone ("bowler-3-119x301"),
  // and the phone's matrices map that many pixels onto the stage. The TV
  // draws whatever file it has into that rect, so a sharper copy of the same
  // art (more pixels) lands in the same place. Keys without a size (pictures
  // known by a hash of their pixels) are drawn at the file's own size.
  function pictureSize(key) {
    const match = /-(\d+)x(\d+)$/.exec(String(key == null ? "" : key));
    if (!match) return null;
    const width = Number(match[1]), height = Number(match[2]);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // MARK: Canvas size

  // How wide the canvas is drawn. A Chromecast Ultra rasterises the canvas
  // in software: 13–15 frames a second at 1920 x 1080, 25–30 at 1280 x 720.
  // Devices running Android TV (the Google TV Streamer, Chromecast with
  // Google TV 4K and HD, TVs with Cast built in) start at 1920 and drop to
  // 1280 for good if they can't keep `minFps`; the Linux Cast dongles
  // (Chromecast 1st–3rd generation, Ultra) stay at 1280 and never try.
  const CANVAS = { wide: 1920, narrow: 1280, weak: 854, minFps: 25 };

  // Where the TV keeps what it remembers (the canvas width it settled on)
  // and the pictures phones sent (IndexedDB). The staging receiver is the
  // same files in the production site's `staging/` folder (Oct 19 2026,
  // docs/design/CAST_SCENE.md "Chromecast environments"): one origin, so one
  // localStorage and one IndexedDB. Served from a folder named `staging` it
  // keeps its own names, so a test on it never narrows production's canvas
  // or fills production's picture cache. Production keeps the names it has
  // always had. `lab/` (Dec 29 2026, the unpublished "RallyCade Lab" app, our
  // own registered TVs only) keeps its own the same way.
  function storageNames(pathname) {
    const folder = /\/(staging|lab)\/[^/]*$/.exec(String(pathname || "")), suffix = folder ? "-" + folder[1] : "";
    // Receiver 77: `kept`, the receiver's own pictures kept on the TV (receiver-scene.js keptURL).
    return { canvas: "rallycade-scene-canvas" + suffix, pictures: "rallycade-scene" + suffix, kept: "rallycade-receiver-pictures" + suffix };
  }

  // The 32-bit Cast dongles (Chromecast 2nd and 3rd generation: "Linux
  // armv7l", CrKey) draw a quarter as fast as an Ultra ("Linux aarch64").
  // iOS 184–199 at a house party (Oct 18 2026) drew 7–10 fps on one, the
  // page's loop every ~105 ms with frames arriving on time; the same stream
  // drew 29 on the Ultra, and the Ultra with its page slowed threefold (the
  // bench's cpu=3) drew 8. The weak plan: an 854 canvas, no blended redraws,
  // glows unblurred (`WEAK_TUNED` in receiver-scene.js), and `weak: 1` in
  // `ready` so the phone sends at the TV's pace.
  function isWeakDongle(ua) {
    const text = String(ua || "");
    return /CrKey/.test(text) && /armv7l/.test(text) && !/Android|GoogleTV|Google TV|Fuchsia/i.test(text);
  }

  // Receiver 68 (Oct 23 2026, kab7kfvv, the owner on 217 at a living-room TV:
  // "Lagging on chromecast, lags more with bowlers view enabled"): a Chromecast
  // dongle (CrKey on Linux, Ultra included: "Linux aarch64") held 30 fps for an
  // innings without the bowler's-end view and fell to 22, frames drawn up to
  // 451 ms late, with it on. Only TVs with Android or Google TV (and Fuchsia
  // displays) draw it; on the dongles the receiver doesn't offer it in `ready`,
  // so phones leave it out of every frame (iOS `receiverDrawsInset`, Android
  // `receiverInset`), and it loads none of its pictures.
  function drawsInset(ua) {
    const text = String(ua || "");
    if (!/CrKey/.test(text)) return true;
    return /Android|GoogleTV|Google TV|Fuchsia/i.test(text);
  }

  // Receiver 116 (Nov 27 2026, ee31g5d3 and rd0wje8g: the owner's Android and iPhone on the Living Room TV's Chromecast
  // Ultra, "Cricket can a bit smoother with older Chromecast", "Quite laggy overall": the TV's loop every 41-69 ms at
  // pace 21-24, its page's thread 300-500 ms of script and up to 680 ms of long tasks a 2 s report while the camera
  // moved): the Ultra, a CrKey dongle on 64-bit Linux (not Android TV, Google TV or a Fuchsia display; a 32-bit one is
  // `isWeakDongle`), draws the stadium on one opaque canvas with the photo in it (`LIGHT_TUNED`), so its GPU
  // composites one layer under the HUD instead of the photo's, the canvas over it and the shading. On the Guest Room
  // TV's Ultra (the same model) that cut the page's script ~10% and its long tasks ~25% on both phones' recorded
  // streams, moving camera and still, and the 2 s reports under 25 a second from 13 to 5 of 55 (iOS) and 5 to 3
  // (Android), with the 1280 canvas, blending and glows as they were.
  function isLightDongle(ua) {
    const text = String(ua || "");
    return /CrKey/.test(text) && /aarch64/.test(text) && !/Android|GoogleTV|Google TV|Fuchsia/i.test(text);
  }

  // `device`: `ua` (navigator.userAgent), `pinned` (a width the phone or the
  // bench asked for in `hello`), `wide` (the phone's hello allows 1920: build
  // 134 on), `remembered` (what this TV found last time: `{ua, width}`).
  // Returns the most pixels across, whether to keep watching the frame
  // rate, and why (sent in `stats`). Phones that don't allow it (the App
  // Store's 2.6) keep the 1280 canvas they were released with.
  function canvasPlan(device) {
    const plan = widthPlan(device);
    // Receiver 116: the Ultra's light plan, whatever width it draws (`device.light` 0 or 1: the bench's `x.light`).
    const light = device && device.light !== undefined && device.light !== null ? !!device.light : isLightDongle(device && device.ua);
    if (!plan.weak && light) plan.light = true;
    return plan;
  }
  function widthPlan(device) {
    const ua = String((device && device.ua) || "");
    const pinned = Number(device && device.pinned);
    const weak = !!(device && device.weak) || isWeakDongle(ua);
    if (pinned >= 320) return Object.assign({ width: Math.min(CANVAS.wide, Math.round(pinned)), adaptive: false, why: "asked" }, weak ? { weak: true } : {});
    if (weak) return { width: CANVAS.weak, adaptive: false, why: "weak", weak: true };
    if (!(device && device.wide)) return { width: CANVAS.narrow, adaptive: false, why: "phone" };
    const remembered = device && device.remembered;
    if (remembered && remembered.ua === ua && Number(remembered.width) <= CANVAS.narrow) {
      return { width: CANVAS.narrow, adaptive: false, why: "slow-before" };
    }
    if (/Android|GoogleTV|Google TV/i.test(ua)) return { width: CANVAS.wide, adaptive: true, why: "tv" };
    return { width: CANVAS.narrow, adaptive: false, why: "dongle" };
  }

  // The canvas's width for a stage box `box` CSS pixels wide: the screen's
  // own pixels, at most `max`, never more than the screen has.
  function canvasWidth(box, pixelRatio, max) {
    const ratio = Math.min(Number(pixelRatio) || 1, 2);
    return Math.max(1, Math.round(Math.min(max, (Number(box) || 0) * ratio)));
  }

  // Watches a wide canvas's frame rate: how long from each animation frame
  // that drew to the next frame. `tick(now, drew)` once per animation frame
  // while the stadium is on; it answers true when `strikes` batches in a row
  // had a median slower than `minFps`. A gap over a second (the stadium
  // waiting, a hidden page) is no measure of drawing and is skipped.
  function createRateWatch(options) {
    const batch = (options && options.batch) || 20;
    const strikesToDrop = (options && options.strikes) || 2;
    const slowest = 1000 / ((options && options.minFps) || CANVAS.minFps);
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
      if (!drew || !plan || !plan.light || plan.weak || plan.why === "asked" || width <= 960 || width > CANVAS.narrow) {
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

  // MARK: Steady before the first ball (receiver 65)
  //
  // Oct 21 2026 (the owner: "worse at the start"; the batting-feel plan's TV
  // item): an onn drew 17, 32, 18, 32 frames a second through the first ball
  // and 45 only from ~14 s; build 207 on the Ultra climbed 1 → 27 over 18 s.
  // The phone held the first ball only until a frame had every picture
  // (`whole`). Now the TV says `steady` once it has drawn at least `fps`
  // frames a second for `window` ms with no gap over `maxGap` (a hitch), and
  // a phone that says it waits (hello `steady: 1`) holds the first ball until
  // then, at most its own cap. A TV that can't reach `fps` (a 32-bit
  // Chromecast at 9, an LG C3 at 23) is steady once `plateau` ms in its rate
  // holds (the last window within 15% of the one before: neither falling nor
  // still climbing): it is as smooth as it gets. `start` at the first whole frame, `draw` at each
  // drawn one; the verdict comes once.
  //
  // Receiver 67 (build 215, w84tyjvq/x4n1rrhk, Oct 22 2026): the owner's
  // Chromecast Ultra draws 19–21.5 a second, never 25, so every innings
  // waited for the plateau: 5.7–7.9 s after the stadium came on, once the
  // phone's 8 s cap, with the player standing at the crease ("TV pauses 5
  // (loading 5)"). Its rate now holds when its last `plateauWindow` ms (1 s)
  // is within 15% of the first second of the last `plateau` ms (3 s; two
  // windows of 2 s before), so a TV drawing evenly at 21 is steady 3 s after
  // its first whole frame (with 2 s since its last hitch); one still climbing
  // or falling 2 a second each second waits until it is within 15% of where
  // it settles.
  const STEADY = { fps: 25, window: 2000, maxGap: 100, plateau: 3000, plateauWindow: 1000, hold: 0.85 };

  // MARK: Start-up reports (receiver 83, Nov 10 2026)
  //
  // qnkrpct6, iOS 293 on the Living Room TV's Chromecast Ultra ("Started quite slow … FPS of 11 or 7 or 17 or 20 or
  // 12"): the stadium came on 4 s after the TV answered, with seven of the player's 21 dyed kit and gear pieces still on
  // their way. The TV's frame loop ran every 139 ms, then 85-87 ms, while it took them in, and the phone's pace
  // (CastPace.Governor) read those reports as the TV's capacity: 21 → 17 → 15, and 15 held for 30 s before it tried
  // higher. A report taken while the start's pictures were still coming in or loading measures their decoding, not the
  // TV: it now says `warm` and gives its rate as `wfps` and `wgap` instead of `fps` and `gap`. A phone's pace takes a
  // report without `fps` for a stall and changes nothing, and its draw-rate watch skips one too (iOS CricketTVDrawRate,
  // Android TVWatch), so every phone, old ones included, waits for a report of the TV itself. Only in the stadium's
  // first WARM_REPORT_MS: a TV still slow after that is paced as before (receiver 70's lag notes).
  const WARM_REPORT_MS = 8000;
  // `stats` as measured; `state`: ms since the stadium came on (`sinceOn`, null while it is off), phone pictures
  // still arriving (`uploading`) or decoded during this report (`received`), the receiver's own pictures loading
  // (`loading`), and draws that lacked a picture (`missing`).
  function warmReport(stats, state) {
    const since = state && state.sinceOn != null ? Number(state.sinceOn) : NaN;
    if (!(since >= 0 && since <= WARM_REPORT_MS)) return stats;
    if (!["uploading", "received", "loading", "missing"].some((key) => Number(state[key]) > 0)) return stats;
    const out = Object.assign({}, stats, { warm: 1 });
    if ("fps" in out) { out.wfps = out.fps; delete out.fps; }
    if ("gap" in out) { out.wgap = out.gap; delete out.gap; }
    return out;
  }

  // Whether an attempt at the opening's hidden shot (receiver 166) lets play begin: `pass` 1 is the whole delivery, later
  // ones the contact and the field's cut again. The first asks for the rate too. A retry looks for the freeze alone
  // (receiver 204): a Chromecast Ultra drew it with no gap over 84 ms and was sent round again for running at 22, up to
  // 4.5 s of "Getting the TV ready", though its best is 24-26 and the steady window that follows asks for 25 by itself.
  const OPENING = Object.freeze({ maxGap: 100, fps: 24, retryFps: 20 });
  function openingSmooth(pass, gap, fps) {
    return gap <= OPENING.maxGap && fps >= (pass > 1 ? OPENING.retryFps : OPENING.fps);
  }

  function createSteadyWatch(options) {
    const fps = (options && options.fps) || STEADY.fps;
    const span = (options && options.window) || STEADY.window;
    const maxGap = (options && options.maxGap) || STEADY.maxGap;
    const plateau = (options && options.plateau) || STEADY.plateau;
    const plateauSpan = (options && options.plateauWindow) || STEADY.plateauWindow;
    const hold = (options && options.hold) || STEADY.hold;
    let since = null;
    let times = [];
    let verdict = null;
    // When the current run without a hitch began.
    let runFrom = null;
    function rate(from, to) {
      let count = 0;
      for (const t of times) if (t > from && t <= to) count += 1;
      return count * 1000 / (to - from);
    }
    return {
      get verdict() { return verdict; },
      get started() { return since !== null; },
      start(now) { since = now; times = []; verdict = null; runFrom = now; },
      reset() { since = null; times = []; verdict = null; runFrom = null; },
      // How far along the current run without a hitch is, 0…1 (1 once steady).
      progress(now) {
        if (verdict) return 1;
        if (since === null || runFrom === null) return 0;
        return Math.max(0, Math.min(1, (now - runFrom) / span));
      },
      draw(now) {
        if (since === null || verdict) return null;
        const last = times.length ? times[times.length - 1] : since;
        // A hitch: a gap over `maxGap`, or over two and a half of this TV's
        // usual gaps (a 32-bit Chromecast draws every ~110 ms).
        const gaps = [];
        for (let index = Math.max(1, times.length - 30); index < times.length; index += 1) gaps.push(times[index] - times[index - 1]);
        const usual = gaps.length >= 10 ? percentile(gaps, 0.5) : 0;
        if (now - last > Math.max(maxGap, usual * 2.5)) runFrom = now;
        times.push(now);
        while (times.length && times[0] < now - 2 * span) times.shift();
        if (now - runFrom < span) return null;
        const recent = rate(now - span, now);
        if (recent >= fps - 0.01) {
          verdict = { fps: Math.round(recent * 10) / 10, why: "fast", after: Math.round(now - since) };
        } else if (now - since >= plateau && recent >= 4) {
          const last = rate(now - plateauSpan, now);
          const before = rate(now - plateau, now - plateau + plateauSpan);
          // Neither falling nor still climbing: within `1 - hold` of the window before.
          if (before > 0 && last >= before * hold && last * hold <= before) verdict = { fps: Math.round(recent * 10) / 10, why: "plateau", after: Math.round(now - since) };
        }
        return verdict;
      }
    };
  }

  // Path commands and their points (tenths) to drawing calls, given a target
  // with moveTo/lineTo/quadraticCurveTo/bezierCurveTo/closePath (Path2D).
  function tracePath(target, commands, points) {
    let p = 0;
    const v = (index) => points[index] / 10;
    for (let index = 0; index < commands.length; index += 1) {
      switch (commands[index]) {
        case "M": target.moveTo(v(p), v(p + 1)); p += 2; break;
        case "L": target.lineTo(v(p), v(p + 1)); p += 2; break;
        case "Q": target.quadraticCurveTo(v(p), v(p + 1), v(p + 2), v(p + 3)); p += 4; break;
        case "C": target.bezierCurveTo(v(p), v(p + 1), v(p + 2), v(p + 3), v(p + 4), v(p + 5)); p += 6; break;
        case "Z": target.closePath(); break;
        default: break;
      }
    }
    return target;
  }

  // The CSS colours drawn every frame, made once each (receiver 57): a
  // string a command a frame kept the Chromecast's collector busy.
  const colors = new Map();

  function cssColor(color, multiply) {
    if (!isArray(color)) return "rgba(0,0,0,0)";
    let r = color[0], g = color[1], b = color[2], a = color[3] / 1000;
    if (multiply) {
      r = r * multiply[0] / 255; g = g * multiply[1] / 255; b = b * multiply[2] / 255; a *= multiply[3] / 1000;
    }
    r = Math.round(r); g = Math.round(g); b = Math.round(b);
    const alpha = Math.round(Math.max(0, Math.min(1, a)) * 1000);
    const key = ((r * 256 + g) * 256 + b) * 1001 + alpha;
    let css = colors.get(key);
    if (css === undefined) {
      css = "rgba(" + r + "," + g + "," + b + "," + (alpha / 1000).toFixed(3) + ")";
      if (colors.size >= 4096) colors.clear();
      colors.set(key, css);
    }
    return css;
  }

  // MARK: Cheap drawing on a Chromecast (receiver 57)

  // A filter list's blur (stage points, several in a row add as their
  // squares do) and colour multiply.
  function filterParts(list) {
    let squares = 0;
    let multiply = null;
    if (isArray(list)) {
      for (const filter of list) {
        if (!isArray(filter)) continue;
        if (filter[0] === "b") { const radius = Number(filter[1]) / 10; if (radius > 0) squares += radius * radius; }
        if (filter[0] === "m" && isArray(filter[1])) multiply = filter[1];
      }
    }
    return { blur: Math.sqrt(squares), multiply };
  }

  // Where a command paints, in stage points [left, top, right, bottom]
  // before any blur; null when it can't be told. `size` gives a picture's
  // drawn size by key.
  function opBounds(op, size) {
    switch (op[0]) {
      case "f":
      case "s": {
        const points = op[4];
        if (!isArray(points) || points.length < 2) return null;
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (let index = 0; index + 1 < points.length; index += 2) {
          const x = points[index], y = points[index + 1];
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
        if (!(right >= left) || !(bottom >= top)) return null;
        let pad = 0;
        if (op[0] === "s") {
          const geometry = isArray(op[6]) ? op[6] : [10, 0, 0, 100];
          const half = Math.max(0.01, geometry[0] / 10) / 2;
          // A mitred corner can reach out `miterLimit` half widths.
          pad = half * (geometry[2] === 0 ? Math.max(1, geometry[3] / 10) : 1) + 1;
        }
        return [left / 10 - pad, top / 10 - pad, right / 10 + pad, bottom / 10 + pad];
      }
      case "i": {
        const m = op[4];
        const drawn = size && size(op[3]);
        if (!isArray(m) || !drawn) return null;
        const a = m[0] / 10000, b = m[1] / 10000, c = m[2] / 10000, d = m[3] / 10000, e = m[4] / 10, f = m[5] / 10;
        const xs = [e, a * drawn.width + e, c * drawn.height + e, a * drawn.width + c * drawn.height + e];
        const ys = [f, b * drawn.width + f, d * drawn.height + f, b * drawn.width + d * drawn.height + f];
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      }
      case "t": {
        // Generous: as wide as its longest line of wide letters, either way of the anchor.
        const fontSize = Number(op[4]) / 10;
        const lines = String(op[3]).split("\n");
        const longest = Math.max(...lines.map((line) => line.length));
        const at = isArray(op[8]) ? op[8] : [0, 0];
        const width = longest * fontSize + fontSize;
        const height = (lines.length + 1) * fontSize * 1.2;
        return [at[0] / 10 - width, at[1] / 10 - height, at[0] / 10 + width, at[1] / 10 + height];
      }
      default:
        return null;
    }
  }

  // The "l" that closes the layer opened at `index`, or -1.
  function layerEnd(ops, index) {
    let depth = 0;
    for (let at = index; at < ops.length; at += 1) {
      const kind = ops[at][0];
      if (kind === "L") depth += 1;
      else if (kind === "l") { depth -= 1; if (depth === 0) return at; }
    }
    return -1;
  }

  // Whether a clip list leaves the whole stage drawn: every clip in it a
  // plain rectangle around the stage. The phone clips the stadium photo
  // to the stage (CastStadiumScene.drawBackdrop), which kept it off the
  // GPU layer: an iPhone's stadium photo was drawn on the canvas, under a
  // clip, thirty times a second (receiver 57).
  function clipsWholeStage(list) {
    if (!isArray(list) || !list.length) return false;
    for (const clip of list) {
      if (!isArray(clip) || typeof clip[0] !== "string" || !isArray(clip[1])) return false;
      if (!/^ML+Z?$/.test(clip[0])) return false;
      const points = clip[1];
      const count = clip[0].replace("Z", "").length;
      if (points.length !== count * 2 || count < 4) return false;
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (let index = 0; index < points.length; index += 2) {
        left = Math.min(left, points[index]); right = Math.max(right, points[index]);
        top = Math.min(top, points[index + 1]); bottom = Math.max(bottom, points[index + 1]);
      }
      // A rectangle walked edge by edge: each point a corner, each step
      // along one axis.
      for (let index = 0; index < points.length; index += 2) {
        const x = points[index], y = points[index + 1];
        if ((x !== left && x !== right) || (y !== top && y !== bottom)) return false;
        const next = (index + 2) % points.length;
        if (x !== points[next] && y !== points[next + 1]) return false;
      }
      if (left > 5 || top > 5 || right < STAGE.width * 10 - 5 || bottom < STAGE.height * 10 - 5) return false;
    }
    return true;
  }

  // MARK: Where a canvas was drawn into (receiver 67, build 215)
  //
  // Oct 22 2026 (w84tyjvq/x4n1rrhk: the owner's Chromecast Ultra drew 19-21.5
  // a second, its frame loop every 43-56 ms): a draw cleared the whole
  // 1280 x 720 canvas and copied the whole static layer onto it, though the
  // stadium's commands cover a fraction of it (the photo is its own layer
  // under the canvas). Of a draw's cost in scripts/cast-frame-cost.mjs those
  // two were 13% and 29%. Now a draw clears only where the one before drew,
  // and copies only the static layer's own parts. `flat` is [left, top,
  // right, bottom, ...] in canvas pixels (each command's padded bounds): the
  // whole pixels they cover, clamped to `width` x `height`, merged where two
  // overlap or their union is at most `slack` times both their areas. With
  // `disjoint` it merges until no two overlap (a copy must not land twice: a
  // see-through pixel would darken); without, one pass (clearing twice is
  // harmless). Over `most` rects: their bounding box.
  function mergeRects(flat, width, height, options) {
    const slack = (options && options.slack) || 1.25;
    const most = (options && options.most) || 16;
    const disjoint = !!(options && options.disjoint);
    const area = (r) => (r[2] - r[0]) * (r[3] - r[1]);
    const out = [];
    for (let index = 0; index + 3 < flat.length; index += 4) {
      const r = [Math.max(0, Math.floor(flat[index])), Math.max(0, Math.floor(flat[index + 1])),
        Math.min(width, Math.ceil(flat[index + 2])), Math.min(height, Math.ceil(flat[index + 3]))];
      if (!(r[2] > r[0] && r[3] > r[1])) continue;
      let into = -1;
      for (let k = 0; k < out.length && into < 0; k += 1) {
        const o = out[k];
        const overlaps = r[0] < o[2] && o[0] < r[2] && r[1] < o[3] && o[1] < r[3];
        const union = [Math.min(r[0], o[0]), Math.min(r[1], o[1]), Math.max(r[2], o[2]), Math.max(r[3], o[3])];
        if (overlaps || area(union) <= (area(r) + area(o)) * slack) { out[k] = union; into = k; }
      }
      if (into < 0) out.push(r);
    }
    // A union can reach rects it didn't touch before: merge again until none overlap.
    for (let changed = disjoint; changed;) {
      changed = false;
      for (let i = 0; i < out.length && !changed; i += 1) {
        for (let j = i + 1; j < out.length && !changed; j += 1) {
          const a = out[i], c = out[j];
          if (a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3]) {
            out[i] = [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[2], c[2]), Math.max(a[3], c[3])];
            out.splice(j, 1);
            changed = true;
          }
        }
      }
    }
    if (out.length > most) {
      const box = out.reduce((b, r) => [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])]);
      return [box];
    }
    return out;
  }

  // MARK: THIS OVER, ball by ball (receiver 71, Oct 24 2026)

  // The owner: "we show dots for the over on the top right. Instead can we
  // show what happened, 4,6, wickets, 1,2,3 etc". The phone sends the HUD's
  // `overBalls` (each ball of this over as its glyph, in order: "1"…"6", "•"
  // a dot, "W" a wicket, "wd" a wide) and `overLeft` (legal balls still to
  // come); shared/stadium/this-over.json. The strip is a chip per ball, toned
  // as the phone tones it (4 and 6 the boundary gold, W the wicket red, a dot
  // and a wide quiet, other runs plain), then an empty ring per ball to come.
  // Null when the phone sends no `overBalls` (older phones): the six dots
  // from `over`, as before.
  const OVER_TONES = { "4": "boundary", "6": "boundary", W: "wicket", "•": "quiet", wd: "quiet" };
  // At most this many chips (the over's latest): an over is 6 balls and its wides.
  const OVER_MOST = 12;
  function overGlyph(ball) {
    const glyph = String(ball == null ? "" : ball).trim();
    if (glyph === "0") return "•";
    if (glyph.toLowerCase() === "wd") return "wd";
    return glyph.slice(0, 3);
  }
  function overStrip(balls, left) {
    if (!isArray(balls)) return null;
    const glyphs = balls.map(overGlyph).filter((glyph) => glyph !== "").slice(-OVER_MOST);
    const legal = glyphs.filter((glyph) => glyph !== "wd").length;
    const rings = Number.isFinite(left) ? Math.max(0, Math.min(6, Math.round(left))) : Math.max(0, 6 - legal);
    const items = glyphs.map((glyph) => ({ glyph, tone: OVER_TONES[glyph] || "plain" }));
    for (let index = 0; index < rings; index += 1) items.push({ glyph: "", tone: "ring" });
    return items;
  }

  return {
    isWeakDongle, isLightDongle, drawsInset, storageNames, STAGE, MAX_BLEND_GAP, MAX_STEP, CANVAS, resolveBatting, normalizeFrame, plainFrame, expandInset, shapeKey, opShape, viewOf, matchOps, blendMatched, blendMatchedInto,
    blendFrames, blendFramesInto, cloneFrame, createTimeline, createClock,
    percentile, debugLine, tracePath, cssColor, pictureSize, canvasPlan, canvasWidth, createRateWatch, createDongleWatch, STEADY, createSteadyWatch, OPENING, openingSmooth, createLiveLayer, hasLiveSlot, poseAge, poseAhead,
    filterParts, opBounds, layerEnd, clipsWholeStage, mergeRects, overStrip, readLook, lookColours, filmStyle, filmPrints, dyeFrame, filmClothing, copyAtlasFrame, KEPT_PHOTO, KEPT_MASK, packRows, copyPackedFrame, PACKED_MASKS, readPackedMasks, PACKED_PRINT, readPackedPrint, GRIP_OPACITY, GRIP_SHADE,
    readGear, gearColours, GEAR_HELMET_OPACITY, GEAR_FINISH_OPACITY, GEAR_STICKER, WARM_REPORT_MS, warmReport,
    CREATOR_KIT, wearsCreatorKit, polishColour, farStripes, sameValue, shareOps, opsShared, createRefBook, encodeRefs, REF_FRAMES
  };
});
