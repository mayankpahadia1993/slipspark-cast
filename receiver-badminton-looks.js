// Both TV painters use the same overlays in the photographed cell's local coordinates.
(function(root) {
  "use strict";
  function valid(a) {
    return Array.isArray(a) && a.length === 5 && a.every((v,i) =>
      Number.isInteger(v) && v >= (i ? 0 : -1) && v <= [127,4,4,6,1][i]);
  }
  function make(w, art, image) {
    if (!valid(w) || !art || !image) return null;
    const [look, kit, shuttle, racket, quiet] = w;
    const scale = image.width / art.size[0], vertical = image.height / art.size[1];
    function draw(ctx,a,x,y,width,height) {
      if (!a) return;
      ctx.drawImage(image, a[0]*scale,a[1]*vertical,a[2]*scale,a[3]*vertical,
        x == null ? a[4] : x, y == null ? a[5] : y, width || a[6], height || a[7]);
    }
    return {
      player(ctx, name, index) {
        const p = art.cells[name+"#"+index];
        if (!p) return;
        if (kit) draw(ctx,p.layers[kit-1]);
        if (look >= 0) {
          const amount = art.exposure[Math.floor(look/8)] - 1.7;
          const a = art.hair[look%8], h = p.head, alpha = ctx.globalAlpha;
          ctx.globalAlpha = alpha*Math.min(1,Math.abs(amount)/(amount>0 ? .52 : .79));
          draw(ctx,p.layers[amount>0 ? 4 : 5]);
          ctx.globalAlpha = alpha;
          draw(ctx,a,h[0]+a[4]*h[2],h[1]+a[5]*h[2],a[6]*h[2],a[7]*h[2]);
        }
        if (racket && p.ring[0] > 0) {
          const r = p.ring;
          ctx.save();
          ctx.strokeStyle = racket > 4 ? ["#F2653B","#18BFA8"][racket-5] : art.colors[racket-1];
          if(p.shaft && ctx.moveTo && ctx.lineTo){
            const [x,y,u,v]=p.shaft;
            ctx.beginPath();ctx.moveTo(x+(u-x)*.22,y+(v-y)*.22);ctx.lineTo(u,v);
            ctx.lineWidth=1.65;ctx.stroke();
          }
          ctx.lineWidth = r[2]*.18;
          ctx.beginPath();
          if(p.rim && ctx.ellipse){
            ctx.lineWidth=2.3;
            ctx.ellipse(r[0],r[1],p.rim[0],p.rim[1],p.rim[2],0,Math.PI*2);
          }else ctx.arc(r[0],r[1],r[2],0,Math.PI*2);
          ctx.stroke();
          ctx.restore();
        }
      },
      bird(ctx,view,x,y) {
        if (!shuttle || !art.birds[shuttle-1][view]) return false;
        draw(ctx,art.birds[shuttle-1][view],-x,-y);
        return true;
      },
      trail(ctx,length,r) {
        if (!shuttle) return false;
        if (!quiet) draw(ctx,art.trails[shuttle-1],0,-1.55*r,length,3.1*r);
        return true;
      }
    };
  }
  root.BadmintonLooks = {valid,make};
  if (typeof module === "object" && module.exports) module.exports = root.BadmintonLooks;
})(typeof globalThis === "undefined" ? this : globalThis);
