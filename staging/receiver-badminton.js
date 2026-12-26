(function () {
  "use strict";

  // Badminton on the TV (testers only; docs/design/NEW_GAMES.md "The TV"): what is badminton's own of a new game's page
  // (receiver-game.js), drawn by receiver-badminton-core.js, the twin of iOS BadmintonPainter: the phone's words where it has
  // them (iOS BadmintonHUD): the score card top left with the last shot's word under it, the point's line top right, the
  // hint across the bottom; and the result. Its pictures are CastReceiver/badminton/.

  const CSS = `
._-corner { position: absolute; left: 40px; top: 32px; display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
._-corner ._-score { position: static; }
._-rows { gap: 9px; }
._-name { min-width: 128px; }
._-row b { min-width: 46px; text-align: right; font-size: 38px; line-height: 1; font-weight: 900; font-variant-numeric: tabular-nums; }
._-say { display: flex; align-items: stretch; gap: 14px; padding: 12px 22px 12px 17px; border-radius: 26px; color: var(--cream); background: rgba(var(--ink), .92); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.12);
  font-size: 27px; line-height: 1.2; font-weight: 900; }
._-say > i { flex: none; width: 5px; border-radius: 3px; background: currentColor; }
._-say[data-tone="1"] { color: var(--gold); }
._-say[data-tone="-1"] { color: #ff8c80; }
._-callout { opacity: 1; }
._-callout.going { opacity: 0; transition: opacity .25s linear; }
._-line { position: absolute; right: 40px; top: 32px; max-width: 600px; font-size: 36px; }
._-line small { display: block; margin-top: 3px; font-size: 23px; font-weight: 800; color: rgba(252,245,222,.84); }
._-hint { position: absolute; left: 50%; bottom: 30px; transform: translateX(-50%); padding: 13px 30px; border-radius: 40px; background: rgba(var(--ink), .92); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.12);
  font-size: 27px; line-height: 1.2; font-weight: 900; white-space: nowrap; }
._-result { background: radial-gradient(ellipse at 50% 42%, rgba(var(--ink), .82), rgba(8, 15, 26, .94)); }
._-stats { display: grid; grid-template-columns: repeat(4, 210px); gap: 14px; margin-top: 4px; }
._-stats div { padding: 15px 12px 13px; border-radius: 18px; background: rgba(252,245,222,.08); box-shadow: inset 0 0 0 1.5px rgba(252,245,222,.1); }
._-stats strong { display: block; font-size: 34px; line-height: 1.1; font-weight: 900; font-variant-numeric: tabular-nums; }
._-stats span { display: block; margin-top: 6px; font-size: 16px; line-height: 1.15; font-weight: 850; color: rgba(252,245,222,.72); }
._game[data-weak="1"] ._-callout.going { transition: none; }
`;
  const ROW = '<div class="_-row"><i class="_-turn"></i><span class="_-name"></span><b>0</b></div>';
  const SIDE = '<div class="_-side"><strong>0</strong><span></span></div>';
  const STAT = "<div><strong></strong><span></span></div>";

  function renderHUD(v, parts, { setText, show }) {
    v.rows.forEach((row, i) => {
      const node = parts.rows.children[i];
      node.classList.toggle("on", row.serving);
      setText(node.querySelector(".bd-name"), row.name); setText(node.querySelector("b"), row.points);
    });
    setText(parts["foot-name"], v.foot[0]); setText(parts.foot, v.foot[1]);
    const said = v.callout;
    if (said) { setText(parts["callout-text"], said.text); parts.callout.dataset.tone = said.good ? "1" : "0"; }
    parts.callout.classList.toggle("going", !!said && said.going);
    show(parts.callout, !!said);
    if (v.line) { setText(parts["line-text"], v.line); setText(parts["line-detail"], v.detail); show(parts["line-detail"], !!v.detail); parts.line.dataset.tone = String(v.tone); }
    show(parts.line, !!v.line);
    if (v.hint) setText(parts.hint, v.hint);
    show(parts.hint, !!v.hint);
  }

  function renderResult(r, parts, { setText, show }) {
    const sides = parts["result-sides"].querySelectorAll(".bd-side"), stats = parts["result-stats"].children;
    for (let i = 0; i < 2; i += 1) {
      const side = r.sides[i];
      show(sides[i], !!side);
      if (side) { sides[i].classList.toggle("won", side.won); setText(sides[i].querySelector("strong"), side.points); setText(sides[i].querySelector("span"), side.name); }
    }
    show(parts["result-dash"], r.sides.length === 2);
    setText(parts["result-line"], r.line); show(parts["result-line"], !!r.line);
    setText(parts["result-level"], r.foot[1] ? r.foot.join(" ") : "");
    for (let i = 0; i < 4; i += 1) { const one = r.stats[i]; show(stats[i], !!one); if (one) { setText(stats[i].querySelector("strong"), one.value); setText(stats[i].querySelector("span"), one.name); } }
  }

  window.RallycadeBadminton = window.RallycadeGame.define({
    name: "badminton", namespace: "urn:x-cast:com.slipspark.badminton", label: "RallyCade Badminton", global: "__rallycadeBadminton", prefix: "bd",
    core: window.RallycadeBadmintonCore, folder: "badminton/", still: "BadmintonCourt", people: ["far", "near"], css: CSS,
    hud: `<div class="_-corner"><div class="_-score" data-_="score"><div class="_-rows" data-_="rows">${ROW}${ROW}</div><div class="_-foot"><span data-_="foot-name"></span><b data-_="foot"></b></div></div>
      <div class="_-say _-callout" data-_="callout" hidden><i></i><span data-_="callout-text"></span></div></div>
    <div class="_-say _-line" data-_="line" hidden><i></i><div><span data-_="line-text"></span><small data-_="line-detail" hidden></small></div></div>
    <div class="_-hint" data-_="hint" hidden></div>`,
    result: `<div class="_-final" data-_="result-sides">${SIDE}<i class="_-dash" data-_="result-dash">–</i>${SIDE}</div>
    <p data-_="result-line"></p><span class="_-eyebrow" data-_="result-level"></span>
    <div class="_-stats" data-_="result-stats">${STAT}${STAT}${STAT}${STAT}</div>`,
    renderHUD, renderResult
  });
})();
