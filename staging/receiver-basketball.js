// The phone owns the ball, the clock and the score. Interpolate only two
// positions within the same shot. Never invent a release, point or court move.
(function(root){
  "use strict";
  const game=root.RallycadeGameCore;
  if(!game||!root.RallycadeGame||!root.BasketCourt)return;
  const ready={eyebrow:"BASKETBALL",title:"Five spots. Three shots each.",detail:"Choose your controls on the phone."};
  const idle={spot:2,index:0,score:0,noHUD:true};
  function decodeFrame(message){
    const f=message.court;
    if(!f||!Number.isInteger(f.spot)||f.spot<0||f.spot>4||
      !Number.isInteger(f.index)||f.index<0||f.index>14||Math.floor(f.index/3)!==f.spot||
      !Number.isInteger(f.score)||f.score<0||f.score>15||!Array.isArray(f.ball)||f.ball.length!==3||
      !f.ball.every(v=>Number.isFinite(v)&&Math.abs(v)<30)||
      (f.cord!==undefined && (!Array.isArray(f.cord)||![1,3].includes(f.cord.length)||
        !f.cord.every(x=>Number.isFinite(x)&&Math.abs(x)<4)))||
      (f.hits && (!Array.isArray(f.hits)||f.hits.length>15))||
      (f.message && (typeof f.message!=="string"||f.message.length>40)))return null;
    const frame=game.readFrame(message,()=>null);
    return frame&&Object.assign(frame,{scene:{ops:[],court:f}});
  }
  function blend(a,b,u) {
    if(!b||!u||a.court.index!==b.court.index||a.court.paused||b.court.paused)return a;
    const from=a.court.cord, to=b.court.cord;
    const cord=from && to && from.length===to.length && from[0]<=to[0]?
      [from[0]+u*(to[0]-from[0]),...from.slice(1)]:from;
    const ball=a.court.ball.map((v,i)=>v+(b.court.ball[i]-v)*u);
    return {ops:[],court:Object.assign({},a.court,{ball,cord})};
  }
  const core=Object.assign({},game,{
    VERSION:1, LETTERS:"B", decodeFrame, brushes:()=>({}),
    files:()=>[{key:"arena",url:"arena.webp"}],
    emptyScene:()=>({ops:[],court:idle}),
    matchWords:()=>ready,readyView:(_,words,loading)=>loading?{eyebrow:"BASKETBALL",title:"Getting the court ready"}:ready,
    hudView:()=>({pause:null}),
    resultView:r=>({eyebrow:"BASKETS MADE",title:String((r&&r.score)||0)+" / 15",won:r&&r.score===15}),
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
  root.RallycadeBasketball=root.RallycadeGame.define({
    name:"basketball",namespace:"urn:x-cast:com.slipspark.basketball",label:"RallyCade Basketball",
    global:"__rallycadeBasketball",prefix:"bk",core,folder:"basketball/",still:"arena",people:[],
    css:"",hud:"",result:"",renderHUD(){},renderResult(){}
  });
})(window);
