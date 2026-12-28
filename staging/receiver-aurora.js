// Northern Lights. The twenty masks contain only the light in the approved still.
// All platforms use the same clock and opacity curves, including on camera cuts.
(function (root) {
  "use strict";
  const height = { cricket: 381/941, bowler: 350/941, outfield: 310/941, striker: 150/941, keeper: 309/941,
    tall: 391/1254, wide: 303/941, ultra: 303/990 };
  const fields = [
    // tile start, count, turns per 12 s, attack, tail, normal strength, scored strength
    [0, 6, 2, .45, .45, .62, .25],
    [6, 6, 3, .22, .45, .34, .95],
    [12, 8, 4, .16, .42, .78, 1]
  ];
  function smooth(t) { return t * t * (3 - 2 * t); }
  function energy(age) {
    if (!(age >= 0 && age < 2.4)) return 0;
    return smooth(age < .52 ? age / .52 : (2.4 - age) / 1.88);
  }
  const images = new Map();
  function atlas(view) {
    if (!images.has(view) && typeof Image !== "undefined") {
      if (images.size >= 3) images.delete(images.keys().next().value);
      const img = new Image();
      img.src = "aurora/" + view + ".webp";
      images.set(view, img);
    }
    const img = images.get(view);
    return img && img.complete && img.naturalWidth === 1792 && img.naturalHeight === 440 ? img : null;
  }
  function draw(ctx, view, x, y, w, h, seconds, sinceScore, sheet) {
    if (typeof view !== "string" || !Object.prototype.hasOwnProperty.call(height, view) ||
        !Number.isFinite(seconds) || !(w > 0 && h > 0)) return;
    const image = sheet || atlas(view);
    if (!image) return; // The base plate is a complete, still sky by itself.
    const strength = energy(sinceScore), opacity = ctx.globalAlpha;
    ctx.save();
    for (const [first, count, turns, up, down, rest, peak] of fields) {
      ctx.globalCompositeOperation = first ? "screen" : "source-over";
      const gain = opacity * (rest + strength * (peak - rest));
      for (let i=0; i<count; i++) {
        const phase = turns * (seconds % 12) / 12 - i/count;
        const p = phase - Math.floor(phase + .5), t = p < 0 ? -p/up : p/down;
        if (t >= 1) continue;
        const alpha = gain * Math.cos(t * Math.PI / 2) ** 2;
        if (alpha < .004) continue;
        const n = first + i;
        ctx.globalAlpha = alpha;
        ctx.drawImage(image, n%4*448+1, Math.floor(n/4)*88+1, 446, 86, x,y,w,h*height[view]*.78);
      }
    }
    ctx.restore();
  }
  const api = { draw, energy };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.RallyAurora = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
