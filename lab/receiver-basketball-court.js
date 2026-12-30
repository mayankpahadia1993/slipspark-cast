/* The same court for the phone, receiver and review captures. World units are metres.
   The basket stays fixed. Both the view and the release move around it. */
(function (root) {
  "use strict";
  const tau = Math.PI * 2;
  const spots = ["Left corner", "Left wing", "Top of the arc", "Right wing", "Right corner"];
  const angles = [-82,-43,0,43,82].map(deg => deg * Math.PI / 180);

  // Lit, pebbled leather. Project the grooves onto the sphere before rotating it for backspin.
  function leather(canvas, phase) {
    const n = canvas.width, ctx = canvas.getContext("2d"), data = ctx.createImageData(n,n);
    const C = Math.cos(phase), S = Math.sin(phase);
    for (let j=0; j<n; j++) for (let i=0; i<n; i++) {
      const x=(i+.5)*2/n-1, y=(j+.5)*2/n-1, z2=1-x*x-y*y;
      if (z2<0) continue;
      const z=Math.sqrt(z2), a=.92*x+.392*y, b=(.92*y-.392*x)*C+z*S, c=z*C-(.92*y-.392*x)*S;
      const u=.87*a+.493*c, v=.87*c-.493*a;
      const groove=Math.min(Math.abs(u),Math.abs(b),Math.abs(Math.abs(u)-(.68-.4*b*b))*.88);
      const r=(j*n+i)*4, grain=Math.sin(196*u+Math.cos(90*v))*Math.cos(215*b+Math.sin(95*u));
      const light=Math.max(0,.7*z-.56*y-.42*x), glint=light**19;
      const k=.45+.65*light+.078*grain+.024*Math.sin(83*x+307*y+117*v);
      const seam=groove<.02, rim=30*(1-z)**5, gleam=glint*54+rim+(groove>=.02 && groove<.026?21:0);
      const color=seam ? [28,21,18] : [220,85,21];
      for(let l=0;l<3;l++) data.data[r+l]=color[l]*k+gleam;
      data.data[r+3]=Math.min(255,z2*n*90);
    }
    ctx.putImageData(data,0,0);
    return canvas;
  }
  function court(canvas, photo, makeCanvas) {
    const g=canvas.isGL ? canvas : canvas.getContext("2d"), textures=new Map();
    const surface=makeCanvas || ((n)=>{ const t=document.createElement("canvas"); t.width=t.height=n; return t; });
    function ball(x,y,r,spin) {
      const step = r>55 ? 0 : Math.floor(spin*24)%24, n=step===0?420:112;
      if(!textures.has(step)) { const made=leather(surface(n),step*tau/24); made.glRev=1; textures.set(step,made); }
      g.drawImage(textures.get(step),x-r,y-r,2*r,2*r);
    }
    function path(pts,fill,edge,width=1,closed=true) {
      g.beginPath();
      pts.forEach(([x,y],i)=>i ? g.lineTo(x,y) : g.moveTo(x,y));
      if(closed) g.closePath();
      if(fill){g.fillStyle=fill;g.fill();}
      if(edge){g.strokeStyle=edge;g.lineWidth=width;g.stroke();}
    }
    const line=(a,b,c,w)=>path([a,b],null,c,w,false);
    function pill(x,y,w,h,r,fill,stroke) {
      g.beginPath(); g.moveTo(x+r,y); g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r);
      g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath();
      g.fillStyle=fill; g.fill();
      if(stroke){g.strokeStyle=stroke; g.lineWidth=1.6; g.stroke();}
    }
    function label(s,x,y,size,fill,align="left",weight=800) {
      g.font=weight+" "+size+'px -apple-system, BlinkMacSystemFont, "Arial", sans-serif';
      g.textAlign=align; g.textBaseline="middle"; g.fillStyle=fill; g.fillText(s,x,y);
    }
    const ink="rgba(6,35,35,.94)", cream="#fff9e7", gold="#ffcf69", white="#fff", outline="#ffffff44";
    function hud(f,w,h) {
      const left=Math.max(32,(f.inset||0)+22), top=31;
      pill(left,top,326,96,27,ink,outline);
      label("MADE",left+28,top+28,21,gold);
      label(String(f.score),left+28,top+65,43,cream);
      line([left+121,top+20],[left+121,top+76],outline,2);
      label("SHOT",left+153,top+28,21,gold);
      label(Math.min(f.index+1,15)+" / 15",left+153,top+65,39,cream);
      const l=left, b=h-116;
      pill(l,b,376,86,24,ink,outline);
      label(spots[f.spot],l+24,b+44,32,cream);
      for(let i=0;i<3;i++) {
        const result=f.hits?.[f.spot*3+i], current=i===f.index%3;
        const cx=l+266+i*36;
        pill(cx-11,b+32,22,22,11,result===true?"#77e1ad":result===false?"#fa8869":current?gold:"#ffffff17",current?gold:"#ffffff66");
        if (result===false) line([cx-4,b+39],[cx+4,b+47],ink,3);
      }
      if(f.message) {
        const size=f.message.length>25 ? 28:36;
        g.font='800 '+size+'px -apple-system, BlinkMacSystemFont, Arial, sans-serif';
        const width=g.measureText(f.message).width+62;
        const x=w-left-width;
        pill(x,b+6,width,74,30,ink,outline);
        label(f.message,x+width/2,b+44,size,f.good?gold:cream,"center");
      }
      if(f.pauseIcon) {
        pill(w-left-82,top,82,82,41,ink,outline);
        for (const x of [w-left-54,w-left-36]) pill(x,top+24,9,34,4,cream);
      }
    }
    function draw(f) {
      const h=900, w=h*canvas.width/canvas.height;
      g.setTransform(canvas.height/h,0,0,canvas.height/h,0,0);
      g.lineJoin="round";g.lineCap="round";
      const angle=f.angle??angles[f.spot], s=Math.sin(angle), c=Math.cos(angle);
      const lift=f.lift||0;
      const focal=1070-145*lift, eye=1.42+.57*lift, dist=7.95, center=w/2, horizon=526+88*lift;
      function P(x,y,z) {
        const scale=focal/Math.max(.09,dist-s*x-c*z);
        return [center+(c*x-s*z)*scale,horizon+(eye-y)*scale,scale];
      }
      // The background has spare room on each side for the panning spectators.
      const pw=Math.max(w*1.19,h*2.55), ph=h*1.18, px=(w-pw)*(.5+.315*s), py=horizon-615;
      g.drawImage(photo,px,py,pw,ph);
      const floor=(x,z)=>P(x,0,z);
      const ring=(x,z,r,y=0,start=0,arc=tau)=>Array.from({length:65},(_,i)=>{
        const a=start+arc*i/64;return P(x+r*Math.cos(a),y,z+r*Math.sin(a));
      });
      const box=(x,z,X,Z,fill,stroke,width)=>path([floor(x,z),floor(X,z),floor(X,Z),floor(x,Z)],fill,stroke,width);
      const paint="#fff8e6d9";
      g.save(); g.beginPath();g.rect(0,horizon+70,w,h);g.clip();
      box(-7.5,-1.575,7.5,11,null,paint,5);
      box(-2.45,-1.575,2.45,4.225,"rgba(3,59,65,.78)",paint,6);
      path(ring(0,4.225,1.8),null,paint,5);
      path(ring(0,0,1.25,0,0,Math.PI),null,paint,5,false);
      for(const k of [-1,1]) {
        line(floor(k*1.25,0),floor(k*1.25,-.38),paint,5);
        for(const z of [.2,1.13,2.02,2.98])line(floor(k*2.45,z),floor(k*2.65,z),paint,5);
      }
      path(ring(0,0,6.75,0,.211,Math.PI-.422),null,paint,8,false);
      for(const k of [-1,1])line(floor(k*6.6,-1.575),floor(k*6.6,1.415),paint,8);
      g.restore();
      // Backstop, padded base, braces and transparent tempered glass in world space.
      const face=(x,y,X,Y,z,fill,stroke,width=2)=>path([P(x,y,z),P(X,y,z),P(X,Y,z),P(x,Y,z)],fill,stroke,width);
      const bar=(a,b,r,color)=>{const p=P(...a),q=P(...b);line(p,q,"#0b1725",r*p[2]+3);line(p,q,color,r*p[2]);};
      const ground=P(0,0,-2.37);
      g.fillStyle="#17130fac";g.beginPath();g.ellipse(ground[0],ground[1],ground[2]*(.74+Math.abs(s)*.6),14,0,0,tau);g.fill();
      const plane=(x,Z,z)=>path([P(x,0,Z),P(x,1.84,Z),P(x,1.84,z),P(x,0,z)],"#142735","#0b2234",3);
      plane(-.47,-3.22,-1.82);plane(.47,-3.22,-1.82);
      face(-.47,0,.47,1.84,-1.82,"#0e3740","#091c2c",4);
      face(-.45,1.71,.45,1.77,-1.81,"#dfa54c");
      bar([0,1.8,-2.68],[0,3.42,-2.33],.235,"#284557");
      bar([0,2.05,-2.56],[0,3.4,-1.04],.115,"#5f7280");
      bar([0,3.43,-2.5],[0,3.43,-.44],.15,"#b3c0c4");
      for(const k of [-1,1])bar([0,3.4,-1.48],[k*.69,3.04,-.44],.043,"#b7c7d2");
      face(-.915,2.897,.915,3.975,-.414,"#acdff333","#122533",12);
      face(-.905,2.91,.905,3.965,-.407,null,"#dde6e8",4);
      face(-.852,2.976,.852,3.917,-.405,null,white,5);
      face(-.295,3.05,.295,3.50,-.402,null,white,6);
      face(-.932,2.87,.932,2.957,-.39,"#12374b","#0c1d28",2);
      face(-.105,3.01,.105,3.13,-.385,"#f64b15","#612617");
      bar([0,3.048,-.39],[0,3.048,-.23],.04,"#f65d21");
      function rim(front) {
        const start=(front?0:Math.PI)-angle;
        for(const [y,width,color] of [[3.042,5.6,"#752410"],[3.05,4.2,"#ff4d12"],[3.061,1.4,"#ffab63"]])
          path(ring(0,0,.232,y,start,Math.PI),null,color,width,false);
      }
      function net(front) {
        const sway=f.net||0;
        for(let i=0;i<12;i++) {
          const a=i*tau/12, facing=Math.sin(a+angle)>0;
          if(facing!==front) continue;
          for(const k of [-1,1]) {
            const pts=[.231,.208,.17,.146,.139,.142].map((r,j)=>{
              const t=a+k*j*Math.PI/12;
              return P(r*Math.cos(t)+.032*sway*j/5,3.034-j*(.085+.016*sway),r*Math.sin(t)-.08*sway*j/5);
            });
            path(pts,null,front?"#fffdf3":"#c3cac6",front?1.9:1.23,false);
          }
        }
      }
      const b=f.ball||[0,1.20,6.68], [X,Y,K]=P(b[0]*c+b[2]*s,b[1],b[2]*c-b[0]*s);
      const picture=()=>!f.hideBall && ball(X,Y,K*.12,f.spin||0);
      const inNet=b[2]<.23 && Math.abs(b[0])<.24 && b[1]<3.17 && b[1]>2.51;
      if(b[2]<-.23) picture();
      net(false);rim(false);if(inNet && b[2]>=-.23)picture(); net(true);rim(true);
      if(!inNet && b[2]>=-.23)picture();
      if(!f.noHUD)hud(f,w,h);
      if(f.paused || f.done){
        g.fillStyle="rgba(6,25,30,.7)";g.fillRect(0,0,w,h);
        label(f.done?"Baskets made":"Paused",center,h*.45,44,gold,"center");
        label(f.score+" / 15",center,h*.56,84,cream,"center");
      }
    }
    return {draw};
  }
  root.BasketCourt={court,spots,angles};
})(typeof exports==="object" ? exports : window);
