/* The same court for the phone, receiver and review captures. World units are metres.
   It draws the hall and the balls only. Scores, words and buttons belong to the host.
   The basket stays fixed. Both the view and the release move around it. */
(function (root) {
  "use strict";
  const tau = Math.PI * 2;
  const spots = ["Left corner", "Left wing", "Top of the arc", "Right wing", "Right corner"];
  const angles = [-82,-43,0,43,82].map(deg => deg * Math.PI / 180);

  // Knotted rows in shot coordinates. Only the twelve ties are rigid.
  // The ball opens the narrow throat locally. A downward tug travels to the
  // hem, then the unloaded net swings back with progressively smaller arcs.
  function netMesh(f,angle=angles[f.spot]){
    const [age,x,z]=f.cord || [-1], made=x!==undefined;
    const rows=[.231,.206,.171,.139,.112,.108,.122];
    // The sphere the net follows: whichever ball is in it, never more than .15 off the middle. Others pass this height too:
    // the next one on its way up, and a miss just outside the ring.
    const [bx,by,bz]=[f.loose,f.ball].find(b=>b && b[1]>2.4 && Math.hypot(b[0],b[2])<.2) || [0,0,0];
    return rows.map((radius,j)=>{
      const u=j/(rows.length-1), t=Math.max(0,age-.078*u);
      const tug=made?Math.sin(t*16)*Math.exp(-5.6*t)*u:0;
      const shake=!made?Math.sin(t*61)*Math.exp(-14*t)*u:0;
      const swing=made?Math.sin(t*13)*Math.exp(-5.3*t)*u:0;
      // The hem fans as the ball exits. Backspin rolls each successive
      // row out and under, with a smaller opposite kick on the return.
      const flick=made?Math.sin(Math.max(0,t-.044)*26)*Math.exp(-8*Math.max(0,t-.044))*u*u:0;
      let cx=made?x*2*swing:.024*shake, cz=made?(z*2-.181)*swing:0;
      const y=3.034-.427*u-.182*tug-.009*shake;
      let r=radius+.021*tug+.056*flick;
      if(made && j && Math.abs(by-y)<.16){
        // Follow the sphere in the contact band, fading out past its poles.
        const follow=Math.max(0,1-((by-y)/.16)**2);
        cx+=(bx-cx)*follow; cz+=(bz-cz)*follow;
        const section=Math.sqrt(Math.max(0,.127**2-(by-y)**2));
        r=Math.max(r,section+Math.hypot(cx-bx,cz-bz));
      }
      return Array.from({length:12},(_,i)=>{
        const a=angle+tau*(i+(j%2)*.5)/12+.17*flick;
        return [cx+r*Math.cos(a),y-.039*flick*Math.sin(a),cz+r*Math.sin(a)];
      });
    });
  }

  // What a ball, a net and a floor may be made of. A frame names its own (`look`); a name this
  // copy does not know is drawn as the standard one, so an older TV still shows the game.
  const looks={
    ball:{
      classic:{skin:[220,85,21],seam:[28,21,18]},
      gold:{skin:[236,166,28],panel:[252,236,190],seam:[74,44,8],gloss:1.7},
      street:{skin:[176,92,48],seam:[18,16,15],wide:1.7,grain:1.5,gloss:.45},
      midnight:{skin:[30,33,42],seam:[214,164,72],gloss:1.5},
      cream:{skin:[214,96,34],panel:[238,222,192],seam:[40,26,18]},
      arctic:{skin:[226,234,240],panel:[92,158,204],seam:[30,56,82],gloss:1.2},
      ember:{skin:[44,38,38],seam:[255,112,24],lit:true,grain:1.7,gloss:.7},
      aurora:{skin:[22,74,92],panel:[88,42,122],seam:[122,255,206],lit:true,gloss:1.4}
    },
    net:{
      white:{near:"#fffef4",far:"#c2d3dc"},
      chain:{near:"#d9dee3",far:"#8f9aa3",heavy:1.5,links:true},
      gold:{near:"#ffd976",far:"#c8993c"},
      scarlet:{near:"#ff5a4c",far:"#b43a34"},
      glow:{near:"#9bfff0",far:"#3fc9c0",lit:true}
    },
    court:{
      teal:{paint:"#5f9fae",deep:"rgba(0,66,84,.5)"},
      crimson:{paint:"#b0504c",deep:"rgba(84,10,18,.42)"},
      navy:{paint:"#5a72b8",deep:"rgba(14,38,120,.5)"},
      walnut:{paint:"#8a7a70",deep:"rgba(24,16,12,.5)",floor:"#a98468"},
      ash:{paint:"#8b94a4",deep:"rgba(58,70,88,.62)",bleach:"rgba(228,222,210,.6)"}
    }
  };
  // Chromecasts run Chrome 90, which has no Object.hasOwn (CastReceiverTests/receiver-old-browser.test.cjs).
  const own=(o,key)=>Object.prototype.hasOwnProperty.call(o,key);
  const named=(kind,id,fallback)=>own(looks[kind],id||"")?id:fallback;

  // A sine good to a thousandth: the leather asks for five a dot, which took a Chromecast 25 ms a ball (a real Ultra, Dec 30 2026).
  const waves=Float32Array.from({length:4096},(_,i)=>Math.sin((i+.5)*tau/4096)), wave=x=>waves[Math.floor(x*(4096/tau))&4095], quarter=tau/4;
  // Lit, pebbled leather. Project the grooves onto the sphere before rotating it for backspin.
  // Rows `from` to `to` of it, so that a big one can be painted a little at a time.
  function leather(canvas, phase, look=looks.ball.classic, from=0, to=canvas.width) {
    const n = canvas.width, ctx = canvas.getContext("2d"), data = ctx.createImageData(n,to-from), dots = data.data;
    const C = Math.cos(phase), S = Math.sin(phase);
    const {skin,panel,seam:groovy,wide=1,grain:rough=1,gloss=1,lit}=look, edge=.02*wide;
    for (let j=from; j<to; j++) for (let i=0; i<n; i++) {
      const x=(i+.5)*2/n-1, y=(j+.5)*2/n-1, z2=1-x*x-y*y;
      if (z2<0) continue;
      const z=Math.sqrt(z2), a=.92*x+.392*y, b=(.92*y-.392*x)*C+z*S, c=z*C-(.92*y-.392*x)*S;
      const u=.87*a+.493*c, v=.87*c-.493*a, bend=.68-.4*b*b;
      const groove=Math.min(Math.abs(u),Math.abs(b),Math.abs(Math.abs(u)-bend)*.88);
      const r=((j-from)*n+i)*4, grain=wave(196*u+wave(90*v+quarter))*wave(215*b+wave(95*u)+quarter);
      const light=Math.max(0,.7*z-.56*y-.42*x), l2=light*light, l4=l2*l2, l8=l4*l4, glint=l8*l8*l2*light, e=1-z, e2=e*e;
      const k=.45+.65*light+rough*(.078*grain+.024*wave(83*x+307*y+117*v));
      const seam=groove<edge, rim=30*e2*e2*e, gleam=gloss*glint*54+rim+(!seam && groove<edge+.006?21:0);
      // The two-tone balls change colour at every seam, as a real one's panels do.
      const other=panel && (u>0)!==(b>0)!==(Math.abs(u)>bend);
      const color=seam ? groovy : other ? panel : skin, shade=seam&&lit ? Math.max(.92,k) : k;
      dots[r]=color[0]*shade+gleam;dots[r+1]=color[1]*shade+gleam;dots[r+2]=color[2]*shade+gleam;
      dots[r+3]=Math.min(255,z2*n*90);
    }
    ctx.putImageData(data,0,from);
    return canvas;
  }
  // Seven-segment figures, each bar a pair of corners in a cell one wide and two high.
  const segments=[[0,2,1,2],[1,2,1,1],[1,1,1,0],[0,0,1,0],[0,1,0,0],[0,2,0,1],[0,1,1,1]];
  const digits=["012345","12","01346","01236","1256","02356","023456","012","0123456","012356"];
  const reading=v=>v>=10?String(Math.ceil(v)):v.toFixed(1);
  // Where the eye is, and where a point on the floor plan lands in a picture 900 high and w wide.
  function view(f,w) {
    const angle=f.angle??angles[f.spot], s=Math.sin(angle), c=Math.cos(angle), lift=f.lift||0, range=f.range??6.67;
    const focal=1070-145*lift, eye=1.42+.57*lift, dist=range+1.28, center=w/2, horizon=526+88*lift;
    return {angle,s,c,range,eye,dist,center,horizon,P(x,y,z) {
      const scale=focal/Math.max(.09,dist-s*x-c*z);
      return [center+(c*x-s*z)*scale,horizon+(eye-y)*scale,scale];
    }};
  }
  function court(canvas, photo, makeCanvas) {
    const screen=canvas.getContext("2d"), textures=new Map();
    // What is drawn on: the screen, or the picture kept of what stands still (`hall`).
    let g=screen, kept=null, keptOf="", keptAt=0, last="", lastAt=0;
    const surface=makeCanvas || ((n)=>{ const t=document.createElement("canvas"); t.width=t.height=n; return t; });
    // A ball's picture at one of the 24 steps of its spin, and a large one for the ball in the hands, half as big again as it is
    // shown there. A Chromecast takes 25 ms over a small one and 350 over one of 420 dots (a real Ultra, Dec 30 2026).
    const large="large", sizeOf=step=>step===large ? Math.min(420,Math.ceil(canvas.height*.0422)*8) : 112;
    function texture(look,step,to=Infinity) {
      const key=look+step;
      if(!textures.has(key))textures.set(key,{canvas:surface(sizeOf(step)),row:0});
      const one=textures.get(key), n=one.canvas.width, end=Math.min(n,to);
      if(one.row<end){leather(one.canvas,step===large?0:step*tau/24,looks.ball[look],one.row,end);one.row=end;}
      return one.canvas;
    }
    const painted=(look,step)=>{const one=textures.get(look+step);return one && one.row===one.canvas.width;};
    // So none is painted in the middle of play: they are painted while the ball is held, a little at a time, and stop for a
    // shot. Until one is there the nearest that is stands in, so the first few are spread round the turn.
    let ahead=[], aheadOf="", timer=0, holding=false;
    const turns=[0,12,6,18,3,9,15,21,...Array.from({length:24},(_,i)=>i).filter(i=>i%3)];
    function prepare(skins) {
      if(aheadOf!==skins.join()) {
        aheadOf=skins.join();ahead=[];
        const rows=[];for(let row=30;row<sizeOf(large)+30;row+=30)rows.push([skins[0],large,row]);
        for(const skin of skins)ahead.push(...turns.map(step=>[skin,step]));
        ahead.splice(1,0,...rows);
      }
      while(ahead.length && painted(ahead[0][0],ahead[0][1]))ahead.shift();
      if(timer || !ahead.length || typeof setTimeout!=="function")return;
      // The first few and the large one straight away, then no more than one a picture.
      timer=setTimeout(()=>{
        timer=0;
        if(!holding)return;
        texture(...ahead.shift());prepare(skins);
      },painted(skins[0],turns[7]) ? 40 : 16);
      timer?.unref?.();
    }
    function ball(x,y,r,spin,look="classic") {
      // Off the rim a ball spins backwards: the same 24 pictures, counted the other way.
      const step=(Math.floor(spin*24)%24+24)%24, near=r>Math.max(55,56*900/canvas.height);
      let best=near && painted(look,large) ? large : painted(look,step) ? step : null;
      for(let k=1;best===null && k<=12;k++)best=[step+k,step+24-k].map(n=>n%24).find(n=>painted(look,n)) ?? null;
      g.drawImage(texture(look,best ?? 0),x-r,y-r,2*r,2*r);
    }
    function path(pts,fill,edge,width=1,closed=true) {
      g.beginPath();
      pts.forEach(([x,y],i)=>i ? g.lineTo(x,y) : g.moveTo(x,y));
      if(closed) g.closePath();
      if(fill){g.fillStyle=fill;g.fill();}
      if(edge){g.strokeStyle=edge;g.lineWidth=width;g.stroke();}
    }
    const line=(a,b,c,w)=>path([a,b],null,c,w,false);
    const white="#fff";
    // The boards as each court has them, and its painted key, made once from the photo's floor. Stain and paint soak in, so
    // the grain and the lights still show. Mixed on the screen instead, that slows a Chromecast in every picture.
    const from=Math.floor((photo.height||0)*.6), boards=new Map();
    function floorOf(name) {
      if(!boards.has(name)) {
        const wood=looks.court[name], W=photo.width, H=photo.height-from;
        const strip=(source,top,washes)=>{
          const t=surface(1);t.width=W;t.height=H;
          const pen=t.getContext("2d");pen.drawImage(source,0,top,W,H,0,0,W,H);
          for(const [color,soaks] of washes)if(color){pen.globalCompositeOperation=soaks?"multiply":"source-over";pen.fillStyle=color;pen.fillRect(0,0,W,H);}
          return t;
        };
        // Pale boards: multiplying only darkens, so these are washed over with the pale of the wood itself.
        const plain=wood.bleach||wood.floor ? strip(photo,from,[[wood.bleach],[wood.floor,true]]) : null;
        boards.set(name,{plain,key:strip(plain||photo,plain?0:from,[[wood.paint,true],[wood.deep]])});
      }
      return boards.get(name);
    }
    // What stands on the boards, each piece in a picture of its own: the stand, the glass and the racks. Drawn shape by shape in
    // every picture of a flight or a walk they halve a Chromecast's pace (12 a second, and 30 without them: a real Ultra,
    // Dec 30 2026). So a piece is drawn once and then moved, sized and slanted to where the view has taken it, and drawn again
    // when that no longer fits, one piece a picture.
    const pieces=new Map(), room={stand:[704,640],glass:[256,256],rack:[384,384]};
    // The slant that best takes the points `a` to `b`, and by how much it misses the worst of them.
    function slant(a,b) {
      const n=a.length, mean=(p,k)=>p.reduce((t,v)=>t+v[k],0)/n, ax=mean(a,0), ay=mean(a,1), bx=mean(b,0), by=mean(b,1);
      let xx=0,xy=0,yy=0,xu=0,yu=0,xv=0,yv=0;
      for(let i=0;i<n;i++) {
        const x=a[i][0]-ax,y=a[i][1]-ay,u=b[i][0]-bx,v=b[i][1]-by;
        xx+=x*x;xy+=x*y;yy+=y*y;xu+=x*u;yu+=y*u;xv+=x*v;yv+=y*v;
      }
      const det=xx*yy-xy*xy||1, A=(xu*yy-yu*xy)/det, C=(yu*xx-xu*xy)/det, B=(xv*yy-yv*xy)/det, D=(yv*xx-xv*xy)/det;
      const m=[A,B,C,D,bx-A*ax-C*ay,by-B*ax-D*ay];
      return {m,miss:Math.max(...a.map(([x,y],i)=>Math.hypot(A*x+C*y+m[4]-b[i][0],B*x+D*y+m[5]-b[i][1])))};
    }
    function begin(pen) {
      g=pen;
      g.setTransform(canvas.height/900,0,0,canvas.height/900,0,0);
      g.lineJoin="round";g.lineCap="round";
    }
    function draw(f) {
      const h=900, w=h*canvas.width/canvas.height;
      begin(screen);
      const scale=canvas.height/900;
      const {angle,s,c,range,eye,dist,center,horizon,P}=view(f,w), lift=f.lift||0;
      const look=f.look||{}, leatherOf=gold=>gold?"gold":named("ball",look.ball,"classic");
      const cord=looks.net[named("net",look.net,"white")], wood=named("court",look.court,"teal"), over=f.clock===0;
      // The background has spare room on each side for the panning spectators.
      const pw=Math.max(w*1.19,h*2.55), ph=h*1.18, px=(w-pw)*(.5+.315*s), py=horizon-615;
      const floor=(x,z)=>P(x,0,z);
      const ring=(x,z,r,y=0,start=0,arc=tau)=>Array.from({length:65},(_,i)=>{
        const a=start+arc*i/64;return P(x+r*Math.cos(a),y,z+r*Math.sin(a));
      });
      const box=(x,z,X,Z,fill,stroke,width)=>path([floor(x,z),floor(X,z),floor(X,Z),floor(x,Z)],fill,stroke,width);
      const paint="#fff8e6d9", K=P(0,3.4,-.41)[2];
      const shine=(rgb,k)=>`rgb(${rgb.map(v=>Math.max(0,Math.min(255,Math.round(v*k)))).join()})`;
      const face=(x,y,X,Y,z,fill,stroke,width=2)=>path([P(x,y,z),P(X,y,z),P(X,Y,z),P(x,Y,z)],fill,stroke,width);
      // Everything behind the balls and the net: the hall, the floor, the basket and the racks at the other spots. None of it
      // moves unless the view does.
      function hall() {
        g.drawImage(photo,px,py,pw,ph);
        g.save(); g.beginPath();g.rect(0,horizon+70,w,h);g.clip();
        const {plain,key}=floorOf(wood), top=py+ph*from/photo.height;
        if(plain)g.drawImage(plain,px,top,pw,py+ph-top);
        box(-7.5,-1.575,7.5,11,null,paint,5);
        g.save();box(-2.45,-1.575,2.45,4.225);g.clip();g.drawImage(key,px,top,pw,py+ph-top);g.restore();
        box(-2.45,-1.575,2.45,4.225,null,paint,6);
        path(ring(0,4.225,1.8),null,paint,5);
        path(ring(0,0,1.25,0,0,Math.PI),null,paint,5,false);
        for(const k of [-1,1]) {
          line(floor(k*1.25,0),floor(k*1.25,-.38),paint,5);
          for(const z of [.2,1.13,2.02,2.98])line(floor(k*2.45,z),floor(k*2.65,z),paint,5);
        }
        path(ring(0,0,6.75,0,.211,Math.PI-.422),null,paint,8,false);
        for(const k of [-1,1])line(floor(k*6.6,-1.575),floor(k*6.6,1.415),paint,8);
        g.restore();
        for(const one of standing)put(one);
      }
      // The basket, in metres: padded base, boom, tempered glass in its frame and the clock on top.
      // Every solid face turns away or toward the eye by itself, and is lit from the hall's roof.
      const cam=[s*dist,eye,c*dist], pad=[34,54,78], steel=[150,166,176];
      function solid(q,rgb,{flip=1,fade=.3}={}) {
        for(const face of [[0,1,2,3],[7,6,5,4],[4,5,1,0],[5,6,2,1],[6,7,3,2],[7,4,0,3]]) {
          const [A,B,,D]=face.map(i=>q[i]), u=B.map((v,i)=>v-A[i]), v=D.map((t,i)=>t-A[i]);
          const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]], len=Math.hypot(...n)||1;
          const to=cam.map((v,i)=>v-A[i]);
          if(n[0]*to[0]+n[1]*to[1]+n[2]*to[2]<=0)continue;
          const k=.62+.42*n[1]/len+.22*n[2]/len+.10*n[0]/len;
          const pts=face.map(i=>P(q[i][0],q[i][1]*flip,q[i][2])), ys=pts.map(p=>p[1]), top=Math.min(...ys), low=Math.max(...ys);
          // A thin brace, the arms and the frame are one tone: shaded, each face costs a TV as much as the whole base.
          const tone=fade>.25?g.createLinearGradient(0,top,0,Math.max(low,top+1)):shine(rgb,k*(1-fade*.275));
          if(fade>.25){tone.addColorStop(flip>0?0:1,shine(rgb,k*(1+fade*.45)));tone.addColorStop(flip>0?1:0,shine(rgb,k*(1-fade)));}
          path(pts,tone,tone,1);
        }
      }
      // A straight beam along the court's middle: from one end [y,z] to the other, so wide and so deep.
      const beam=([y,z],[Y,Z],wide,deep,x=0,X=x)=>{
        const L=Math.hypot(Y-y,Z-z)||1, dy=(Z-z)/L*deep/2, dz=-(Y-y)/L*deep/2, r=wide/2;
        return [[x-r,y-dy,z-dz],[x+r,y-dy,z-dz],[x+r,y+dy,z+dz],[x-r,y+dy,z+dz],
          [X-r,Y-dy,Z-dz],[X+r,Y-dy,Z-dz],[X+r,Y+dy,Z+dz],[X-r,Y+dy,Z+dz]];
      };
      const block=(x,y,z,X,Y,Z)=>[[x,y,Z],[X,y,Z],[X,Y,Z],[x,Y,Z],[x,y,z],[X,y,z],[X,Y,z],[x,Y,z]];
      function stand() {
        const base=[[-.5,0,-1.84],[.5,0,-1.84],[.4,1.5,-2.1],[-.4,1.5,-2.1],[-.5,0,-3.4],[.5,0,-3.4],[.4,1.5,-3.2],[-.4,1.5,-3.2]];
        const ground=P(0,0,-2.6);
        g.fillStyle="#120d0a8c";g.beginPath();g.ellipse(ground[0],ground[1],ground[2]*(.82+Math.abs(s)*.55),ground[2]*.13,0,0,tau);g.fill();
        // The polished boards give a little of the base back.
        g.save();g.globalAlpha=.13;solid(base.map(([x,y,z])=>[x,y*.62,z]),pad,{flip:-1,fade:.85});g.restore();
        solid(base,pad,{fade:.42});
        const near=(x,y,z)=>P(x,y,z), seam=(a,b)=>line(a,b,"#0a162499",2);
        if(c>0)for(const y of [.5,1])seam(near(-.5+.0667*y,y,-1.84-.1733*y),near(.5-.0667*y,y,-1.84-.1733*y));
        if(c>0)path([near(-.462,.58,-1.94),near(.462,.58,-1.94),near(.455,.68,-1.957),near(-.455,.68,-1.957)],"#e2a43e");
        for(const k of [-1,1])if(k*s>0){
          const side=(y,z)=>near(k*(.5-.0667*y),y,z);
          path([side(.58,-1.94),side(.68,-1.957),side(.68,-3.31),side(.58,-3.32)],"#c58a2c");
          seam(side(.02,-2.6),side(1.49,-2.63));
        }
        solid(beam([1.42,-2.86],[3.3,-2.28],.3,.34),pad,{fade:.35});
        solid(beam([1.5,-2.35],[3.02,-1.02],.12,.12),steel,{fade:.2});
        solid(beam([3.42,-2.5],[3.42,-.5],.17,.2),steel,{fade:.2});
        for(const k of [-1,1]){
          solid(beam([3.4,-1.5],[3.02,-.47],.045,.045,0,k*.66),steel,{fade:.1});
          solid(beam([3.44,-1.5],[3.86,-.47],.04,.04,0,k*.66),steel,{fade:.1});
        }
      }
      function glazing() {
        // The clock over the glass. It reads the game's own seconds and is dark when none is kept.
        solid(beam([3.5,-.62],[4.2,-.62],.07,.05),steel,{fade:.1});
        solid(block(-.33,4.1,-.72,.33,4.5,-.56),[26,31,40],{fade:.15});
        face(-.31,4.125,.31,4.475,-.555,"#07090d",over?"#ff3a24":"#3a4350",over?4:2);
        // Glass: a cool sheet with the roof lights sliding over it as the shooter walks.
        const glass=[P(-.915,2.9,-.41),P(.915,2.9,-.41),P(.915,3.97,-.41),P(-.915,3.97,-.41)];
        const sheen=g.createLinearGradient(glass[3][0],glass[3][1],glass[1][0],glass[1][1]), slide=.12*s;
        for(const [stop,color] of [[0,"#cfe6f238"],[.26+slide,"#ffffff10"],[.34+slide,"#ffffff52"],[.42+slide,"#ffffff17"],[.5+slide,"#ffffff3d"],[.56+slide,"#ffffff0d"],[1,"#8fb6cc2e"]])
          sheen.addColorStop(stop,color);
        path(glass,sheen,"#59656e",.052*K);
        path(glass,null,"#dfe5e8",.03*K);
        face(-.852,2.976,.852,3.917,-.405,null,"#ffffffe8",.045*K);
        face(-.295,3.05,.295,3.50,-.402,null,white,.05*K);
        // The end of a period: red strips just inside the frame. A ball that left in time still counts.
        if(over)for(const [r,color] of [[.2,"#ff20102e"],[.1,"#ff301c70"],[.036,"#ff6a50"]])face(-.88,2.94,.88,3.935,-.4,null,color,r*K);
        solid(block(-.94,2.85,-.44,.94,2.93,-.375),[24,72,82],{fade:.2});
        for(const k of [-1,1])solid(block(k<0?-.945:.895,2.93,-.44,k<0?-.895:.945,3.27,-.375),[24,72,82],{fade:.2});
        // The ring's back plate and the arms that carry it.
        const iron=[232,74,22];
        solid(block(-.115,2.99,-.41,.115,3.12,-.375),iron,{fade:.25});
        solid([[-.17,3.03,-.17],[.17,3.03,-.17],[.17,3.052,-.17],[-.17,3.052,-.17],[-.1,3,-.375],[.1,3,-.375],[.1,3.052,-.375],[-.1,3.052,-.375]],iron,{fade:.25});
      }
      // A piece's corners in metres, and how far its shadow and its edges reach beyond them.
      const corners=(x,ys,zs)=>ys.flatMap(y=>zs.flatMap(z=>[P(-x,y,z),P(x,y,z)]));
      function piece(name,of,at,wide,paint,{near=false,below=0}={}) {
        const one=pieces.get(name)||{};
        pieces.set(name,one);
        Object.assign(one,{name,paint,now:at,wide,below,want:of+"|"+canvas.height});
        // Drawn for something else, or not drawn yet.
        const same=one.of===one.want;
        one.fit=!same ? null : at.every((p,i)=>p[0]===one.at[i][0]&&p[1]===one.at[i][1]) ? {m:[1,0,0,1,0,0],miss:0} : slant(one.at,at);
        one.miss=one.fit ? one.fit.miss : Infinity;
        one.close=near;
        one.away=!one.close && (Math.max(...at.map(p=>p[0]))+wide<0 || Math.min(...at.map(p=>p[0]))-wide>w);
        // What the edge of the screen cut off may have come into view.
        if(one.fit && one.cut) {
          const [A,B,C,D,E,F]=one.fit.m, x=one.x/scale, y=one.y/scale, X=x+one.w/scale, Y=y+one.h/scale;
          if(A*x+C*(C>0?Y:y)+E>0&&one.cut&1 || A*X+C*(C>0?y:Y)+E<w&&one.cut&2 || D*Y+B*(B>0?x:X)+F<h&&one.cut&4)one.miss=Infinity;
        }
        return one;
      }
      function take(one) {
        const xs=one.now.map(p=>p[0]), ys=one.now.map(p=>p[1]), spare=140;
        const x=Math.min(...xs)-one.wide, X=Math.max(...xs)+one.wide, y=Math.min(...ys)-24, Y=Math.max(...ys)+24+one.below;
        one.cut=(x<-spare?1:0)|(X>w+spare?2:0)|(Y>h+spare?4:0);
        one.x=Math.floor(Math.max(x,-spare)*scale);one.y=Math.floor(Math.max(y,-spare)*scale);
        one.w=Math.max(1,Math.ceil(Math.min(X,w+spare)*scale)-one.x);one.h=Math.max(1,Math.ceil(Math.min(Y,h+spare)*scale)-one.y);
        // Room for the largest it gets, at once: a new size is a new picture for the TV to make room for. Eight in half a second
        // held the walk to the second rack at 16 pictures a second (a real Ultra, receiver 219, Dec 30 2026).
        if(!one.canvas) {
          one.canvas=surface(1);
          const [wide,tall]=room[one.name]||room.rack;
          one.canvas.width=Math.ceil(wide*canvas.height/720/64)*64;one.canvas.height=Math.ceil(tall*canvas.height/720/64)*64;
        }
        for(const [side,n] of [["width",one.w],["height",one.h]])if(one.canvas[side]<n)one.canvas[side]=Math.ceil(n/64)*64;
        const was=g, pen=one.canvas.getContext("2d");
        pen.setTransform(1,0,0,1,0,0);pen.clearRect(0,0,one.w,one.h);
        begin(pen);pen.setTransform(scale,0,0,scale,-one.x,-one.y);one.paint();begin(was);
        Object.assign(one,{of:one.want,at:one.now,fit:{m:[1,0,0,1,0,0],miss:0},miss:0,old:false});
      }
      function put(one) {
        if(one.away)return;
        if(one.close){one.paint();return;}
        g.save();
        if(one.miss===0)g.setTransform(1,0,0,1,one.x,one.y);
        else {g.transform(...one.fit.m);g.translate(one.x/scale,one.y/scale);g.scale(1/scale,1/scale);}
        g.drawImage(one.canvas,0,0,one.w,one.h,0,0,one.w,one.h);
        g.restore();
      }
      // The clock's figures, which change ten times a second at the end.
      function digitsLit() {
        const text=reading(f.clock), high=.125, wide=.115, gap=.05, dots=text.includes(".")?1:0;
        const total=(text.length-dots)*(wide+gap)-gap+dots*gap;
        let x=-total/2;
        const lit=(draw)=>{for(const [r,color] of [[.05,"#ff2d1a38"],[.026,over||f.clock<=5?"#ff4b32":"#ffb234"]])draw(r*K,color);};
        // From the corners the top of the glass's frame stands in front of the figures, so they end where it begins.
        const [ax,ay]=P(-.915,3.97,-.41), [bx,by]=P(.915,3.97,-.41), long=Math.hypot(bx-ax,by-ay)||1, [ux,uy]=[(bx-ax)/long,(by-ay)/long], rim=.026*K;
        g.save();g.beginPath();
        for(const [along,up] of [[-900,rim],[900,rim],[900,900],[-900,900]])g.lineTo(ax+ux*along+uy*up,ay+uy*along-ux*up);
        g.clip();
        for(const ch of text){
          if(ch==="."){const p=P(x+gap*.1,4.175,-.553);lit((r,color)=>{g.fillStyle=color;g.beginPath();g.arc(p[0],p[1],r*.62,0,tau);g.fill();});x+=gap;continue;}
          for(const k of digits[+ch]){
            const [a,b,A,B]=segments[k];
            lit((r,color)=>line(P(x+a*wide,4.175+b*high,-.553),P(x+A*wide,4.175+B*high,-.553),color,r));
          }
          x+=wide+gap;
        }
        g.restore();
      }
      function rim(front) {
        const start=(front?0:Math.PI)-angle;
        for(const [y,width,color] of [[3.041,.043,"#6b1f0c"],[3.05,.032,"#f4490f"],[3.06,.011,"#ffb27a"]])
          path(ring(0,0,.232,y,start,Math.PI),null,color,Math.max(1,width*K),false);
      }
      const mesh=netMesh(f,angle);
      const projected=mesh.map(row=>row.map(([x,y,z])=>P(x*c+z*s,y,z*c-x*s)));
      function net(front) {
        // Split each diagonal by its current depth. Back strands disappear
        // behind the ball, and the near cords lie over the leather.
        g.beginPath();
        for(let j=1;j<mesh.length;j++)for(let i=0;i<12;i++){
          for(const k of [i,(i+(j%2?1:11))%12]){
            const mid=(mesh[j][i][2]+mesh[j-1][k][2])*.5;
            if((mid>=0)!==front)continue;
            const a=projected[j-1][k], b=projected[j][i];
            g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);
          }
        }
        const thick=(cord.heavy||1)*K/133;
        g.strokeStyle=cord.lit?cord.far+"55":front?"#39404799":"#33405466";g.lineWidth=(cord.lit?6:front?2.8:2.3)*thick;g.stroke();
        if(cord.links)g.setLineDash([3.4*thick,2.2*thick]);
        g.strokeStyle=front?cord.near:cord.far;g.lineWidth=(front?1.74:1.22)*thick;g.stroke();
        if(cord.links)g.setLineDash([]);
      }
      // A ball is lit from above, so it needs its shadow on the boards to look off them.
      function place([x,y,z],spin,alpha=1,skin=leatherOf()) {
        const wx=x*c+z*s, wz=z*c-x*s, [X,Y,k0]=P(wx,y,wz);
        return {x,y,z,
          shadow(){
            const [fx,fy,k]=P(wx,0,wz), up=Math.max(0,y-.12);
            if(fy<horizon+70 || k>640)return;
            g.save();g.globalAlpha=alpha*.46/(1+1.5*up);g.fillStyle="#140d08";g.beginPath();
            g.ellipse(fx,fy,k*(.115+.05*up),k*(.115+.05*up)*Math.min(.45,eye/Math.max(1,dist-z)*1.05),0,0,tau);
            g.fill();g.restore();
          },
          picture(){g.save();g.globalAlpha=alpha;ball(X,Y,k0*.12,spin,skin);g.restore();}};
      }
      const held=place(f.ball||[0,1.20,range+.01],f.spin||0,1,leatherOf(f.gold)), {x:bx,y:by,z:bz}=held;
      const down=([lx,ly,lz,left]=[],gold)=>left>0 && dist-lz>.6 ? place([lx,ly,lz],.31*lz+.4*lx,left,leatherOf(gold)) : null;
      // The ball before, and the one before that.
      const old=down(f.loose,f.looseGold), older=down(f.rolled,f.rolledGold);
      // In the net a ball is behind the near cords and in front of the far ones. The one before may still be on its way through.
      const within=b=>b.z<.23 && b.z>=-.23 && Math.abs(b.x)<.24 && b.y<3.17 && b.y>2.36;
      const inNet=within(held), through=!!old && within(old);
      const show=!f.hideBall;
      // A contest has its rack at every spot. This one's empties as it is shot, and the gold ball comes last.
      const metal=[186,196,204];
      function rack(k,balls) {
        const a=angles[k], C=Math.cos(a), S=Math.sin(a), side=k===4?-1:1;
        const reach=Math.min(1.42,center*.8/500), W=(x,y,z)=>[(side*reach+x)*C+z*S,y,z*C-(side*reach+x)*S];
        const from=6.67-.86, long=.98, depth=dist-(s*W(0,0,from)[0]+c*W(0,0,from)[2]);
        if(depth<.7)return;
        // Each tube is an edge, its metal and a glint. Tubes as thick as each other share a stroke, and a rack across the court
        // is so small that all of its tubes do: one by one, five racks cost a TV more than the rest of the hall.
        const groups=new Map(), far=depth>3.5;
        const tube=(p,q,r)=>{
          const A=P(...W(...p)),B=P(...W(...q)), key=far?0:r+"/"+p[2];
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push([A,B,r]);
        };
        const weld=()=>{for(const tubes of groups.values()) {
          const wide=tubes.reduce((sum,[A,,r])=>sum+r*A[2],0)/tubes.length;
          for(const [color,width,off] of [["#1a2029",wide+2,0],[shine(metal,.82),wide,0],["#ffffffb0",Math.max(1,wide*.26),.2]]) {
            g.beginPath();
            for(const [A,B,r] of tubes){g.moveTo(A[0]-r*A[2]*off,A[1]-r*A[2]*off);g.lineTo(B[0]-r*B[2]*off,B[1]-r*B[2]*off);}
            g.strokeStyle=color;g.lineWidth=width;g.stroke();
          }
        }};
        const [fx,fy,fk]=P(...W(0,0,from-long/2));
        g.fillStyle="#120d0a66";g.beginPath();g.ellipse(fx,fy,fk*.3,fk*.13,0,0,tau);g.fill();
        const rail=z=>.86+.1*(from-z)/long;
        for(const z of [from-long,from])for(const x of [-.17,.17]){tube([x,0,z],[x*.62,rail(z),z],.026);}
        tube([-.17,.14,from-long],[.17,.14,from-long],.02);tube([-.17,.14,from],[.17,.14,from],.02);
        for(const x of [-.105,.105])tube([x,rail(from-long),from-long],[x,rail(from),from],.024);
        weld();
        balls.map((gold,i)=>[gold,from-.13-.255*i]).reverse().forEach(([gold,z])=>{
          const p=P(...W(0,rail(z)+.075,z));
          ball(p[0],p[1],p[2]*.12,.31+.07*k,gold?"gold":leatherOf());
        });
      }
      const racks=f.rack?[0,1,2,3,4].filter(k=>k!==f.spot).map(k=>[k,k<f.spot?[]:[0,0,1]]):[];
      // Far ones first, so a near rack stands in front.
      racks.sort(([a],[b])=>Math.cos(angles[a]-angle)-Math.cos(angles[b]-angle));
      // The rack at this spot stands in front of a ball that bounces away, and otherwise with the rest.
      // Only a ball that goes wide of it can be behind it, so the rack mostly stays in the kept picture.
      const wide=b=>b && ((f.spot===4?-b.x:b.x)+.13)/(dist-b.z)>(Math.min(1.42,center*.8/500)-.25)/(dist-4.83);
      const aside=f.rack && !wide(old) && !wide(older);
      // The pieces from the back to the front.
      const stock=(k,balls)=>{
        const a=angles[k], C=Math.cos(a), S=Math.sin(a), side=(k===4?-1:1)*Math.min(1.42,center*.8/500), at=[];
        for(const x of [-.17,.17])for(const z of [4.83,5.81])for(const y of [0,1.1])at.push(P((side+x)*C+z*S,y,z*C-(side+x)*S));
        return piece("rack"+k,balls.join()+leatherOf(),at,.2*Math.max(...at.map(p=>p[2])),()=>rack(k,balls),
          // One beside the eye turns too fast to be moved: it would be drawn again in every picture.
          {near:at.some(p=>p[2]>350)});
      };
      const standing=[
        piece("stand","",[...corners(.5,[0],[-1.84,-3.4]),...corners(.4,[1.5],[-2.1,-3.2]),...corners(.15,[3.4],[-2.5]),...corners(.66,[3,3.88],[-.47])],1.5*P(0,0,-2.6)[2],stand,
          // The base shows in the boards too.
          {below:P(0,-.93,-2.1)[1]-P(0,0,-1.84)[1]+12}),
        piece("glass",over?"horn":"",[...corners(.93,[2.9,3.95],[-.41]),...corners(.33,[4.5],[-.64]),...corners(.17,[3.03],[-.17])],.2*K,glazing),
        ...racks.map(one=>stock(...one)),...(aside?[stock(f.spot,f.rack)]:[])], before=f.rack&&!aside?stock(f.spot,f.rack):null;
      // Drawn once and kept while the view stands still, which it does but for a raised ball and the walk. A page that slept may
      // have lost what it kept, so that is made again after a pause and every few seconds.
      const now=Date.now(), of=[canvas.width,canvas.height,angle,lift,range,wood,over,f.clock!==undefined,f.rack?[f.spot,f.rack,aside?1:0,leatherOf()]:""].join();
      const slept=now-lastAt>500, still=of===last&&!slept, all=[...standing,before].filter(one=>one&&!one.away&&!one.close);
      if(slept)for(const one of all)one.miss=Infinity;
      if(still&&now-keptAt>4000){keptAt=now;keptOf="";for(const one of all)one.old=true;}
      // Those that no longer fit at all are drawn now. Of the others one a picture: the one that fits worst, or in a view that
      // stands still each once more, for itself.
      const lost=all.filter(one=>one.miss>6), worst=all.reduce((a,b)=>b.miss>a.miss?b:a,all[0]);
      const redo=still ? all.find(one=>one.miss||one.old) : worst?.miss>1.5 && worst;
      for(const one of lost.length?lost:redo?[redo]:[])take(one);
      const exact=!all.some(one=>one.miss||one.old);
      if(!still || keptOf!==of && !exact)hall();
      else {
        if(keptOf!==of) {
          kept=kept||surface(1);
          if(kept.width!==canvas.width || kept.height!==canvas.height){kept.width=canvas.width;kept.height=canvas.height;}
          begin(kept.getContext("2d"));hall();begin(screen);keptOf=of;keptAt=now;
        }
        g.setTransform(1,0,0,1,0,0);g.drawImage(kept,0,0);begin(screen);
      }
      holding=!f.spin && of===last;
      last=of;lastAt=now;
      if(holding)prepare(f.rack ? f.gold ? ["gold",leatherOf()] : [leatherOf(),"gold"] : [leatherOf(f.gold)]);
      if(f.clock!==undefined)digitsLit();
      older?.shadow();old?.shadow();if(show && f.spin)held.shadow();
      if(older && older.z<0)older.picture();
      if(old && !through && old.z<0)old.picture();
      if(show && bz<-.23)held.picture();
      net(false);rim(false);if(through)old.picture();if(show && inNet)held.picture(); net(true);rim(true);
      if(older && older.z>=0)older.picture();
      if(old && !through && old.z>=0)old.picture();
      if(before)put(before);
      if(show && !inNet && bz>=-.23)held.picture();
    }
    return {draw};
  }
  root.BasketCourt={court,view,spots,angles,netMesh,looks};
})(typeof exports==="object" ? exports : window);
