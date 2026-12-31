// The phone owns the ball, the clock and the score. Interpolate only two
// positions within the same shot. Never invent a release, point or court move.
// The words lie over the court in the other new games' cards (receiver-game.js), and
// say what the phone's own say (iOS BasketballHUD, Android BasketballHudLayer).
(function(root){
  "use strict";
  const game=root.RallycadeGameCore;
  if(!game||!root.RallycadeGame||!root.BasketCourt)return;
  const ready={eyebrow:"BASKETBALL",title:"Ready to shoot?",detail:"Choose your game on the phone."};
  const idle={spot:2,index:0,score:0};
  const each=3, spots=root.BasketCourt.spots, bearings=root.BasketCourt.angles;
  const words=v=>typeof v==="string"&&v.length<=60?v:"";
  const near=(v,n,limit)=>v===undefined||(Array.isArray(v)&&v.length===n&&v.every(q=>Number.isFinite(q)&&Math.abs(q)<limit));
  // The games a phone may be playing (docs/design/BASKETBALL_MODES.md). None is a round of Practice.
  const games={contest:{name:"CONTEST",shots:15,points:35},buzzer:{name:"BUZZER BEATER",shots:3,points:3},horse:{name:"H-O-R-S-E",shots:81,points:0}};
  const word="HORSE", calls={swish:"Swish only",glass:"Off the glass"};
  const whole=(v,low,high)=>Number.isInteger(v)&&v>=low&&v<=high;
  const id=v=>typeof v==="string"&&/^[a-z]{1,16}$/.test(v);
  function decodeGame(f){
    const g=Object.prototype.hasOwnProperty.call(games,f.mode)?games[f.mode]:null;
    if(!g||!whole(f.spot,0,4)||!whole(f.index,0,g.shots-1)||!whole(f.score,0,g.shots)||!whole(f.points,0,g.points)||
      (f.clock!==undefined&&!(Number.isFinite(f.clock)&&f.clock>=0&&f.clock<=60))||
      (f.mode==="buzzer"&&!(whole(f.us,0,199)&&whole(f.them,0,199)))||
      (f.range!==undefined&&!(Number.isFinite(f.range)&&f.range>=3&&f.range<=12))||
      (f.rack!==undefined&&!(Array.isArray(f.rack)&&f.rack.length<=3&&f.rack.every(v=>v===0||v===1)))||
      (f.look!==undefined&&!(f.look&&typeof f.look==="object"&&Object.values(f.look).every(id))))return false;
    if(f.mode!=="horse")return true;
    const h=f.horse;
    return !!h&&Array.isArray(h.letters)&&h.letters.length===2&&h.letters.every(n=>whole(n,0,5))&&whole(h.seat,0,1)&&
      whole(h.shooter,0,1)&&typeof h.matching==="boolean"&&(h.together===undefined||typeof h.together==="boolean")&&(h.rival===undefined||typeof h.rival==="boolean");
  }
  // The marks of the last picture, for the result's spots. The result itself carries only the score.
  let taken=[], final=null;
  function decodeFrame(message){
    const f=message.court;
    const played=!!f&&f.mode!==undefined;
    if(!f||(played?!decodeGame(f):!Number.isInteger(f.spot)||f.spot<0||f.spot>4||
      !Number.isInteger(f.index)||f.index<0||f.index>14||Math.floor(f.index/3)!==f.spot||
      !Number.isInteger(f.score)||f.score<0||f.score>15)||!Array.isArray(f.ball)||f.ball.length!==3||
      !f.ball.every(v=>Number.isFinite(v)&&Math.abs(v)<30)||
      (f.cord!==undefined && (!Array.isArray(f.cord)||![1,3].includes(f.cord.length)||
        !f.cord.every(x=>Number.isFinite(x)&&Math.abs(x)<4)))||
      (f.hits && (!Array.isArray(f.hits)||f.hits.length>(played?81:15)))||
      !near(f.loose,4,30)||!near(f.rolled,4,30)||(f.angle!==undefined&&!(Number.isFinite(f.angle)&&Math.abs(f.angle)<1.6))||
      (f.message && (typeof f.message!=="string"||f.message.length>40)))return null;
    const frame=game.readFrame(message,()=>null);
    if(!frame)return null;
    taken=(f.hits||[]).map(v=>v===true);
    final=played?{mode:f.mode,points:f.points,score:f.score,clock:f.clock,horse:f.horse}:null;
    // Before `hint`, a phone put its instructions in `message` too, with no result beside them.
    const first=f.spot*each, told=words(f.message), judged=typeof f.good==="boolean", line=judged?told:"";
    return Object.assign(frame,{scene:{ops:[],court:f},h:{made:f.score,shot:f.index+1,spot:f.spot,
      marks:taken.slice(first,first+each),line,tone:line?(f.good?1:-1):0,
      hint:words(f.hint)||(judged?"":told),p:f.away?2:f.paused?1:0,
      ...(played?{game:f.mode,points:f.points,clock:f.clock,gold:f.gold===true,warm:f.warm===true,place:words(f.place),us:f.us,them:f.them,horse:f.horse}:{})}});
  }
  // No ball moves this far between two pictures. It is the next one, in the hands, while the one before is still falling.
  const another=(p,q)=>Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1])+Math.abs(p[2]-q[2])>2;
  function blend(a,b,u) {
    if(!b||!u||a.court.index!==b.court.index||a.court.paused||b.court.paused||another(a.court.ball,b.court.ball))return a;
    const from=a.court.cord, to=b.court.cord;
    const cord=from && to && from.length===to.length && from[0]<=to[0]?
      [from[0]+u*(to[0]-from[0]),...from.slice(1)]:from;
    const between=(p,q)=>p.map((v,i)=>v+(q[i]-v)*u);
    const drawn=Object.assign({},a.court,{ball:between(a.court.ball,b.court.ball),cord});
    for(const key of ["loose","rolled"])if(a.court[key]&&b.court[key])drawn[key]=between(a.court[key],b.court[key]);
    for(const key of ["lift","spin"])if(Number.isFinite(a.court[key])&&Number.isFinite(b.court[key]))
      drawn[key]=a.court[key]+(b.court[key]-a.court[key])*u;
    // The walk round the arc. The last step of it arrives at the spot itself.
    if(a.court.range!==undefined||b.court.range!==undefined){
      const from=a.court.range??6.67;drawn.range=from+((b.court.range??6.67)-from)*u;
    }
    if(a.court.angle!==undefined)drawn.angle=a.court.angle+((b.court.angle??bearings[b.court.spot])-a.court.angle)*u;
    return {ops:[],court:drawn};
  }
  // The contest can end before every ball is shot: only the spots that were reached are shown.
  const perSpot=()=>spots.slice(0,Math.ceil(taken.length/each)).map((name,i)=>({name:i===2?"Top":name,
    made:taken.slice(i*each,(i+1)*each).filter(Boolean).length+"/"+taken.slice(i*each,(i+1)*each).length}));
  const seconds=c=>c===undefined?"":c>=10?String(Math.ceil(c)):c.toFixed(1);
  // Two rows and a foot, as every other round has. What they count depends on the game.
  function gameView(v,marks,paused){
    const view={game:v.game,line:paused?"":v.line||"",tone:v.tone||0,hint:paused?"":v.hint||"",
      pause:paused?(v.p===2?"Step back into view":"Paused"):null,clock:seconds(v.clock),hurry:v.clock!==undefined&&v.clock<=5,
      marks:["","",""],dots:false,foot:(v.place||"").toUpperCase(),footName:"SPOT"};
    if(v.game==="contest")return Object.assign(view,{dots:true,
      marks:view.marks.map((_,i)=>marks[i]===undefined?(i===2?"gold":""):marks[i]?(i===2?"yes gold":"yes"):"no"),
      rows:[["POINTS",String(v.points)],[v.gold?"GOLD BALL":"SHOT",String(v.shot)]]});
    if(v.game==="buzzer")return Object.assign(view,{rows:[["HOME",String(v.us)],["AWAY",String(v.them)]],footName:v.warm?"WARM-UP":"SPOT"});
    const {letters,seat,shooter,matching,call,together,rival}=v.horse, given=n=>word.slice(0,n).split("").join("·")||"–";
    // Two at one phone go by number, and the computer by its own name.
    const [first,second]=together?["PLAYER 1","PLAYER 2"]:["YOU",rival?"COMPUTER":"FRIEND"];
    return Object.assign(view,{turn:shooter,rows:[[first,given(letters[seat])],[second,given(letters[1-seat])]],
      footName:matching?"MATCH IT":"SHOT",foot:view.foot+(calls[call]?" · "+calls[call].toUpperCase():"")});
  }
  const core=Object.assign({},game,{
    VERSION:1, LETTERS:"B", decodeFrame, brushes:()=>({}),
    files:()=>[{key:"arena",url:"arena.webp"}],
    emptyScene:()=>({ops:[],court:idle}),
    matchWords:()=>ready,readyView:(_,words,loading)=>loading?{eyebrow:"BASKETBALL",title:"Getting the court ready"}:ready,
    hudView(h){
      const v=h||{}, marks=v.marks||[], paused=v.p===1||v.p===2;
      if(v.game)return gameView(v,marks,paused);
      return {made:v.made||0,shot:v.shot||1,spot:(spots[v.spot]||spots[0]).toUpperCase(),
        marks:Array.from({length:each},(_,i)=>marks[i]===undefined?"":marks[i]?"yes":"no"),
        line:paused?"":v.line||"",tone:v.tone||0,hint:paused?"":v.hint||"",
        pause:paused?(v.p===2?"Step back into view":"Paused"):null};
    },
    resultView(r){
      if(final){
        const {mode,points,score,horse}=final;
        if(mode==="contest")return {eyebrow:"THREE-POINT CONTEST",title:points+(points===1?" point":" points"),won:score===games.contest.shots,spots:perSpot()};
        if(mode==="buzzer")return {eyebrow:"BUZZER BEATER",title:points?"It counts!":"No good",won:points>0,spots:[]};
        const mine=horse.letters[horse.seat], theirs=horse.letters[1-horse.seat];
        const names=horse.together?["Player 1 wins","Player 2 wins"]:["You win",horse.rival?"Computer wins":"Your friend wins"];
        return {eyebrow:"H-O-R-S-E",title:mine===theirs?"All square":names[mine<theirs?0:1],won:horse.together?mine!==theirs:mine<theirs,spots:[]};
      }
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
._-dots i.gold { box-shadow: inset 0 0 0 2.4px #b57a10; background: rgba(246,196,69,.35); }
._-dots i.yes.gold { background: #d9940f; box-shadow: none; }
._-score[data-turn="0"] ._-row:first-child ._-name, ._-score[data-turn="1"] ._-row:last-child ._-name { color: #14694a; }
._-clock { position: absolute; left: 348px; top: 32px; min-width: 150px; padding: 6px 26px 8px; border-radius: 22px; text-align: center; color: var(--cream);
  background: rgba(var(--ink), .92); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.12); font-size: 66px; line-height: 1.05; font-weight: 900; font-variant-numeric: tabular-nums; }
._-clock[data-hurry="1"] { color: #ff8c80; }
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
    const rows=v.rows||[["MADE",v.made],["SHOT",v.shot]];
    setText(parts.first,rows[0][0]);setText(parts.second,rows[1][0]);
    setText(parts.spot,v.footName||"SPOT");show(parts.dots,v.dots!==false);
    parts.score.dataset.turn=v.turn===undefined?"":String(v.turn);
    show(parts.clock,!!v.clock);
    if(v.clock){setText(parts.clock,v.clock);parts.clock.dataset.hurry=v.hurry?"1":"0";}
    if(v.rows)v=Object.assign({},v,{made:rows[0][1],shot:rows[1][1],spot:v.foot});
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
    for(let i=0;i<cells.length;i++)show(cells[i],i<r.spots.length);
    r.spots.forEach((one,i)=>{setText(cells[i].querySelector("strong"),one.made);setText(cells[i].querySelector("span"),one.name);});
  }
  root.RallycadeBasketball=root.RallycadeGame.define({
    name:"basketball",namespace:"urn:x-cast:com.slipspark.basketball",label:"RallyCade Basketball",
    global:"__rallycadeBasketball",prefix:"bk",core,folder:"basketball/",still:"arena",people:[],
    css:CSS,
    hud:`<div class="_-clock" data-_="clock" hidden></div><div class="_-score" data-_="score"><div class="_-rows">
        <div class="_-row"><div class="_-who"><span class="_-name" data-_="first">MADE</span><div class="_-dots" data-_="dots"><i></i><i></i><i></i></div></div><b data-_="made">0</b></div>
        <div class="_-row"><div class="_-who"><span class="_-name" data-_="second">SHOT</span></div><b data-_="shot">1</b></div>
      </div><div class="_-foot"><span data-_="spot">SPOT</span><b data-_="foot"></b></div></div>
      <div class="_-line" data-_="line" hidden><i></i><span data-_="line-text"></span></div>
      <div class="_-hint" data-_="hint" hidden></div>`,
    result:`<div class="_-stats" data-_="stats" hidden>${"<div><strong></strong><span></span></div>".repeat(5)}</div>`,
    renderHUD,renderResult
  });
})(window);
