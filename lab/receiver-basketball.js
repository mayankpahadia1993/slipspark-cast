// The phone owns the ball, the clock and the score. Interpolate only two
// positions within the same shot. Never invent a release, point or court move.
// The words lie over the court in the other new games' cards (receiver-game.js), and
// say what the phone's own say (iOS BasketballHUD, Android BasketballHudLayer).
(function(root){
  "use strict";
  const game=root.RallycadeGameCore;
  if(!game||!root.RallycadeGame||!root.BasketCourt)return;
  const ready={eyebrow:"BASKETBALL",title:"Five spots. Three shots each.",detail:"Choose your controls on the phone."};
  const idle={spot:2,index:0,score:0};
  const each=3, spots=root.BasketCourt.spots, bearings=root.BasketCourt.angles;
  const words=v=>typeof v==="string"&&v.length<=60?v:"";
  const near=(v,n,limit)=>v===undefined||(Array.isArray(v)&&v.length===n&&v.every(q=>Number.isFinite(q)&&Math.abs(q)<limit));
  // The marks of the last picture, for the result's spots. The result itself carries only the score.
  let taken=[];
  function decodeFrame(message){
    const f=message.court;
    if(!f||!Number.isInteger(f.spot)||f.spot<0||f.spot>4||
      !Number.isInteger(f.index)||f.index<0||f.index>14||Math.floor(f.index/3)!==f.spot||
      !Number.isInteger(f.score)||f.score<0||f.score>15||!Array.isArray(f.ball)||f.ball.length!==3||
      !f.ball.every(v=>Number.isFinite(v)&&Math.abs(v)<30)||
      (f.cord!==undefined && (!Array.isArray(f.cord)||![1,3].includes(f.cord.length)||
        !f.cord.every(x=>Number.isFinite(x)&&Math.abs(x)<4)))||
      (f.hits && (!Array.isArray(f.hits)||f.hits.length>15))||
      !near(f.loose,4,30)||(f.angle!==undefined&&!(Number.isFinite(f.angle)&&Math.abs(f.angle)<1.6))||
      (f.message && (typeof f.message!=="string"||f.message.length>40)))return null;
    const frame=game.readFrame(message,()=>null);
    if(!frame)return null;
    taken=(f.hits||[]).map(v=>v===true);
    // Before `hint`, a phone put its instructions in `message` too, with no result beside them.
    const first=f.spot*each, told=words(f.message), judged=typeof f.good==="boolean", line=judged?told:"";
    return Object.assign(frame,{scene:{ops:[],court:f},h:{made:f.score,shot:f.index+1,spot:f.spot,
      marks:taken.slice(first,first+each),line,tone:line?(f.good?1:-1):0,
      hint:words(f.hint)||(judged?"":told),p:f.away?2:f.paused?1:0}});
  }
  function blend(a,b,u) {
    if(!b||!u||a.court.index!==b.court.index||a.court.paused||b.court.paused)return a;
    const from=a.court.cord, to=b.court.cord;
    const cord=from && to && from.length===to.length && from[0]<=to[0]?
      [from[0]+u*(to[0]-from[0]),...from.slice(1)]:from;
    const between=(p,q)=>p.map((v,i)=>v+(q[i]-v)*u);
    const drawn=Object.assign({},a.court,{ball:between(a.court.ball,b.court.ball),cord});
    if(a.court.loose&&b.court.loose)drawn.loose=between(a.court.loose,b.court.loose);
    for(const key of ["lift","spin"])if(Number.isFinite(a.court[key])&&Number.isFinite(b.court[key]))
      drawn[key]=a.court[key]+(b.court[key]-a.court[key])*u;
    // The walk round the arc. The last step of it arrives at the spot itself.
    if(a.court.angle!==undefined)drawn.angle=a.court.angle+((b.court.angle??bearings[b.court.spot])-a.court.angle)*u;
    return {ops:[],court:drawn};
  }
  const core=Object.assign({},game,{
    VERSION:1, LETTERS:"B", decodeFrame, brushes:()=>({}),
    files:()=>[{key:"arena",url:"arena.webp"}],
    emptyScene:()=>({ops:[],court:idle}),
    matchWords:()=>ready,readyView:(_,words,loading)=>loading?{eyebrow:"BASKETBALL",title:"Getting the court ready"}:ready,
    hudView(h){
      const v=h||{}, marks=v.marks||[], paused=v.p===1||v.p===2;
      return {made:v.made||0,shot:v.shot||1,spot:(spots[v.spot]||spots[0]).toUpperCase(),
        marks:Array.from({length:each},(_,i)=>marks[i]===undefined?"":marks[i]?"yes":"no"),
        line:paused?"":v.line||"",tone:v.tone||0,hint:paused?"":v.hint||"",
        pause:paused?(v.p===2?"Step back into view":"Paused"):null};
    },
    resultView(r){
      const score=(r&&r.score)||0, whole=taken.length===15&&taken.filter(Boolean).length===score;
      return {eyebrow:"BASKETS MADE",title:score+" / 15",won:score===15,
        spots:whole?spots.map((name,i)=>({name:i===2?"Top":name,made:taken.slice(i*each,(i+1)*each).filter(Boolean).length+"/"+each})):[]};
    },
    sceneAt:(playout,local,m)=>game.sceneAt(playout,local,m,blend),
    gameAfter:(current,message)=>game.gameAfter("basketball",current,message),
    paint(ctx,scene,w,h,pictures){
      const art=pictures.plate("arena");
      if(!art)return ["arena"];
      if(pictures.brushes.image!==art.image) {
        pictures.brushes.image=art.image;
        pictures.brushes.renderer=root.BasketCourt.court(ctx.canvas,art.image);
      }
      pictures.brushes.renderer.draw(scene.court);
      return [];
    }
  });
  const CSS=`
._-who { min-width: 150px; display: flex; flex-direction: column; gap: 6px; }
._-row b { min-width: 54px; margin-left: auto; text-align: right; font-size: 38px; line-height: 1; font-weight: 900; font-variant-numeric: tabular-nums; }
._-score { min-width: 292px; }
._-dots { display: flex; gap: 8px; height: 15px; }
._-dots i { position: relative; width: 15px; height: 15px; border-radius: 50%; box-shadow: inset 0 0 0 2.4px rgba(var(--ink), .35); }
._-dots i.yes { background: #1f8a5c; box-shadow: none; }
._-dots i.no { box-shadow: inset 0 0 0 2.4px rgba(var(--ink), .9); }
._-dots i.no::after { content: ""; position: absolute; left: 3px; right: 3px; top: 6.3px; height: 2.4px; background: rgba(var(--ink), .9); transform: rotate(-45deg); }
._-line { position: absolute; right: 40px; top: 32px; max-width: 600px; display: flex; align-items: stretch; gap: 14px; padding: 12px 22px 12px 17px; border-radius: 26px; color: var(--cream);
  background: rgba(var(--ink), .92); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.12); font-size: 36px; line-height: 1.2; font-weight: 900; }
._-line > i { flex: none; width: 5px; border-radius: 3px; background: currentColor; }
._-line[data-tone="1"] { color: var(--gold); }
._-line[data-tone="-1"] { color: #ff8c80; }
._-hint { position: absolute; left: 50%; bottom: 30px; transform: translateX(-50%); padding: 13px 30px; border-radius: 40px; background: rgba(var(--ink), .92); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.12);
  font-size: 27px; line-height: 1.2; font-weight: 900; white-space: nowrap; }
._-card h1 { font-variant-numeric: tabular-nums; }
._-result h1 { font-size: 124px; }
._-stats { display: grid; grid-template-columns: repeat(5, 168px); gap: 14px; margin-top: 4px; }
._-stats div { padding: 15px 12px 13px; border-radius: 18px; background: rgba(252,245,222,.08); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.1); }
._-stats strong { display: block; font-size: 34px; line-height: 1.1; font-weight: 900; font-variant-numeric: tabular-nums; }
._-stats span { display: block; margin-top: 6px; font-size: 16px; line-height: 1.15; font-weight: 850; color: rgba(252,245,222,.72); }
._game[data-weak="1"] ._-dots i:not(.yes) { border: 2px solid rgba(var(--ink), .5); box-sizing: border-box; }
`;
  function renderHUD(v,parts,{setText,show}){
    setText(parts.made,v.made);setText(parts.shot,v.shot);setText(parts.foot,v.spot);
    v.marks.forEach((mark,i)=>{parts.dots.children[i].className=mark;});
    if(v.line){setText(parts["line-text"],v.line);parts.line.dataset.tone=String(v.tone);}
    show(parts.line,!!v.line);
    if(v.hint)setText(parts.hint,v.hint);
    show(parts.hint,!!v.hint);
  }
  function renderResult(r,parts,{setText,show}){
    const cells=parts.stats.children;
    show(parts.stats,r.spots.length>0);
    r.spots.forEach((one,i)=>{setText(cells[i].querySelector("strong"),one.made);setText(cells[i].querySelector("span"),one.name);});
  }
  root.RallycadeBasketball=root.RallycadeGame.define({
    name:"basketball",namespace:"urn:x-cast:com.slipspark.basketball",label:"RallyCade Basketball",
    global:"__rallycadeBasketball",prefix:"bk",core,folder:"basketball/",still:"arena",people:[],
    css:CSS,
    hud:`<div class="_-score"><div class="_-rows">
        <div class="_-row"><div class="_-who"><span class="_-name">MADE</span><div class="_-dots" data-_="dots"><i></i><i></i><i></i></div></div><b data-_="made">0</b></div>
        <div class="_-row"><div class="_-who"><span class="_-name">SHOT</span></div><b data-_="shot">1</b></div>
      </div><div class="_-foot"><span>SPOT</span><b data-_="foot"></b></div></div>
      <div class="_-line" data-_="line" hidden><i></i><span data-_="line-text"></span></div>
      <div class="_-hint" data-_="hint" hidden></div>`,
    result:`<div class="_-stats" data-_="stats" hidden>${"<div><strong></strong><span></span></div>".repeat(5)}</div>`,
    renderHUD,renderResult
  });
})(window);
