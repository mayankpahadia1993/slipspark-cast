/*
 * What this TV's screen and graphics chip can do, measured on the TV itself. Never loaded in a game: only a bench that
 * says hello with `x.probe` (a list of runs) loads it, with the stadium off, and it sends one `probe` message a run.
 *
 * A run is { kind, w, h, sprites, size, burn, secs, aa, tex, mip, dye, v2 }:
 *   kind "idle"    animation frames of an empty page: the screen's own refresh
 *        "2d"      sprites on a 2D canvas, as the stadium is drawn today
 *        "gl"      the same sprites through WebGL on the page's thread, dyed in the shader
 *        "worker"  the same WebGL on an OffscreenCanvas in a worker
 *        "upload"  fetches, decodes and uploads one picture (`url`) in a worker
 *   tex   the sprite picture's side (1024), mip 1 to sample it from smaller copies, dye 0 to leave the kit colour out,
 *         v2 1 for WebGL 2
 *   burn  milliseconds of every 33 the page's thread is kept busy, as messages and layout keep it in play
 */
(function (root) {
  "use strict";

  // Runs on the page or in the worker: everything it needs is inside it.
  function painter(canvas, run) {
    const gl = canvas.getContext(run.v2 ? "webgl2" : "webgl", { alpha: false, antialias: run.aa === 1, depth: false, stencil: false,
      preserveDrawingBuffer: false, powerPreference: "high-performance" });
    if (!gl) return null;
    const shader = (type, source) => {
      const made = gl.createShader(type);
      gl.shaderSource(made, source); gl.compileShader(made);
      if (!gl.getShaderParameter(made, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(made));
      return made;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER,
      "attribute vec4 a; attribute vec3 t; varying vec2 v; varying vec3 k; void main(){ v=a.zw; k=t; gl_Position=vec4(a.xy,0.,1.); }"));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER,
      "precision mediump float; varying vec2 v; varying vec3 k; uniform sampler2D art; uniform sampler2D mask;" +
      (run.dye === 0 ? "void main(){ gl_FragColor=texture2D(art,v); }"
        : "void main(){ vec4 c=texture2D(art,v); float m=texture2D(mask,v).r; gl_FragColor=vec4(mix(c.rgb,c.rgb*k,m),c.a); }")));
    gl.linkProgram(program); gl.useProgram(program);
    const texture = (unit, paint) => {
      const side = run.tex || 1024;
      const pixels = new Uint8Array(side * side * 4);
      for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) paint(pixels, (y * side + x) * 4, x, y);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, side, side, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (run.mip) gl.generateMipmap(gl.TEXTURE_2D);
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, run.mip ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    };
    // A soft disc, premultiplied: every sprite blends at its edge, as cut-out players do.
    texture(0, (p, i, x, y) => {
      const half = (run.tex || 1024) / 2, d = Math.hypot(x - half, y - half) / half, a = d < 0.9 ? 255 : Math.max(0, 255 * (1 - d) * 10);
      p[i] = (120 + (x & 127)) * a / 255; p[i + 1] = (90 + (y & 127)) * a / 255; p[i + 2] = 110 * a / 255; p[i + 3] = a;
    });
    texture(1, (p, i, x, y) => { p[i] = ((x >> 5) ^ (y >> 5)) & 1 ? 255 : 0; p[i + 3] = 255; });
    gl.uniform1i(gl.getUniformLocation(program, "art"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "mask"), 1);
    const count = run.sprites + 1, data = new Float32Array(count * 6 * 7);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    const a = gl.getAttribLocation(program, "a"), t = gl.getAttribLocation(program, "t");
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(t); gl.vertexAttribPointer(t, 3, gl.FLOAT, false, 28, 16);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.viewport(0, 0, run.w, run.h);
    let at = 0;
    const corner = (x, y, u, v, r, g, b) => {
      data[at] = x / run.w * 2 - 1; data[at + 1] = 1 - y / run.h * 2; data[at + 2] = u; data[at + 3] = v;
      data[at + 4] = r; data[at + 5] = g; data[at + 6] = b; at += 7;
    };
    const quad = (x, y, w, h, u, v, s, r, g, b) => {
      corner(x, y, u, v, r, g, b); corner(x + w, y, u + s, v, r, g, b); corner(x, y + h, u, v + s, r, g, b);
      corner(x, y + h, u, v + s, r, g, b); corner(x + w, y, u + s, v, r, g, b); corner(x + w, y + h, u + s, v + s, r, g, b);
    };
    const facts = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      facts: { renderer: facts ? gl.getParameter(facts.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE), units: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
        samples: gl.getParameter(gl.SAMPLES), ext: gl.getSupportedExtensions().filter((n) => /compress|instanced|vertex_array|timer/i.test(n)) },
      draw(n) {
        at = 0;
        // The ground: one quad over everything, from inside the disc so it is opaque.
        quad(0, 0, run.w, run.h, 0.3, 0.3, 0.4, 1, 1, 1);
        for (let i = 0; i < run.sprites; i += 1) {
          quad((i * 97 + n * 3) % (run.w - run.size), (i * 61 + n * 2) % (run.h - run.size), run.size, run.size, 0, 0, 1,
            0.2 + (i % 5) * 0.2, 0.9 - (i % 3) * 0.3, 0.5);
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
        gl.drawArrays(gl.TRIANGLES, 0, count * 6);
      },
      end() { const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext(); }
    };
  }

  // Draws every animation frame for `secs` and says how evenly they came.
  function measure(scope, run, draw, done) {
    const gaps = [], costs = [];
    let last = 0, n = 0, started = 0;
    function frame() {
      const now = scope.performance.now();
      if (!started) started = now;
      // The first 300 ms are shaders and textures settling.
      if (last && now - started > 300) gaps.push(now - last);
      last = now;
      if (draw) { draw(n); costs.push(scope.performance.now() - now); }
      n += 1;
      if (now - started < run.secs * 1000) { scope.requestAnimationFrame(frame); return; }
      const sort = (list) => list.slice().sort((x, y) => x - y);
      const g = sort(gaps), c = sort(costs), pick = (list, q) => list.length ? Math.round(list[Math.min(list.length - 1, Math.floor(list.length * q))] * 10) / 10 : null;
      const total = gaps.reduce((s, v) => s + v, 0);
      done({ frames: gaps.length, fps: Math.round(gaps.length / total * 10000) / 10, gap50: pick(g, 0.5), gap90: pick(g, 0.9), gap99: pick(g, 0.99),
        gapMax: pick(g, 1), over: gaps.filter((v) => v > pick(g, 0.5) * 1.5).length, js50: pick(c, 0.5), js90: pick(c, 0.9) });
    }
    scope.requestAnimationFrame(frame);
  }

  async function upload(run) {
    const t0 = performance.now();
    const blob = await (await fetch(run.url)).blob();
    const t1 = performance.now();
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: "premultiply" });
    const t2 = performance.now();
    const gl = new OffscreenCanvas(64, 64).getContext("webgl");
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    // Reading a pixel waits for the chip, so the upload is counted whole.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const t3 = performance.now();
    return { bytes: blob.size, pw: bitmap.width, ph: bitmap.height, fetchMs: Math.round(t1 - t0), decodeMs: Math.round(t2 - t1), uploadMs: Math.round(t3 - t2) };
  }

  function makeCanvas(run) {
    const canvas = document.createElement("canvas");
    canvas.width = run.w; canvas.height = run.h;
    canvas.style.cssText = "position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:99999";
    document.body.appendChild(canvas);
    return canvas;
  }

  function flat(run) {
    const canvas = makeCanvas(run), ctx = canvas.getContext("2d", { alpha: false });
    const art = document.createElement("canvas"); art.width = art.height = 512;
    const pen = art.getContext("2d"); pen.fillStyle = "#c96"; pen.beginPath(); pen.arc(256, 256, 250, 0, 7); pen.fill();
    return { canvas, draw(n) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = "#264"; ctx.fillRect(0, 0, run.w, run.h);
      for (let i = 0; i < run.sprites; i += 1) {
        ctx.setTransform(1, 0, 0, 1, (i * 97 + n * 3) % (run.w - run.size), (i * 61 + n * 2) % (run.h - run.size));
        ctx.drawImage(art, 0, 0, run.size, run.size);
      }
    } };
  }

  function inWorker(run) {
    return new Promise((resolve) => {
      const source = painter.toString() + "\n" + measure.toString() + "\n" + upload.toString() + "\n" +
        "onmessage=function(e){var run=e.data.run;if(run.kind==='upload'){upload(run).then(postMessage,function(x){postMessage({error:String(x)});});return;}" +
        "try{var p=painter(e.data.canvas,run);if(!p){postMessage({error:'no webgl in a worker'});return;}" +
        "measure(self,run,p.draw,function(r){r.facts=p.facts;p.end();postMessage(r);});}catch(x){postMessage({error:String(x)});}};";
      const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      const worker = new Worker(url);
      const canvas = run.kind === "upload" ? null : makeCanvas(run);
      const finish = (result) => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); if (canvas) canvas.remove(); resolve(result); };
      const timer = setTimeout(() => finish({ error: "timed out" }), (run.secs || 10) * 1000 + 8000);
      worker.onmessage = (event) => finish(event.data);
      worker.onerror = (event) => finish({ error: String(event.message) });
      const off = canvas ? canvas.transferControlToOffscreen() : null;
      // Only this site's own pictures, by their path here.
      if (run.kind === "upload") {
        if (!/^[\w-]+(\/[\w-]+)*\.(webp|png|jpg)$/.test(String(run.url))) { finish({ error: "not one of ours" }); return; }
        run = Object.assign({}, run, { url: new URL(run.url, document.baseURI).href });
      }
      worker.postMessage({ run, canvas: off }, off ? [off] : []);
    });
  }

  function one(run) {
    if (run.kind === "worker" || run.kind === "upload") return inWorker(run);
    return new Promise((resolve) => {
      if (run.kind === "idle") { measure(window, run, null, resolve); return; }
      if (run.kind === "2d") { const f = flat(run); measure(window, run, f.draw, (r) => { f.canvas.remove(); resolve(r); }); return; }
      const canvas = makeCanvas(run), p = painter(canvas, run);
      if (!p) { canvas.remove(); resolve({ error: "no webgl" }); return; }
      measure(window, run, p.draw, (r) => { r.facts = p.facts; p.end(); canvas.remove(); resolve(r); });
    });
  }

  let running = false;
  async function start(runs, send) {
    if (running || !Array.isArray(runs)) return;
    running = true;
    send({ t: "probe", n: -1, screen: [screen.width, screen.height, devicePixelRatio], cores: navigator.hardwareConcurrency,
      memory: navigator.deviceMemory || null, inner: [innerWidth, innerHeight], gl2: Boolean(document.createElement("canvas").getContext("webgl2")) });
    for (let n = 0; n < Math.min(runs.length, 24); n += 1) {
      const run = Object.assign({ kind: "idle", w: 1280, h: 720, sprites: 60, size: 150, burn: 0, secs: 3, aa: 0 }, runs[n]);
      run.secs = Math.min(10, run.secs);
      const burner = run.burn > 0 ? setInterval(() => { const until = performance.now() + run.burn; while (performance.now() < until) { /* busy */ } }, 33) : 0;
      let result;
      try { result = await one(run); } catch (error) { result = { error: String(error) }; }
      if (burner) clearInterval(burner);
      send(Object.assign({ t: "probe", n, run: runs[n] }, result));
    }
    send({ t: "probe", n: -2 });
    running = false;
  }

  root.RallycadeProbe = { start };
})(window);
