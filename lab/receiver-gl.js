/*
 * The receiver's 2D canvas calls, drawn by the TV's graphics chip. `create(canvas)` gives an object with the part of
 * CanvasRenderingContext2D the games draw with (pictures, fills, strokes, gradients, glows, words, clips), so a game
 * draws the same way whichever it is handed. WebGL 1, as a Chromecast Ultra has no WebGL 2 (its Vivante GC2000, measured
 * Dec 29 2026). Null where the chip can't: the caller keeps the 2D canvas.
 *
 * Why: on a Chromecast Ultra a 2D canvas costs the page's thread about 6 ms a frame to hand its calls over and 3.5 ms to
 * lay them out again (docs/design/CAST_SCENE.md, "Where the Ultra's frame goes"), by the command. Here a frame is one
 * list of four-cornered pieces and a draw for each run that shares a picture. A circle, a line and a glow are one piece
 * each, their edge worked out by the chip a pixel at a time: the page's script is the scarce part on that TV.
 *
 * What it can't draw the 2D canvas's way it counts in `missed`, by name, so a test or a bench says so.
 */
(function (root) {
  "use strict";
  // A corner: where it is, its place in the picture or gradient, its place against the shape's edge, its colour and how
  // it is made, in eight words.
  const WORDS = 8, MOST = 4096;
  // How a piece's colour is made: its picture, plain, or along a gradient (a row of the ramp picture).
  const PICTURE = 0, PLAIN = 1, RADIAL = 2, LINEAR = 3;
  // How its edge is: none, a circle (its place in one of radius 1), a line (how far across, and half its width), or a
  // hoop (a circle's outline).
  const WHOLE = 0, OVAL = 1, LINE = 2, HOOP = 3;
  // `how` is the same at a piece's four corners, so it needs no `flat`.
  const VERTEX = `attribute vec4 place; attribute vec2 edge; attribute vec4 tint; attribute vec4 how; uniform vec2 size; varying vec2 v; varying vec2 e; varying vec4 k; varying vec4 h;
void main(){ v=place.zw; e=edge; k=tint; h=how; gl_Position=vec4(place.xy*size+vec2(-1.,1.),0.,1.); }`;
  const FRAGMENT = `#extension GL_OES_standard_derivatives : enable
precision highp float; varying vec2 v; varying vec2 e; varying vec4 k; varying vec4 h; uniform sampler2D art; uniform sampler2D ramp;
float under(float z){ return 1./(1.+exp(-1.702*z)); }
void main(){
  vec4 p=vec4(1.); float c=1.;
  if(h.x<.5) p=texture2D(art,v,-.6);
  else if(h.x>1.5){ float n=h.w/255., t=h.x<2.5 ? (length(v)-n)/max(1e-3,1.-n) : v.x; p=texture2D(ramp,vec2(clamp(t,0.,1.)*(255./256.)+.5/256.,(h.z+.5)/128.)); }
  if(h.y>.5){
    float soft=h.x>.5&&h.x<1.5 ? h.w*.125 : 0., half_=e.y, x=abs(e.x);
    if(h.y<1.5||h.y>2.5){ float l=length(e); float g=max(1e-5,length(vec2(dFdx(l),dFdy(l)))); half_=1./g; x=l/g; if(h.y>2.5){ x=abs(half_-x); half_=h.z*.125; } }
    if(soft<=0.) c=clamp(half_-x+.5,0.,1.);
    else { c=under((half_-x)/soft)+under((half_+x)/soft)-1.;
      if(h.y<1.5) c*=(1.-exp(-half_*half_/(2.*soft*soft)))/max(1e-3,2.*under(half_/soft)-1.); }
  }
  gl_FragColor=p*k*c;
}`;

  function create(canvas, options) {
    const gl = canvas.getContext("webgl", Object.assign({ alpha: false, antialias: false, depth: false, stencil: true,
      preserveDrawingBuffer: false, powerPreference: "high-performance" }, options && options.context));
    if (!gl || !gl.getExtension("OES_standard_derivatives")) return null;
    const missed = Object.create(null);
    const miss = (name) => { missed[name] = (missed[name] || 0) + 1; };
    const build = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
    const program = gl.createProgram();
    gl.attachShader(program, build(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, build(gl.FRAGMENT_SHADER, FRAGMENT));
    ["place", "edge", "tint", "how"].forEach((name, index) => gl.bindAttribLocation(program, index, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { if (typeof console !== "undefined") console.error("receiver-gl", gl.getProgramInfoLog(program)); return null; }
    gl.useProgram(program);
    const size = gl.getUniformLocation(program, "size");
    gl.uniform1i(gl.getUniformLocation(program, "art"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "ramp"), 1);
    const data = new Float32Array(MOST * 4 * WORDS), whole = new Uint32Array(data.buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.STREAM_DRAW);
    [[0, 4, gl.FLOAT, false, 0], [1, 2, gl.FLOAT, false, 16], [2, 4, gl.UNSIGNED_BYTE, true, 24], [3, 4, gl.UNSIGNED_BYTE, false, 28]].forEach(([index, count, type, unit, from]) => {
      gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, count, type, unit, WORDS * 4, from);
    });
    // Each piece's two triangles: corners 0 1 2 and 2 1 3.
    const order = new Uint16Array(MOST * 6);
    for (let i = 0, n = 0; i < order.length; i += 6, n += 4) { order[i] = n; order[i + 1] = n + 1; order[i + 2] = n + 2; order[i + 3] = n + 2; order[i + 4] = n + 1; order[i + 5] = n + 3; }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
    gl.enable(gl.BLEND);
    gl.disable(gl.DITHER);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const stats = { draws: 0, pieces: 0, uploads: 0, again: 0 };

    // MARK: Pictures
    //
    // An image or a bitmap never changes, so its texture is kept. A canvas may be drawn on again at any time and nothing
    // says so: it is sent again each time it is drawn (`stats.again`), unless its owner marks it with `glRev`, a number
    // it raises when it draws on it.

    //
    // Players are drawn at a tenth to a third of their picture's size. Read straight from the whole picture that is slow
    // (each pixel from far apart in it: 7.5 frames a second on an Ultra against 30) and jagged, so such a picture is kept
    // with smaller copies of itself. WebGL 1 makes those only for sides that are powers of two: it is kept at the next one
    // down, still larger than it is drawn. One drawn larger than that (`FINE` of its own size) is kept whole, without.

    const FINE = 0.6, twos = (n) => (n & (n - 1)) === 0, down = (n) => 1 << 31 - Math.clz32(n), whole2 = new WeakSet();
    let shrink = null;
    // The picture at a size the chip makes smaller copies of.
    function atPower(source, w, h) {
      if (!shrink) { const c = document.createElement("canvas"); shrink = c.getContext("2d"); }
      const c = shrink.canvas; c.width = down(w); c.height = down(h);
      shrink.imageSmoothingQuality = "high"; shrink.drawImage(source, 0, 0, c.width, c.height);
      return c;
    }
    const textures = new Map();
    let bound = null, held = 0, frameNumber = 0;
    const mostHeld = (options && options.bytes) || 160 << 20;
    const changes = (source) => source.glRev === undefined && ((typeof HTMLCanvasElement !== "undefined" && source instanceof HTMLCanvasElement)
      || (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) || (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement));
    function letGo(source) {
      const entry = textures.get(source);
      if (!entry) return;
      gl.deleteTexture(entry.texture); held -= entry.bytes; textures.delete(source);
      if (bound === entry.texture) bound = null;
    }
    function textureOf(source, drawn) {
      let entry = textures.get(source);
      const w = source.naturalWidth || source.videoWidth || source.width, h = source.naturalHeight || source.videoHeight || source.height;
      const fresh = entry ? entry.changes : changes(source);
      if (drawn > FINE && !whole2.has(source)) { whole2.add(source); if (entry && entry.shrunk) { flush(); letGo(source); entry = null; } }
      if (entry && !fresh && entry.rev === source.glRev && entry.w === w && entry.h === h) { entry.used = frameNumber; return entry; }
      flush();
      if (!w || !h) return null;
      if (entry && (entry.w !== w || entry.h !== h || entry.changes !== changes(source))) { letGo(source); entry = null; }
      const first = !entry, even = twos(w) && twos(h), small = !fresh && w > 32 && h > 32 && (even || !whole2.has(source)), shrunk = small && !even;
      if (first) entry = { texture: gl.createTexture(), w, h, rev: source.glRev, changes: fresh, shrunk, bytes: (shrunk ? down(w) * down(h) : w * h) * 4 * (small ? 4 / 3 : 1), used: frameNumber };
      gl.bindTexture(gl.TEXTURE_2D, entry.texture); bound = entry.texture;
      const sent = shrunk ? atPower(source, w, h) : source;
      if (first) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sent);
      else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sent);
      // The shader leans to the sharper copy (-.6), or the crowd and shirts look soft.
      if (small) gl.generateMipmap(gl.TEXTURE_2D);
      if (first) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        textures.set(source, entry); held += entry.bytes; stats.uploads += 1;
        if (held > mostHeld) evict();
      } else stats.again += 1;
      entry.rev = source.glRev; entry.used = frameNumber;
      return entry;
    }
    // The longest unused go first, never one this frame draws.
    function evict() {
      for (const [source, entry] of Array.from(textures).sort((a, b) => a[1].used - b[1].used)) {
        if (held <= mostHeld * 0.8 || entry.used >= frameNumber) break;
        letGo(source);
      }
    }

    // Gradients: each a row of one picture, kept until the rows run out.
    const ROWS = 128, rows = new Map();
    const ramp = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ramp);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach((name) => gl.texParameteri(gl.TEXTURE_2D, name, gl.LINEAR));
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach((name) => gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE));
    gl.activeTexture(gl.TEXTURE0);
    function rowOf(gradient) {
      let row = rows.get(gradient.key);
      if (row !== undefined) return row;
      flush();
      if (rows.size >= ROWS) rows.clear();
      row = rows.size; rows.set(gradient.key, row);
      const line = new Uint8Array(1024), stops = gradient.stops.slice().sort((a, b) => a[0] - b[0]);
      if (!stops.length) stops.push([0, [0, 0, 0, 0]]);
      for (let x = 0; x < 256; x += 1) {
        const t = x / 255;
        let i = 0; while (i < stops.length - 1 && stops[i + 1][0] <= t) i += 1;
        const from = stops[i], to = stops[Math.min(i + 1, stops.length - 1)];
        const part = to[0] > from[0] ? Math.max(0, Math.min(1, (t - from[0]) / (to[0] - from[0]))) : 0;
        for (let n = 0; n < 4; n += 1) line[x * 4 + n] = Math.round(255 * (from[1][n] + (to[1][n] - from[1][n]) * part));
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, line);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.activeTexture(gl.TEXTURE0);
      return row;
    }

    // MARK: Pieces

    let at = 0, blend = "source-over", drawnW = 0, drawnH = 0, due = false;
    function flush() {
      if (!at) return;
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, at === data.length ? data : data.subarray(0, at));
      gl.drawElements(gl.TRIANGLES, at / WORDS * 1.5, gl.UNSIGNED_SHORT, 0);
      stats.draws += 1; stats.pieces += at / WORDS / 4; at = 0;
    }
    // A frame ends when the script that drew it does, whether or not its game says so.
    function present() { flush(); frameNumber += 1; clipApplied = undefined; due = false; }
    const soon = Promise.resolve(), endFrame = () => { if (due) present(); };
    const BLENDS = { "source-over": [gl.ONE, gl.ONE_MINUS_SRC_ALPHA], lighter: [gl.ONE, gl.ONE], screen: [gl.ONE, gl.ONE_MINUS_SRC_COLOR],
      multiply: [gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA], "plus-lighter": [gl.ONE, gl.ONE] };
    // Before a shape of any size: the canvas's size, blending, picture and clip as it needs them.
    function ready(texture) {
      if (!due) { due = true; soon.then(endFrame); }
      if (drawnW !== canvas.width || drawnH !== canvas.height) {
        flush(); drawnW = canvas.width; drawnH = canvas.height;
        gl.viewport(0, 0, drawnW, drawnH); gl.uniform2f(size, 2 / drawnW, -2 / drawnH);
      }
      if (blend !== state.blend) {
        flush(); blend = state.blend;
        const pair = BLENDS[blend] || (miss("blend " + blend), BLENDS["source-over"]);
        gl.blendFunc(pair[0], pair[1]);
      }
      if (texture && texture !== bound) { flush(); gl.bindTexture(gl.TEXTURE_2D, texture); bound = texture; }
      if (clipApplied !== state.clip) applyClip();
    }
    // The shape being drawn: its colour and how it is made, as `corner` writes them.
    let tint = 0, mode = PLAIN, row = 0, last = 0;
    // The way from the canvas to the gradient: its corners' places in it.
    let ga = 0, gb = 0, gc = 0, gd = 0, ge = 0, gf = 0;
    const packed = (r, g, b, a) => ((a * 255 + 0.5) << 24 | (b * 255 + 0.5) << 16 | (g * 255 + 0.5) << 8 | (r * 255 + 0.5)) >>> 0;
    function corner(x, y, ex, ey, how) {
      data[at] = x; data[at + 1] = y;
      data[at + 2] = ga * x + gc * y + ge; data[at + 3] = gb * x + gd * y + gf;
      data[at + 4] = ex; data[at + 5] = ey; whole[at + 6] = tint; whole[at + 7] = how; at += WORDS;
    }
    const room = () => { if (at + 4 * WORDS > data.length) flush(); };
    const howOf = (edge, middle) => (mode | edge << 8 | (middle === undefined ? row : middle) << 16 | last << 24) >>> 0;

    // MARK: State

    let state = { m: [1, 0, 0, 1, 0, 0], alpha: 1, blend: "source-over", clip: null };
    const saved = [];
    const colors = new Map();
    // A CSS colour as premultiplied parts of one.
    function colorOf(text) {
      let c = colors.get(text);
      if (c) return c;
      const rgb = /^rgba?\(([^)]+)\)$/.exec(text), hex = /^#([0-9a-f]{3,8})$/i.exec(text);
      if (rgb) { const p = rgb[1].split(/[,\/\s]+/).filter(Boolean).map(Number); c = [p[0] / 255, p[1] / 255, p[2] / 255, p.length > 3 ? p[3] : 1]; }
      else if (hex) {
        const h = hex[1].length < 6 ? Array.from(hex[1], (d) => d + d).join("") : hex[1];
        c = [0, 2, 4, 6].map((i) => i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1);
      } else if (text === "transparent") c = [0, 0, 0, 0];
      else { miss("colour " + text); c = [0, 0, 0, 1]; }
      c = [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]];
      if (colors.size > 4096) colors.clear();
      colors.set(text, c);
      return c;
    }
    // Sets the colour the next shape is drawn in. A shape drawn off the canvas for its shadow alone (receiver-scene.js
    // `drawShadowed`) is drawn as that glow, where the shadow falls. Returns how far it is moved to get there.
    function paintWith(style) {
      const a = state.alpha;
      mode = PLAIN; row = 0; last = 0;
      if (context.shadowBlur > 0 && context.shadowOffsetX) {
        const c = colorOf(context.shadowColor); tint = packed(c[0] * a, c[1] * a, c[2] * a, c[3] * a);
        last = Math.max(1, Math.min(255, Math.round(context.shadowBlur * 4)));
        return true;
      }
      if (context.shadowBlur > 0) miss("a glow round a shape");
      if (typeof style === "string") { const c = colorOf(style); tint = packed(c[0] * a, c[1] * a, c[2] * a, c[3] * a); return false; }
      row = rowOf(style); tint = packed(a, a, a, a);
      const g = style.at, m = state.m, det = m[0] * m[3] - m[1] * m[2] || 1;
      // Canvas to the style's own place, then to where that is along the gradient.
      const ia = m[3] / det, ib = -m[1] / det, ic = -m[2] / det, id = m[0] / det, ie = (m[2] * m[5] - m[3] * m[4]) / det, jf = (m[1] * m[4] - m[0] * m[5]) / det;
      if (style.kind === "radial") {
        const k = 1 / Math.max(1e-4, g[3]);
        mode = RADIAL; last = Math.max(0, Math.min(254, Math.round(255 * g[2] * k)));
        ga = ia * k; gb = ib * k; gc = ic * k; gd = id * k; ge = (ie - g[0]) * k; gf = (jf - g[1]) * k;
      } else {
        const dx = g[2] - g[0], dy = g[3] - g[1], long = dx * dx + dy * dy || 1;
        mode = LINEAR; gb = gd = gf = 0;
        ga = (ia * dx + ib * dy) / long; gc = (ic * dx + id * dy) / long; ge = ((ie - g[0]) * dx + (jf - g[1]) * dy) / long;
      }
      return false;
    }

    // MARK: Clips: a box by the chip's scissors, any other shape through the stencil.

    let clipApplied = null;
    function applyClip() {
      flush();
      const clip = clipApplied = state.clip;
      if (!clip) { gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); return; }
      const [l, t, r, b] = clip.box;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(Math.round(l), Math.round(drawnH - b), Math.max(0, Math.round(r - l)), Math.max(0, Math.round(b - t)));
      if (!clip.shapes.length) { gl.disable(gl.STENCIL_TEST); return; }
      const own = [tint, mode, row, last]; tint = 0; mode = PLAIN; row = last = 0;
      gl.clearStencil(0); gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.enable(gl.STENCIL_TEST); gl.colorMask(false, false, false, false);
      clip.shapes.forEach((shape, index) => {
        gl.stencilFunc(gl.EQUAL, index, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
        for (const list of shape) solid(list);
        flush();
      });
      gl.colorMask(true, true, true, true);
      gl.stencilFunc(gl.EQUAL, clip.shapes.length, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      [tint, mode, row, last] = own;
    }

    // MARK: Paths, in the canvas's pixels as they are traced (as a 2D canvas does)
    //
    // A ring is a list of x, y, x, y… (`closed` on it), or a whole ellipse as its middle and two arms (`oval`).

    let path = [], pen = null;
    function add(x, y) {
      if (!pen) { pen = []; path.push(pen); }
      const n = pen.length;
      if (n && Math.abs(pen[n - 2] - x) < 0.02 && Math.abs(pen[n - 1] - y) < 0.02) return;
      pen.push(x, y);
    }
    function addAt(x, y) { const m = state.m; add(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]); }
    function curve(ax, ay, bx, by, x, y) {
      const m = state.m;
      if (!pen) addAt(ax, ay);
      const x0 = pen[pen.length - 2], y0 = pen[pen.length - 1];
      const x1 = m[0] * ax + m[2] * ay + m[4], y1 = m[1] * ax + m[3] * ay + m[5], x2 = m[0] * bx + m[2] * by + m[4], y2 = m[1] * bx + m[3] * by + m[5];
      const x3 = m[0] * x + m[2] * y + m[4], y3 = m[1] * x + m[3] * y + m[5];
      // As many steps as keep it within a quarter of a pixel: by how far it bends, not how long it is.
      const bend = Math.max(Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2), Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3));
      const steps = Math.max(1, Math.min(32, Math.ceil(Math.sqrt(bend * 3))));
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps, s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
        add(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
      }
    }
    const longArm = (o) => Math.max(Math.hypot(o[2], o[3]), Math.hypot(o[4], o[5]));
    // A whole ellipse as a ring, where a piece can't be used for it.
    function ringOf(oval) {
      const o = oval.oval, steps = Math.max(8, Math.min(96, Math.ceil(Math.sqrt(longArm(o)) * 6))), ring = [];
      for (let i = 0; i < steps; i += 1) { const a = i / steps * 6.283185307, c = Math.cos(a), s = Math.sin(a); ring.push(o[0] + o[2] * c + o[4] * s, o[1] + o[3] * c + o[5] * s); }
      ring.closed = true;
      return ring;
    }
    function areaOf(ring) { let a = 0; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]; return a / 2; }
    // Without its last corner where that is its first again.
    function trimmed(ring) { const n = ring.length; return n > 4 && Math.abs(ring[0] - ring[n - 2]) < 0.05 && Math.abs(ring[1] - ring[n - 1]) < 0.05 ? ring.slice(0, n - 2) : ring; }
    const turn = (r, a, b, c) => (r[b] - r[a]) * (r[c + 1] - r[a + 1]) - (r[b + 1] - r[a + 1]) * (r[c] - r[a]);
    // A ring as pieces: where its corners all turn one way a fan, two triangles a piece; else its ears cut one by one.
    // Lists of eight numbers; null where its sides cross.
    function piecesOf(ring) {
      const n = ring.length / 2, way = areaOf(ring) < 0 ? -1 : 1, out = [];
      let convex = true;
      for (let i = 0; i < n && convex; i += 1) if (turn(ring, i * 2, (i + 1) % n * 2, (i + 2) % n * 2) * way < -0.01) convex = false;
      if (convex) {
        for (let i = 1; i + 1 < n; i += 2) { const j = Math.min(i + 2, n - 1); out.push([ring[i * 2], ring[i * 2 + 1], ring[i * 2 + 2], ring[i * 2 + 3], ring[0], ring[1], ring[j * 2], ring[j * 2 + 1]]); }
        return out;
      }
      const left = []; for (let i = 0; i < n; i += 1) left.push(i * 2);
      let i = 0, tries = 0;
      while (left.length > 3 && tries <= left.length) {
        const k = left.length, a = left[(i + k - 1) % k], b = left[i % k], c = left[(i + 1) % k];
        const bend = turn(ring, a, b, c) * way;
        // A corner on a straight run cuts nothing off.
        if (Math.abs(bend) < 0.02) { left.splice(i % k, 1); i %= k; tries = 0; continue; }
        let ear = bend > 0;
        for (let q = 0; ear && q < k; q += 1) { const p = left[q]; if (p !== a && p !== b && p !== c && turn(ring, a, b, p) * way >= 0 && turn(ring, b, c, p) * way >= 0 && turn(ring, c, a, p) * way >= 0) ear = false; }
        if (ear) { out.push([ring[a], ring[a + 1], ring[b], ring[b + 1], ring[c], ring[c + 1], ring[c], ring[c + 1]]); left.splice(i % k, 1); i %= k; tries = 0; } else { i = (i + 1) % k; tries += 1; }
      }
      if (left.length === 3) out.push([ring[left[0]], ring[left[0] + 1], ring[left[1]], ring[left[1] + 1], ring[left[2]], ring[left[2] + 1], ring[left[2]], ring[left[2] + 1]]);
      else if (left.length > 3) return null;
      return out;
    }
    function solid(p) { const how = howOf(WHOLE); room(); corner(p[0], p[1], 0, 0, how); corner(p[2], p[3], 0, 0, how); corner(p[4], p[5], 0, 0, how); corner(p[6], p[7], 0, 0, how); }

    // An ellipse, or its outline `half` each side of it: one piece a pixel (or its glow) larger all round.
    function putOval(o, half) {
      const a = Math.hypot(o[2], o[3]), b = Math.hypot(o[4], o[5]);
      if (a < 0.01 || b < 0.01) return;
      const out = (half || 0) + 1 + last * 0.375, u = 1 + out / a, v = 1 + out / b;
      const ax = o[2] * u, ay = o[3] * u, bx = o[4] * v, by = o[5] * v, how = half ? howOf(HOOP, Math.max(1, Math.min(255, Math.round(half * 8)))) : howOf(OVAL);
      room();
      corner(o[0] - ax - bx, o[1] - ay - by, -u, -v, how); corner(o[0] + ax - bx, o[1] + ay - by, u, -v, how);
      corner(o[0] - ax + bx, o[1] - ay + by, -u, v, how); corner(o[0] + ax + bx, o[1] + ay + by, u, v, how);
    }
    // A filled ring: its inside, and an edge fading out over a pixel (or its glow), as the 2D canvas softens it.
    function fillRing(points) {
      const ring = trimmed(points), n = ring.length / 2;
      if (n < 3) return;
      const area = areaOf(ring), way = area < 0 ? -1 : 1;
      if (Math.abs(area) < 0.01) return;
      const glow = last * 0.125 * 2.6;
      // Smaller than its own glow: near enough a glowing dot.
      if (mode === PLAIN && last && Math.abs(area) < glow * glow * 2) {
        let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
        for (let i = 0; i < ring.length; i += 2) { l = Math.min(l, ring[i]); r = Math.max(r, ring[i]); t = Math.min(t, ring[i + 1]); b = Math.max(b, ring[i + 1]); }
        putOval([(l + r) / 2, (t + b) / 2, Math.max(0.3, (r - l) / 2), 0, 0, Math.max(0.3, (b - t) / 2)]);
        return;
      }
      const wide = mode === PLAIN && last ? glow : 0.5, inside = new Array(n * 2), edge = new Array(n * 2);
      for (let i = 0; i < n; i += 1) {
        const a = (i + n - 1) % n * 2, b = i * 2, c = (i + 1) % n * 2;
        const x1 = ring[b] - ring[a], y1 = ring[b + 1] - ring[a + 1], x2 = ring[c] - ring[b], y2 = ring[c + 1] - ring[b + 1];
        const l1 = Math.sqrt(x1 * x1 + y1 * y1) || 1, l2 = Math.sqrt(x2 * x2 + y2 * y2) || 1;
        let nx = (y1 / l1 + y2 / l2) * way, ny = (-x1 / l1 - x2 / l2) * way;
        const s = nx * nx + ny * ny, k = (s > 0.2 ? 2 / s : 1) * wide;
        edge[b] = nx * k; edge[b + 1] = ny * k;
        inside[b] = ring[b] - nx * k; inside[b + 1] = ring[b + 1] - ny * k;
      }
      // A sliver narrower than its own soft edge turns inside out when pulled in: whole then, its edge outside it.
      let pieces = piecesOf(inside);
      if (!pieces) {
        pieces = piecesOf(ring);
        if (!pieces) { miss("a shape that crosses itself"); return; }
        for (let i = 0; i < n * 2; i += 1) inside[i] = ring[i];
      }
      for (const piece of pieces) solid(piece);
      // The edge: across it `e.x` runs from the inside out against a half width, so a pixel's cover falls from 1 to 0.
      const how = howOf(LINE), far = 64, from = far - wide, to = far + wide;
      for (let i = 0; i < n; i += 1) {
        const a = i * 2, b = (i + 1) % n * 2;
        room();
        corner(inside[a], inside[a + 1], from, far, how); corner(inside[b], inside[b + 1], from, far, how);
        corner(ring[a] + edge[a], ring[a + 1] + edge[a + 1], to, far, how); corner(ring[b] + edge[b], ring[b + 1] + edge[b + 1], to, far, how);
      }
    }
    // One line, `half` each side. Bends are mitred, sharp ones rounded.
    function strokeLine(points, closed, half, cap, join) {
      const list = closed ? trimmed(points) : points, n = list.length / 2;
      // Thinner than a pixel: a pixel wide and fainter.
      const faint = Math.min(1, half * 2), own = tint;
      if (faint < 1) { half = 0.5; tint = ((own >>> 24) * faint << 24 | (own >>> 16 & 255) * faint << 16 | (own >>> 8 & 255) * faint << 8 | (own & 255) * faint) >>> 0; }
      const out = half + 0.5 + last * 0.375, how = howOf(LINE);
      if (n < 2) { if (n === 1 && cap === "round") putOval([list[0], list[1], half, 0, 0, half]); tint = own; return; }
      const count = closed ? n : n - 1, side = new Array(count * 2), across = new Array(n * 2);
      for (let i = 0; i < count; i += 1) { const a = i * 2, b = (i + 1) % n * 2, x = list[b] - list[a], y = list[b + 1] - list[a + 1], l = Math.sqrt(x * x + y * y) || 1; side[a] = -y / l; side[a + 1] = x / l; }
      for (let i = 0; i < n; i += 1) {
        const a = (i > 0 ? i - 1 : closed ? count - 1 : 0) * 2, b = (i < count ? i : closed ? 0 : count - 1) * 2;
        const x = side[a] + side[b], y = side[a + 1] + side[b + 1], s = x * x + y * y;
        across[i * 2] = s > 0.5 ? x * 2 / s : NaN; across[i * 2 + 1] = y * 2 / s;
      }
      const round = cap === "round" && !closed && half > 0.75;
      for (let i = 0; i < count; i += 1) {
        const a = i * 2, b = (i + 1) % n * 2, sx = side[a], sy = side[a + 1];
        const px = across[a] === across[a] ? across[a] : sx, py = across[a] === across[a] ? across[a + 1] : sy, qx = across[b] === across[b] ? across[b] : sx, qy = across[b] === across[b] ? across[b + 1] : sy;
        let ax = list[a], ay = list[a + 1], bx = list[b], by = list[b + 1];
        if (!closed && cap === "square") { if (i === 0) { ax -= sy * half; ay += sx * half; } if (i === count - 1) { bx += sy * half; by -= sx * half; } }
        room();
        corner(ax - px * out, ay - py * out, -out, half, how); corner(bx - qx * out, by - qy * out, -out, half, how);
        corner(ax + px * out, ay + py * out, out, half, how); corner(bx + qx * out, by + qy * out, out, half, how);
        // A round end is the half circle past it, so nothing is drawn twice.
        if (round && i === 0) roundEnd(ax, ay, sx, sy, -sy, sx, half, out);
        if (round && i === count - 1) roundEnd(bx, by, sx, sy, sy, -sx, half, out);
      }
      if (join === "round" && half > 1) for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i += 1) if (across[i * 2] !== across[i * 2]) putOval([list[i * 2], list[i * 2 + 1], half, 0, 0, half]);
      tint = own;
    }
    function roundEnd(x, y, sx, sy, ox, oy, half, out) {
      const how = howOf(OVAL), k = out / half;
      room();
      corner(x - sx * out, y - sy * out, -k, 0, how); corner(x + sx * out, y + sy * out, k, 0, how);
      corner(x - sx * out + ox * out, y - sy * out + oy * out, -k, k, how); corner(x + sx * out + ox * out, y + sy * out + oy * out, k, k, how);
    }
    function dashed(points, closed, pattern, offset) {
      const total = pattern.reduce((s, v) => s + v, 0);
      if (!(total > 0)) return [points];
      const line = closed ? points.concat([points[0], points[1]]) : points, out = [];
      let index = 0, left = ((offset % total) + total) % total;
      while (left >= pattern[index]) { left -= pattern[index]; index = (index + 1) % pattern.length; }
      let need = pattern[index] - left, run = index % 2 ? null : [line[0], line[1]];
      for (let i = 0; i + 3 < line.length; i += 2) {
        const ax = line[i], ay = line[i + 1], bx = line[i + 2], by = line[i + 3], long = Math.hypot(bx - ax, by - ay);
        let gone = 0;
        while (long - gone > need) {
          gone += need;
          const x = ax + (bx - ax) * gone / long, y = ay + (by - ay) * gone / long;
          if (run) { run.push(x, y); out.push(run); run = null; } else run = [x, y];
          index = (index + 1) % pattern.length; need = Math.max(0.05, pattern[index]);
        }
        need -= long - gone;
        if (run) run.push(bx, by);
      }
      if (run && run.length > 2) out.push(run);
      return out;
    }

    // MARK: Words: each line drawn once on a small 2D canvas and kept.

    const words = new Map();
    function wordPicture(text) {
      const scale = Math.max(1, Math.hypot(state.m[0], state.m[1]));
      const key = context.font + "|" + context.fillStyle + "|" + scale.toFixed(2) + "|" + text;
      let made = words.get(key);
      if (made) { words.delete(key); words.set(key, made); return made; }
      const c = document.createElement("canvas"), t = c.getContext("2d");
      t.font = context.font;
      const m = t.measureText(text), up = Math.ceil(m.actualBoundingBoxAscent || 20) + 3, down = Math.ceil(m.actualBoundingBoxDescent || 6) + 3, wide = Math.ceil(m.width) + 6;
      c.width = Math.ceil(wide * scale); c.height = Math.ceil((up + down) * scale);
      t.setTransform(scale, 0, 0, scale, 0, 0); t.font = context.font; t.fillStyle = context.fillStyle; t.fillText(text, 3, up);
      c.glRev = 1;
      made = { canvas: c, w: c.width / scale, h: c.height / scale, up, wide: m.width, top: m.fontBoundingBoxAscent || up, bottom: m.fontBoundingBoxDescent || down };
      made.middle = (made.top - made.bottom) / 2;
      words.set(key, made);
      if (words.size > 96) { const [old, gone] = words.entries().next().value; flush(); letGo(gone.canvas); words.delete(old); }
      return made;
    }

    let dash = [], measuring = null;
    const KEPT = ["fillStyle", "strokeStyle", "lineWidth", "lineCap", "lineJoin", "miterLimit", "lineDashOffset", "font", "textAlign", "textBaseline", "shadowBlur", "shadowColor", "shadowOffsetX", "shadowOffsetY", "filter"];
    const measure = () => measuring || (measuring = document.createElement("canvas").getContext("2d"));
    function gradient(kind, place) {
      return { kind, at: place, stops: [], key: "", addColorStop(t, color) { this.stops.push([t, colorOf(color)]); this.key += t + color; } };
    }
    // Moves the path to where its shadow falls, the shape itself being off the canvas.
    function shifted(ring) {
      const dx = context.shadowOffsetX, dy = context.shadowOffsetY;
      if (ring.oval) { const o = ring.oval.slice(); o[0] += dx; o[1] += dy; return { oval: o }; }
      const out = ring.map((v, i) => v + (i % 2 ? dy : dx)); out.closed = ring.closed; return out;
    }

    const context = {
      canvas, isGL: true, missed, stats, lost: false,
      fillStyle: "#000", strokeStyle: "#000", lineWidth: 1, lineCap: "butt", lineJoin: "miter", miterLimit: 10, lineDashOffset: 0,
      font: "10px sans-serif", textAlign: "start", textBaseline: "alphabetic", imageSmoothingEnabled: true, imageSmoothingQuality: "low",
      shadowBlur: 0, shadowColor: "transparent", shadowOffsetX: 0, shadowOffsetY: 0, filter: "none",
      get globalAlpha() { return state.alpha; }, set globalAlpha(v) { if (v >= 0 && v <= 1) state.alpha = v; },
      get globalCompositeOperation() { return state.blend; }, set globalCompositeOperation(v) { state.blend = v; },
      setTransform(a, b, c, d, e, f) { state.m = typeof a === "object" ? [a.a, a.b, a.c, a.d, a.e, a.f] : [a, b, c, d, e, f]; },
      resetTransform() { state.m = [1, 0, 0, 1, 0, 0]; },
      getTransform() { return new DOMMatrix(state.m); },
      transform(a, b, c, d, e, f) { const m = state.m; state.m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; },
      translate(x, y) { context.transform(1, 0, 0, 1, x, y); }, scale(x, y) { context.transform(x, 0, 0, y, 0, 0); },
      rotate(r) { const c = Math.cos(r), s = Math.sin(r); context.transform(c, s, -s, c, 0, 0); },
      save() { const own = {}; for (const name of KEPT) own[name] = context[name]; saved.push([state, own, dash]); state = { m: state.m, alpha: state.alpha, blend: state.blend, clip: state.clip }; },
      restore() { const was = saved.pop(); if (was) { state = was[0]; Object.assign(context, was[1]); dash = was[2]; } },
      setLineDash(list) { dash = list.length % 2 ? list.concat(list) : list.slice(); }, getLineDash() { return dash.slice(); },
      beginPath() { path = []; pen = null; },
      moveTo(x, y) { pen = null; addAt(x, y); },
      lineTo(x, y) { addAt(x, y); },
      quadraticCurveTo(a, b, x, y) {
        if (!pen) addAt(a, b);
        // As the cubic that is the same curve, in the path's own places.
        const m = state.m, det = m[0] * m[3] - m[1] * m[2] || 1, fx = pen[pen.length - 2] - m[4], fy = pen[pen.length - 1] - m[5];
        const x0 = (m[3] * fx - m[2] * fy) / det, y0 = (m[0] * fy - m[1] * fx) / det;
        curve(x0 + (a - x0) * 2 / 3, y0 + (b - y0) * 2 / 3, x + (a - x) * 2 / 3, y + (b - y) * 2 / 3, x, y);
      },
      bezierCurveTo: curve,
      ellipse(x, y, rx, ry, turned, from, to, back) {
        const m = state.m, c = Math.cos(turned), s = Math.sin(turned);
        const cx = m[0] * x + m[2] * y + m[4], cy = m[1] * x + m[3] * y + m[5], ax = (m[0] * c + m[2] * s) * rx, ay = (m[1] * c + m[3] * s) * rx, bx = (m[2] * c - m[0] * s) * ry, by = (m[3] * c - m[1] * s) * ry;
        let sweep = to - from;
        if (back ? sweep <= -6.2831 : sweep >= 6.2831) {
          // A whole one on its own (a path may start it at its first point): the chip draws it.
          if (!pen || pen.length <= 2) { if (pen) path.pop(); path.push({ oval: [cx, cy, ax, ay, bx, by], closed: true }); pen = null; return; }
          sweep = back ? -6.283185307 : 6.283185307;
        } else if (back && sweep > 0) sweep -= 6.283185307; else if (!back && sweep < 0) sweep += 6.283185307;
        const long = Math.max(Math.hypot(ax, ay), Math.hypot(bx, by)), steps = Math.max(2, Math.min(96, Math.ceil(Math.sqrt(long) * Math.abs(sweep))));
        for (let i = 0; i <= steps; i += 1) { const a = from + sweep * i / steps, p = Math.cos(a), q = Math.sin(a); add(cx + ax * p + bx * q, cy + ay * p + by * q); }
      },
      arc(x, y, r, from, to, back) { context.ellipse(x, y, r, r, 0, from, to, back); },
      rect(x, y, w, h) { pen = null; addAt(x, y); addAt(x + w, y); addAt(x + w, y + h); addAt(x, y + h); pen.closed = true; pen = null; },
      closePath() { if (pen) { pen.closed = true; const x = pen[0], y = pen[1]; pen = null; add(x, y); } },
      fill(rule) {
        ready();
        const glow = paintWith(context.fillStyle);
        let rings = 0, way = 0;
        for (let ring of path) {
          if (!ring.oval && ring.length < 6) continue;
          if (glow) ring = shifted(ring);
          rings += 1;
          if (!ring.oval) { const w = areaOf(ring) < 0 ? -1 : 1; if (rings > 1 && (rule === "evenodd" || (way && w !== way))) miss("a shape with a hole"); way = w; fillRing(ring); } else putOval(ring.oval);
        }
      },
      stroke() {
        const m = state.m, scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), half = context.lineWidth * scale / 2;
        ready();
        const glow = paintWith(context.strokeStyle), line = dash.length && dash.map((d) => d * scale);
        for (let ring of path) {
          if (!ring.oval && (!ring.length || (ring.length === 2 && !ring.closed && path.length > 1))) continue;
          if (glow) ring = shifted(ring);
          if (ring.oval) {
            // A small hoop is one piece; a large one would have the chip work on all it goes round.
            if (!line && half >= 0.5 && half < 31 && mode === PLAIN && longArm(ring.oval) < 90) { putOval(ring.oval, half); continue; }
            ring = ringOf(ring);
          }
          if (line) for (const part of dashed(ring, ring.closed, line, context.lineDashOffset * scale)) strokeLine(part, false, half, context.lineCap, context.lineJoin);
          else strokeLine(ring, ring.closed, half, context.lineCap, context.lineJoin);
        }
      },
      clip(rule) {
        const box = state.clip ? state.clip.box : [0, 0, canvas.width, canvas.height], shapes = state.clip ? state.clip.shapes.slice() : [];
        const all = path.map((p) => p.oval ? ringOf(p) : trimmed(p)).filter((p) => p.length > 5);
        let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, square = all.length === 1;
        for (const p of all) for (let i = 0; i < p.length; i += 2) {
          const j = (i + 2) % p.length;
          l = Math.min(l, p[i]); r = Math.max(r, p[i]); t = Math.min(t, p[i + 1]); b = Math.max(b, p[i + 1]);
          if (Math.abs(p[i] - p[j]) > 0.05 && Math.abs(p[i + 1] - p[j + 1]) > 0.05) square = false;
        }
        if (!all.length) l = t = r = b = 0;
        if (all.length > 1 && rule === "evenodd") miss("a clip with a hole");
        if (!square) shapes.push([].concat(...all.map((p) => piecesOf(p) || (miss("a clip that crosses itself"), []))));
        state.clip = { box: [Math.max(box[0], l), Math.max(box[1], t), Math.min(box[2], r), Math.min(box[3], b)], shapes };
      },
      fillRect(x, y, w, h) {
        const m = state.m, ax = m[0] * x + m[2] * y + m[4], ay = m[1] * x + m[3] * y + m[5], wx = m[0] * w, wy = m[1] * w, hx = m[2] * h, hy = m[3] * h;
        ready(); paintWith(context.fillStyle);
        solid([ax, ay, ax + wx, ay + wy, ax + hx, ay + hy, ax + wx + hx, ay + wy + hy]);
      },
      clearRect(x, y, w, h) {
        const m = state.m, x0 = m[0] * x + m[2] * y + m[4], y0 = m[1] * x + m[3] * y + m[5], x1 = x0 + m[0] * w + m[2] * h, y1 = y0 + m[1] * w + m[3] * h;
        ready(); flush();
        const l = Math.round(Math.min(x0, x1)), t = Math.round(Math.min(y0, y1)), r = Math.round(Math.max(x0, x1)), b = Math.round(Math.max(y0, y1));
        gl.enable(gl.SCISSOR_TEST); gl.scissor(l, drawnH - b, Math.max(0, r - l), Math.max(0, b - t));
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        clipApplied = undefined;
      },
      arcTo(ax, ay, bx, by, radius) {
        if (!pen) { addAt(ax, ay); return; }
        const m = state.m, det = m[0] * m[3] - m[1] * m[2] || 1, fx = pen[pen.length - 2] - m[4], fy = pen[pen.length - 1] - m[5];
        const x0 = (m[3] * fx - m[2] * fy) / det, y0 = (m[0] * fy - m[1] * fx) / det;
        const ux = x0 - ax, uy = y0 - ay, vx = bx - ax, vy = by - ay, lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy), cross = ux * vy - uy * vx;
        if (!(radius > 0) || !lu || !lv || Math.abs(cross) < 1e-6) { addAt(ax, ay); return; }
        const angle = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)))), away = radius / Math.tan(angle / 2), deep = radius / Math.sin(angle / 2);
        const mx = ux / lu + vx / lv, my = uy / lu + vy / lv, lm = Math.hypot(mx, my), cx = ax + mx / lm * deep, cy = ay + my / lm * deep;
        const from = Math.atan2(ay + uy / lu * away - cy, ax + ux / lu * away - cx), to = Math.atan2(ay + vy / lv * away - cy, ax + vx / lv * away - cx);
        context.arc(cx, cy, radius, from, to, cross > 0);
      },
      drawImage(source, a, b, c, d, e, f, g, h) {
        let sx = 0, sy = 0, sw = source.naturalWidth || source.videoWidth || source.width, sh = source.naturalHeight || source.videoHeight || source.height;
        let x = a, y = b, w = c === undefined ? sw : c, tall = d === undefined ? sh : d;
        if (h !== undefined) { sx = a; sy = b; sw = c; sh = d; x = e; y = f; w = g; tall = h; }
        const t = state.m, entry = textureOf(source, sw && sh ? Math.max(Math.hypot(t[0], t[1]) * Math.abs(w / sw), Math.hypot(t[2], t[3]) * Math.abs(tall / sh)) : 0);
        if (!entry) return;
        if (context.filter !== "none") miss("a filter");
        ready(entry.texture);
        if (context.shadowBlur > 0) miss("a glow round a picture");
        const m = state.m, k = state.alpha, u0 = sx / entry.w, v0 = sy / entry.h, u1 = (sx + sw) / entry.w, v1 = (sy + sh) / entry.h;
        const x0 = m[0] * x + m[2] * y + m[4], y0 = m[1] * x + m[3] * y + m[5], wx = m[0] * w, wy = m[1] * w, hx = m[2] * tall, hy = m[3] * tall, light = packed(k, k, k, k);
        room();
        const p = at; at += 4 * WORDS;
        data[p] = x0; data[p + 1] = y0; data[p + 2] = u0; data[p + 3] = v0; whole[p + 6] = light; whole[p + 7] = 0;
        data[p + 8] = x0 + wx; data[p + 9] = y0 + wy; data[p + 10] = u1; data[p + 11] = v0; whole[p + 14] = light; whole[p + 15] = 0;
        data[p + 16] = x0 + hx; data[p + 17] = y0 + hy; data[p + 18] = u0; data[p + 19] = v1; whole[p + 22] = light; whole[p + 23] = 0;
        data[p + 24] = x0 + wx + hx; data[p + 25] = y0 + wy + hy; data[p + 26] = u1; data[p + 27] = v1; whole[p + 30] = light; whole[p + 31] = 0;
      },
      createLinearGradient(x0, y0, x1, y1) { return gradient("linear", [x0, y0, x1, y1]); },
      createRadialGradient(x0, y0, r0, x1, y1, r1) { if (x0 !== x1 || y0 !== y1) miss("a gradient off its centre"); return gradient("radial", [x1, y1, r0, r1]); },
      measureText(text) { const t = measure(); t.font = context.font; return t.measureText(text); },
      fillText(text, x, y) {
        const made = wordPicture(String(text)), side = context.textAlign, line = context.textBaseline;
        const left = side === "center" ? made.wide / 2 : side === "right" || side === "end" ? made.wide : 0;
        const base = line === "middle" ? made.middle : line === "top" || line === "hanging" ? made.top : line === "bottom" || line === "ideographic" ? -made.bottom : 0;
        context.drawImage(made.canvas, x - left - 3, y + base - made.up, made.w, made.h);
      },
      // Ends a frame now (it also ends by itself when the script that drew it does).
      present, upload(source) { textureOf(source); }, forget: letGo,
      get held() { return held; },
      end() { textures.clear(); const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext(); }
    };
    if (canvas.addEventListener) canvas.addEventListener("webglcontextlost", () => { if (context.lost) return; context.lost = true; if (options && options.onLost) options.onLost(); });
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    api.last = context;
    return context;
  }

  // A game's canvas: the chip's where this page draws on it (`on`, a bench's `x.gl`), else the 2D one. `clear`: what is
  // under the canvas shows where nothing is drawn. The tests' `?gl=1` turns it on and keeps each picture to be read back.
  const asked = typeof location !== "undefined" && /[?&]gl=1/.test(location.search || "");
  const api = { on: asked, create,
    open(canvas, clear) { return (api.on && create(canvas, { context: { alpha: !!clear, preserveDrawingBuffer: asked } })) || canvas.getContext("2d", { alpha: !!clear }); } };
  root.RallycadeGL = api;
})(typeof window === "undefined" ? self : window);
