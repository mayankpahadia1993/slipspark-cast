(function () {
  "use strict";

  const NAMESPACE = "urn:x-cast:com.slipspark.game";
  // How long a disconnected phone's stadium stays on screen.
  const SCENE_GRACE_MS = 20000;
  const core = window.SlipSparkReceiverCore;
  const app = document.getElementById("app");
  const screens = {
    ready: document.getElementById("ready-screen"),
    positioning: document.getElementById("positioning-screen"),
    // Play has no HTML board (Oct 18 2026): cricket is the stadium, and
    // until its first frame (or on a phone that can't draw it) the holding
    // screen.
    cricket: document.getElementById("holding-screen"),
    result: document.getElementById("result-screen"),
    cricketDuelHandoff: document.getElementById("duel-handoff-screen"),
    cricketDuelResult: document.getElementById("duel-result-screen"),
    timingCheck: document.getElementById("timing-check-screen")
  };

  function element(id) { return document.getElementById(id); }
  function write(node, value) {
    const words = value == null ? "" : String(value);
    if (node.textContent !== words) node.textContent = words;
  }
  function text(id, value) { write(element(id), value); }
  function setVisible(target, visible) { if (target.hidden !== !visible) target.hidden = !visible; }
  // A line under a result or a break as the phone words it: its default only
  // when it sends none (an older phone), nothing at all when it sends ""
  // (a raised hand does nothing there; receiver 107).
  function tvLine(id, value, fallback) {
    const line = core.tvLine(value, fallback);
    text(id, line);
    element(id).hidden = !line;
  }

  // The hold (index.html `.hold`): its words, and once both hands are up a
  // ring that fills while they stay up. No words when `label` is empty.
  const RING = 276.5;
  function renderHold(container, progress, label) {
    const value = Math.max(0, Math.min(1, Number(progress) || 0));
    container.classList.toggle("is-holding", value > 0);
    container.querySelector(".hold-fill").style.strokeDashoffset = String(RING * (1 - value));
    const words = container.querySelector(".hold-label");
    write(words, label);
    setVisible(words, !!label);
  }
  window.RallycadeHold = renderHold;

  // Games supply the words and decide when to dismiss. No assets, game
  // state or progress estimates belong to the cover itself. Its one timer
  // changes the tip (receiver-tips.js) while the TV only loads.
  // A late go or disconnect from the previous sport must not dismiss the new one.
  let loadingOwner = null;
  const GETTING_READY = "Getting the TV ready";
  let tipOwner = null, tipClock = 0, tipFrom = 0, tipTimer = null;
  function showTip() {
    const tips = window.RallycadeTips, elapsed = performance.now() - tipFrom;
    // The offline TV apps leave the game's sound on the phone; a Chromecast does with a phone that keeps it.
    const tip = tips && tips.pick(tipOwner, true, tipClock, elapsed, !!(window.__rallycadeSound && window.__rallycadeSound.plays(tipOwner)));
    text("loading-tip-label", tip ? tips.LABELS[tip.kind] : "");
    text("loading-tip-text", tip ? tip.text : "");
    if (tip) tipTimer = setTimeout(showTip, tips.SECONDS * 1000 - elapsed % (tips.SECONDS * 1000));
  }
  // A dismissed cover keeps its last line: the frame that reveals play has nothing to repaint for it.
  function stopTips() { clearTimeout(tipTimer); tipTimer = null; }
  window.RallycadeLoading = (title, detail, owner = "cricket") => {
    if (!title && loadingOwner !== owner) return;
    const began = !!title && title === GETTING_READY && tipOwner !== owner;
    loadingOwner = title ? owner : null;
    const cover = element("rally-loading");
    if (!cover) return;
    if (title) {
      const heading = element("loading-title"), line = element("loading-detail");
      if (heading.textContent !== title) heading.textContent = title;
      if (line.textContent !== (detail || "")) line.textContent = detail || "";
      line.hidden = !detail;
    }
    if (cover.hidden !== !title) {
      cover.hidden = !title;
      // The Cast opener can retain its layout just outside the viewport.
      cover.setAttribute("aria-hidden", title ? "false" : "true");
    }
    if (title !== GETTING_READY) {
      stopTips();
      tipOwner = null;
      if (title) { text("loading-tip-label", ""); text("loading-tip-text", ""); }
    } else if (began) {
      stopTips();
      tipOwner = owner;
      tipClock = Date.now();
      tipFrom = performance.now();
      showTip();
    }
  };

  // The game has its pictures and starts to rehearse or time its drawing. The line on the screen stays, and nothing
  // under the cover repaints from here on: a tip never costs the first ball a frame.
  window.RallycadeLoading.still = (owner) => { if (tipOwner === owner) stopTips(); };

  window.RallycadeLoading.wait = (owner, waiting) => {
    window.RallycadeLoading(waiting ? GETTING_READY : "", "Allow up to a minute. Play starts automatically.", owner);
  };

  // Build 153: a chase's target is a surprise until the crease, and even
  // there it lands a beat after the line ("… · ? TO WIN" → "… · 24 TO WIN"),
  // as on the phone (TargetRevealText).
  let eyebrowShown = null, eyebrowReveal = null;
  function renderEyebrow(line) {
    if (line === eyebrowShown) return;
    eyebrowShown = line;
    clearTimeout(eyebrowReveal);
    const hidden = core.hideTarget(line);
    text("positioning-eyebrow", hidden || line);
    if (hidden) eyebrowReveal = setTimeout(() => text("positioning-eyebrow", line), core.TARGET_REVEAL_MS);
  }

  // Setup: the phone's words and its hold ring. Never the batter's skeleton.
  function renderPositioning(positioning) {
    renderEyebrow(positioning.eyebrow || "FIND YOUR CREASE");
    text("positioning-title", positioning.title || positioning.instruction);
    text("positioning-detail", positioning.detail || "");
    setVisible(element("positioning-detail"), !!positioning.detail);
    text("positioning-hand", positioning.hand || "");
    setVisible(element("positioning-hand"), !!positioning.hand);
    const hold = element("positioning-hold");
    setVisible(hold, positioning.canHold);
    if (positioning.canHold) renderHold(hold, positioning.progress, positioning.holdLabel || "Raise both hands to play");
  }

  // The holding screen: play is on but the stadium isn't up (its first
  // frame not yet drawn, as each innings starts, the phone reconnecting, or
  // a phone too old to send one). The score as it stands and, since
  // receiver 72 (Oct 24 2026), the level the innings plays at, as the HUD
  // says it in every game ("BOWLING · Easy", a friend's match's "LEVEL ·
  // Medium"; none from a phone that sends none). Never a call to watch a
  // ball it can't show.
  const PLAY_SCREENS = new Set(["cricket"]);
  function holdingWords(state, reconnecting, drawsStadium) {
    const cricket = state.cricket || {};
    const balls = Number(cricket.totalBalls) || 0;
    const ball = balls ? "BALL " + Math.min((Number(cricket.ballsFaced) || 0) + 1, balls) + " OF " + balls : "";
    const score = [cricket.runs != null ? cricket.runs + "/" + (cricket.wicketsLost || 0) : "", ball].filter(Boolean).join(" · ");
    const level = core.levelLine(core.normalizeLevel(cricket.level));
    // A phone that never said hello on the stadium's channel (older than
    // build 121, 2026's App Store builds all draw it): play stays on it.
    if (!drawsStadium && !reconnecting) {
      return { status: "ON YOUR PHONE", title: "Your innings is<br>on your phone", detail: "Update RallyCade to see the stadium on your TV.", score, level };
    }
    return reconnecting
      ? { status: "RECONNECTING", title: "Reconnecting to<br>your phone", detail: "The innings carries on on your phone.", score, level }
      : { status: "STADIUM LOADING", title: "Your stadium<br>is on its way", detail: "Keep playing on your phone.", score, level };
  }
  let holdingShown = "";
  function renderHolding(state, reconnecting) {
    const words = holdingWords(state, reconnecting, stadiumPhone);
    // Game states come 10–30 a second: the page is written only when its words change.
    const key = JSON.stringify(words);
    if (key === holdingShown) return;
    holdingShown = key;
    text("holding-status", words.status);
    element("holding-title").innerHTML = words.title;
    text("holding-detail", words.detail);
    text("holding-score", words.score);
    element("holding-score").hidden = !words.score;
    text("holding-level", words.level);
    element("holding-level").hidden = !words.level;
  }
  window.RallycadeHoldingWords = holdingWords;

  function renderResult(result) {
    text("result-mode", result.mode);
    const headline = result.headline.toUpperCase();
    text("result-headline", headline);
    // Sized by its length (build 153): one line if it can, two at most.
    const size = core.resultHeadlineSize(headline, window.innerWidth || 1280);
    element("result-headline").style.fontSize = size.fontPx + "px";
    text("result-score", result.scoreText || result.score.toLocaleString("en-US"));
    text("result-caption", result.caption);
    // Build 123 phones send the innings' own score and words ("97/1",
    // "Raise both hands to bat again"); older ones only the number.
    // Receiver 107 (Nov 22 2026): an empty hint from the phone is no line at
    // all, never the raise-hand default (core.tvLine).
    tvLine("result-hint", result.hint, core.RESULT_HINT);
    // Receiver 66: a cup's next match in a card of its own, in place of the
    // reward's small last line (TestFlight 211).
    const next = element("result-next");
    next.hidden = !result.nextMatch;
    if (result.nextMatch) {
      text("result-next-eyebrow", result.nextMatch.eyebrow);
      text("result-next-title", result.nextMatch.title);
    }
    const reward = element("result-reward");
    reward.hidden = !result.reward;
    if (result.reward) {
      text("result-reward-title", result.reward.title);
      text("result-reward-xp", `+${result.reward.xp.toLocaleString("en-US")} XP`);
      text("result-reward-coins", `+${result.reward.coins.toLocaleString("en-US")} coins`);
      text("result-reward-detail", result.reward.detail);
      element("result-reward-detail").hidden = !!result.nextMatch;
      const level = element("result-reward-level");
      level.hidden = !result.reward.levelUp;
      text("result-reward-level", result.reward.levelUp);
      element("result-reward-milestones").replaceChildren(...(result.reward.milestones || []).map((line) => {
        const item = document.createElement("li");
        item.textContent = line;
        return item;
      }));
    }
    const host = element("result-stats");
    host.replaceChildren(...result.stats.map((stat) => {
      const card = document.createElement("div");
      card.className = "result-stat";
      const value = document.createElement("strong");
      value.textContent = stat.value;
      const label = document.createElement("span");
      label.textContent = stat.label;
      card.append(value, label);
      return card;
    }));
  }

  function renderDuelHandoff(handoff) {
    // Play a friend names who bats next and says where the chase goes.
    text("duel-handoff-title", handoff.title || "PLAYER 2 — YOUR CHASE");
    text("duel-target", handoff.target.toLocaleString("en-US"));
    text("duel-rules", handoff.rules || `${handoff.balls} BALLS · ${handoff.wickets} WICKETS · SAME DELIVERIES`);
    tvLine("duel-handoff-note", handoff.note, core.HANDOFF_NOTE);
  }

  function renderDuelResult(result) {
    text("duel-result-eyebrow", result.eyebrow || "CHASE DUEL");
    text("duel-result-first-name", result.firstName || "PLAYER 1");
    text("duel-result-second-name", result.secondName || "PLAYER 2");
    tvLine("duel-result-note", result.note, core.DUEL_RESULT_NOTE);
    // Full Match sends the winning margin both in the headline and by itself. A duel can
    // send a winner's name as its headline and supply the actual outcome in the margin.
    let headline = result.headline;
    let detail = result.margin;
    if (headline.toLowerCase().endsWith(detail.toLowerCase())) {
      const spare = headline.match(/\s*\(([^()]+)\)\s*$/);
      detail = spare ? spare[1] : "";
      if (spare) headline = headline.slice(0, spare.index);
    }
    text("duel-result-headline", headline);
    text("duel-result-margin", detail);
    element("duel-result-margin").hidden = !detail;
    text("duel-result-first-score", result.firstRuns.toLocaleString("en-US") + "/" + result.firstWickets);
    text("duel-result-second-score", result.secondRuns.toLocaleString("en-US") + "/" + result.secondWickets);
    element("duel-result-first").classList.toggle("is-winner", result.winner === "first");
    element("duel-result-second").classList.toggle("is-winner", result.winner === "second");
  }

  const VERDICT_WORDS = {
    early: ["Early", "far"], littleEarly: ["Bit early", "little"], perfect: ["Perfect", "perfect"],
    littleLate: ["Bit late", "little"], late: ["Late", "far"], noSwing: ["No swing", "none"]
  };

  function renderTimingCheck(check) {
    text("timing-headline", check.headline);
    text("timing-detail", check.detail || "");
    element("timing-detail").hidden = !check.detail;
    element("timing-balls").replaceChildren(...check.verdicts.map((verdict, index) => {
      const [word, kind] = VERDICT_WORDS[verdict] || VERDICT_WORDS.noSwing;
      const chip = document.createElement("span");
      chip.className = `timing-chip verdict-${kind}`;
      const number = document.createElement("b");
      number.textContent = String(index + 1);
      chip.append(number, document.createTextNode(word));
      return chip;
    }));
    element("timing-lines").replaceChildren(...check.lines.map((line) => {
      const item = document.createElement("li");
      item.textContent = line;
      return item;
    }));
    tvLine("timing-note", check.note, core.TIMING_NOTE);
  }

  // Build 154: a result is the phone's own scorecard picture when the phone
  // sends one (receiver-card-core.js); this page's result screens stay
  // underneath for older phones and as the fallback.
  const cardCore = window.RallycadeCardCore;
  // The setup's ring (index.html `#card-ring`): the phone's StadiumHoldRing,
  // a circle with its stroke a tenth of its size, filling clockwise from
  // the top.
  const SETUP_RING = 2 * Math.PI * 50;
  function renderRing(ring, place, progress) {
    ring.style.left = place.left + "px";
    ring.style.top = place.top + "px";
    ring.style.width = ring.style.height = place.size + "px";
    const value = Math.max(0, Math.min(1, Number(progress) || 0));
    ring.querySelector(".card-ring-fill").style.strokeDashoffset = String(SETUP_RING * (1 - value));
  }
  // Messages to the phone on the scene channel, once one has said hello.
  let sendScene = () => {};
  const cardView = cardCore && cardCore.createCardView({
    root: element("card"), image: element("card-image"), hold: element("card-hold"), body: document.body,
    ring: element("card-ring"), renderRing, view: () => ({ width: window.innerWidth, height: window.innerHeight }),
    renderHold, now: () => performance.now(),
    setTimer: (callback, ms) => setTimeout(callback, ms), clearTimer: (id) => clearTimeout(id),
    // Receiver 60: the picture's own base64 text as its address; the browser
    // turns it into bytes as it loads it. A script loop did that before, and
    // a Chromecast Ultra spent 40-140 ms on it a picture (a sharp 1920 x 1080
    // one, the first few of a cast) before the picture could show.
    toUrl(data) {
      return "data:image/jpeg;base64," + data;
    },
    revoke(url) { if (url && url.indexOf("blob:") === 0) URL.revokeObjectURL(url); },
    // A phone that draws the stadium: as its innings starts, its setup
    // picture stays up until the stadium draws over it, never the HTML
    // scoreboard (receiver 53).
    // Receiver 70 (t4yvzm24, r7ak7c4w): only until it has drawn. Held all innings, the picture stayed under the
    // stadium (z-index 11 under 12), composited every frame: the owner's Ultra drew ~21-25 a second, frames up to
    // 451 ms late, against 28-30 after a reconnect let it go; a bench of eight innings, 25 against 28.
    holdLast: (state) => !!(state && state.screen === "cricket" && stadiumPhone && !stadiumDrawn),
    decode(url) {
      const probe = new Image();
      probe.src = url;
      return probe.decode ? probe.decode() : new Promise((ok, fail) => { probe.onload = ok; probe.onerror = fail; });
    },
    report: (where, error) => cardFailure(where, error),
    // Receiver 60: the phone's log says when each picture reached the TV.
    onShown: (shown) => sendScene({ t: "shown", id: shown.id, w: shown.width, ms: shown.waited }),
    // Receiver 67: the pictures it holds, so the phone sends none of them
    // again, and one the state names that it lacks.
    onHeld: (cards) => sendScene({ t: "held", cards }),
    onWant: (id) => sendScene({ t: "want", id })
  });
  let cardFailure = () => {};

  // Receiver 56: the app-open welcome, while the phone plays it.
  const welcomeQuery = new URLSearchParams(window.location.search);
  const welcomeHeld = /^welcome/.test(welcomeQuery.get("preview") || "") && welcomeQuery.get("at") !== null;
  const welcomeModule = window.RallycadeWelcome;
  const welcomeRoot = element("welcome");
  const welcomeView = welcomeModule && welcomeRoot && welcomeModule.createWelcomeView({
    elements: {
      root: welcomeRoot, stage: element("welcome-stage"), canvas: element("welcome-canvas"),
      lit: [...welcomeRoot.querySelectorAll(".welcome-lit")], litAll: element("welcome-lit-all"),
      glows: [...welcomeRoot.querySelectorAll(".welcome-glow")], scrim: element("welcome-scrim"), halo: element("welcome-halo"),
      icon: element("welcome-icon"), wordmark: element("welcome-wordmark"), caption: element("welcome-caption"),
      captionText: element("welcome-caption-text")
    },
    // ?preview=welcome&at=1.3: that moment, held (for pictures of it).
    now: () => (welcomeHeld ? 0 : performance.now()),
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (id) => cancelAnimationFrame(id)
  });
  // Receiver 66: a cup won, its celebration over the phone's scorecard
  // while the phone shows it. ?preview=cupCelebration&at=3.4: that moment, held.
  const celebrationHeld = /Celebration$/.test(welcomeQuery.get("preview") || "") && welcomeQuery.get("at") !== null;
  const celebrationAt = Number(welcomeQuery.get("at")) * 1000 || 0;
  const celebrationModule = window.RallycadeCelebration;
  const celebrationRoot = element("celebration");
  const celebrationView = celebrationModule && celebrationRoot && celebrationModule.createCelebrationView({
    elements: {
      root: celebrationRoot, stage: element("celebration-stage"), canvas: element("celebration-canvas"),
      glow: element("celebration-glow"), rays: element("celebration-rays"), floor: element("celebration-floor"),
      trophy: element("celebration-trophy"), words: element("celebration-words"), eyebrow: element("celebration-eyebrow"),
      title: element("celebration-title"), subtitle: element("celebration-subtitle"), cheque: element("celebration-cheque"),
      hint: element("celebration-hint"), confetti: element("celebration-confetti")
    },
    now: () => (celebrationHeld ? 0 : performance.now()),
    // A held picture's cheque is dated the day build 215 drew it (receiver 67).
    today: celebrationHeld ? () => new Date(2026, 9, 22) : undefined,
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (id) => cancelAnimationFrame(id)
  });
  // A phone has said hello on the scene channel this cast.
  let stadiumPhone = false;
  let steadyPhone = false;
  let waitingForScene = false;
  // Receiver 70: the stadium on and drawn over the phone's picture (receiver-scene.js onCover); false again
  // when it goes off or a phone says hello, so the next innings' picture is held until it draws.
  let stadiumDrawn = false;
  // The stadium came on during this stretch of play, and the scene's phone left.
  let stadiumThisPlay = false;
  let sceneLost = false;
  let lastState = null;
  // During play with the stadium off after it has been up: its last frame
  // stays with a chip (receiver-scene.js holdLast), never an HTML board.
  function updateHold() {
    const scene = window.__rallycadeScene;
    if (!lastState) return;
    const play = PLAY_SCREENS.has(lastState.screen);
    // The game state can beat the opening scene to the TV. Keep the
    // setup photo and the score out of this gap. The scene takes over
    // synchronously on scene-on. Older phones still play on the handset.
    const opening = steadyPhone && !sceneLost && !stadiumThisPlay && play &&
      document.body.dataset.scene !== "on" && lastState.cricket &&
      lastState.cricket.phase === "ready" && !lastState.cricket.ballsFaced;
    if (opening && !waitingForScene) {
      waitingForScene = true;
      window.RallycadeLoading.wait("cricket", true);
    } else if (waitingForScene && !opening) {
      waitingForScene = false;
      window.RallycadeLoading();
    }
    const held = !!scene && play && stadiumThisPlay && scene.holdLast(sceneLost ? "Reconnecting…" : "Loading the stadium…");
    if (!held && scene && scene.holding) scene.holdLast(null);
    if (play) renderHolding(lastState, sceneLost);
  }

  // During bowling the game channel still refreshes the underlying score
  // card. Never rebuild its lists, or the other static panels, for a new
  // sequence alone. The photo, ring and live channels update independently.
  let panelKey = null;
  function updatePanel(state) {
    const panel = state.result || state.cricketDuelHandoff || state.cricketDuelResult || state.timingCheck;
    if (!panel) { panelKey = null; return; }
    const key = state.screen + "/" + window.innerWidth + "/" + JSON.stringify(panel);
    if (key === panelKey) return;
    if (state.result) renderResult(panel);
    else if (state.cricketDuelHandoff) renderDuelHandoff(panel);
    else if (state.cricketDuelResult) renderDuelResult(panel);
    else renderTimingCheck(panel);
    panelKey = key;
  }

  function render(rawState) {
    const state = core.normalizeState(rawState, previewSports);
    // Full-match bowling alone streams over the running score card. The
    // chase, final result and Home arrive on a separate channel and must
    // dismiss that camera even when the scene stop did not arrive.
    const scene = window.__rallycadeScene;
    if (scene && scene.finishBowling && (state.screen !== "result" ||
        (state.game && state.game !== "cricket"))) scene.finishBowling();
    window.__slipsparkReceiverState = state;
    if (!lastState || lastState.screen !== state.screen) {
      app.dataset.screen = state.screen;
      const shown = screens[state.screen];
      new Set(Object.values(screens)).forEach(screen => setVisible(screen, screen === shown));
    }
    const sequence = String(state.sequence), phase = state.cricket?.phase || state.screen;
    if (app.dataset.sequence !== sequence) app.dataset.sequence = sequence;
    if (app.dataset.phase !== phase) app.dataset.phase = phase;
    if (state.positioning) renderPositioning(state.positioning);
    lastState = state;
    // Receiver 117: the game the player is in, when the phone names it (`game`, phones from receiver 117's change on): chosen as the
    // player opens it, so the game before lets go of its pictures and this one's load and warm while its home shows.
    // Receiver 83: else a cricket screen is cricket selected.
    if (state.game) selectGame(state.game);
    else if (CRICKET_SCREENS.has(state.screen)) selectGame("cricket");
    if (!PLAY_SCREENS.has(state.screen)) stadiumThisPlay = false;
    updateHold();
    updatePanel(state);
    if (cardView) cardView.update(state);
    if (welcomeView) welcomeView.update(state);
    if (celebrationView) celebrationView.update(state);
  }

  const query = new URLSearchParams(window.location.search);
  // Only staging and local test receivers register preview game channels.
  const previewSports = core.previewSportsAt(window.location);
  if (!previewSports) {
    for (const game of ["penalties", "badminton", "boxing", "basketball"]) query.delete(game);
  }
  // A recording of the shootout or of badminton (?penalties=…, ?badminton=…) is looked at without a phone, as a preview is.
  const preview = query.get("preview") || (query.get("penalties") || query.get("badminton") ? "ready" : null);
  // Receiver 83 (Nov 10 2026, the owner: "If cricket is selected, we should only download cricket. If pickleball is
  // selected, we should only download pickleball."): on a TV (the Cast framework; not a preview or a recording, unless
  // `games=1` for a bench or a test) each game's pictures load once the phone starts or asks for that game, and the
  // other game's wait. Cricket: a cricket screen in the game state (the setup on), the stadium on, a frame of it; every
  // phone sends those, 2.9.9's too. Pickleball: a view other than off, or a frame, on its channel. Nothing at the cast's
  // start: the phones say hello on both channels whatever the player goes on to play.
  const waitForGame = query.get("games") === "1"
    || (!preview && !query.get("scene") && !query.get("pickleball") && !query.get("boxing") && !query.get("specials") && !!(window.cast && window.cast.framework));
  const CRICKET_SCREENS = new Set(["positioning", "cricket", "timingCheck", "cricketDuelHandoff", "cricketDuelResult"]);
  let game = null;
  function selectGame(next) {
    if (next === game) return;
    if (loadingOwner && loadingOwner !== next) window.RallycadeLoading.wait(loadingOwner, false);
    if (window.__rallycadePenalties) window.__rallycadePenalties.selectGame(next);
    if (window.__rallycadeBadminton) window.__rallycadeBadminton.selectGame(next);
    if (window.__rallycadeBasketball) window.__rallycadeBasketball.selectGame(next);
    game = next;
    if (next) app.dataset.game = next; else delete app.dataset.game;
    // Receiver 146: boxing chosen is, to the stadium, what pickleball chosen is: another game has the TV, and the stadium
    // lets go of what it holds until that game is left (receiver 117; receiver-scene.js is unchanged).
    if (window.__rallycadeScene && window.__rallycadeScene.selectGame) window.__rallycadeScene.selectGame(next === "boxing" ? "pickleball" : next);
    if (window.__rallycadePickleball && window.__rallycadePickleball.selectGame) window.__rallycadePickleball.selectGame(next);
    if (window.__rallycadeBoxing && window.__rallycadeBoxing.selectGame) window.__rallycadeBoxing.selectGame(next);
  }
  window.__rallycadeGame = { select: selectGame, get current() { return game; }, waitForGame };

  if (welcomeHeld) {
    const state = core.sampleState(preview);
    if (state.welcome) state.welcome.elapsed = Math.round(Number(query.get("at")) * 1000);
    render(state);
  } else if (celebrationHeld) {
    const state = core.sampleState(preview);
    if (state.result && state.result.celebration) state.result.celebration.elapsed = Math.round(celebrationAt);
    render(state);
  } else {
    render(core.sampleState(preview || "ready"));
  }
  // ?preview=…Celebration&at=8&measure=1 (receiver 67): each cheque text's
  // fit written onto the page once the fonts are in, for the render test.
  if (celebrationHeld && query.get("measure")) {
    const write = () => requestAnimationFrame(() => {
      const fits = [...document.querySelectorAll("#celebration .cq-slot")].map((slot) => {
        const text = slot.firstElementChild, box = slot.getBoundingClientRect(), inner = text.getBoundingClientRect();
        return { slot: slot.dataset.slot, fit: Number(slot.dataset.fit), text: text.textContent, width: Math.round(inner.width * 10) / 10,
          room: Math.round(box.width * 10) / 10, height: Math.round(inner.height * 10) / 10, roomHeight: Math.round(box.height * 10) / 10 };
      });
      const sheet = document.querySelector("#celebration .cq-sheet").getBoundingClientRect();
      const cheque = element("celebration-cheque");
      celebrationRoot.dataset.fits = JSON.stringify({ fits, sheet: [sheet.left, sheet.top, sheet.width, sheet.height].map(Math.round),
        transform: cheque.style.transform, font: getComputedStyle(document.querySelector("#celebration .cq-text")).fontFamily,
        trophy: !!document.querySelector("#celebration-trophy svg path, #celebration-trophy svg image") });
    });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(write); else write();
  }
  // ?preview=…&card=<picture>: that picture as the phone's scorecard.
  if (preview && query.get("card") && cardView) {
    render(Object.assign({}, core.sampleState(preview), { card: "0.0" }));
    cardView.keep("0.0", query.get("card"));
  }
  // ?preview=…&measure=1: the result screen's layout written onto the page,
  // for the receiver render test (a headless browser dumps the page).
  if (preview && query.get("measure")) {
    requestAnimationFrame(() => {
      const shown = screens[core.sampleState(preview).screen];
      const headline = element("result-headline");
      const style = getComputedStyle(headline);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize);
      const box = shown.getBoundingClientRect();
      const children = [...shown.children].filter((child) => !child.hidden).map((child) => child.getBoundingClientRect());
      const report = {
        width: window.innerWidth, height: window.innerHeight,
        headlineLines: Math.round(headline.getBoundingClientRect().height / lineHeight),
        headlineFont: parseFloat(style.fontSize),
        top: Math.min(...children.map((rect) => rect.top)), bottom: Math.max(...children.map((rect) => rect.bottom)),
        right: Math.max(...children.map((rect) => rect.right)), left: Math.min(...children.map((rect) => rect.left)),
        overflow: shown.scrollHeight > box.height + 1
      };
      document.body.setAttribute("data-measure", JSON.stringify(report));
    });
  }

  // The stadium the TV draws itself, from the phone's drawing commands.
  const sceneModule = window.RallycadeReceiverScene;
  let sceneSender = null;
  const scene = sceneModule && sceneModule.createScene({
    root: document.getElementById("scene"),
    canvas: document.getElementById("scene-canvas"),
    stage: document.getElementById("scene-stage"),
    backdrop: document.getElementById("scene-backdrop"),
    hud: document.getElementById("scene-hud"),
    send: (message) => sendScene(message),
    waitForGame,
    // Receiver 67: `ready` says which of the phone's pictures this TV holds.
    heldCards: () => (cardView ? cardView.heldList() : []),
    // Receiver 70: the stadium covered by the phone's picture while it warms, then drawn over it; the picture
    // then goes (hidden, and let go: the phone hears it holds none and sends the next screen's afresh).
    onCover(covered) {
      stadiumDrawn = !covered;
      if (!cardView) return;
      cardView.apply();
      if (!covered) cardView.release();
    },
    // With both streams silent, clearing the pitch alone would leave
    // the old bowling score underneath. Show the normal standby page
    // without advancing the phone's sequence or changing sports.
    onBowlingTimeout() {
      if (lastState && lastState.screen === "result" && game === "cricket") {
        render({ screen: "ready", sequence: lastState.sequence, game });
      }
    },
    heldKeep: cardView ? cardCore.KEEP : 0,
    // Receiver 111: the stadium coming on is an innings (the game state's cricket screen), not a full match's bowling
    // (its result card): only an innings' cold stadium waits under the phone's picture.
    innings: () => !!lastState && PLAY_SCREENS.has(lastState.screen),
    // ?canvas=1920 draws previews and films that wide (a Mac counts as a dongle).
    canvasWidth: Number(query.get("canvas")) || undefined,
    // Receiver 116: ?light=1 (or 0) draws as a Chromecast Ultra's light plan does (or not), for previews and tests.
    light: query.get("light") === "1" ? true : query.get("light") === "0" ? false : undefined
  });
  window.__rallycadeScene = scene;

  // ?scene=<recording.json> plays frames recorded from the phone, for
  // checking the drawing in a browser (scripts/cast-scene-check).
  if (scene && query.get("scene")) {
    if (query.get("hud") === "0") document.getElementById("scene-hud").hidden = true;
    scene.playRecordingAt(query.get("scene"), Number(query.get("at") || -1));
  }

  // Penalty Shootout (testers) on its own channel (receiver-penalties.js): drawn from the phone's drawing operations. Nothing
  // of it is built or fetched until a phone starts or asks for the shootout. ?penalties=<recording.json> plays a phone's
  // recorded messages (scripts/penalties/oracle.sh wire), with &film=1 moment by moment by window.__penaltiesFilm(ms).
  const penalties = previewSports && window.RallycadePenalties && window.RallycadePenalties.install({ query, waitForGame, select: selectGame, current: () => game, graceMs: SCENE_GRACE_MS });
  // Badminton (testers), the same way (receiver-badminton.js on receiver-game.js; scripts/badminton/oracle.sh wire,
  // window.__badmintonFilm(ms)). The offline TV apps draw badminton themselves and have no such module.
  const basketball = previewSports && window.RallycadeBasketball && window.RallycadeBasketball.install({
    query, waitForGame, select: selectGame, current: () => game, graceMs: SCENE_GRACE_MS,
    localOptions: {manifest: {name:"basketball"}, localImages: true, bitmaps: false}
  });
  const badminton = previewSports && window.RallycadeBadminton && window.RallycadeBadminton.install({ query, waitForGame, select: selectGame, current: () => game, graceMs: SCENE_GRACE_MS });

  // Receiver 74: pickleball (beta) on its own channel (receiver-pickleball.js).
  const pickleballModule = window.RallycadePickleball;
  let filmClock = null;
  const pickleball = pickleballModule && document.getElementById("pickleball") && pickleballModule.createPickleball({
    root: document.getElementById("pickleball"), stage: document.getElementById("pk-stage"), court: document.getElementById("pk-court"),
    plate: document.getElementById("pk-plate"), plate2: document.getElementById("pk-plate2"),
    plateTall: document.getElementById("pk-plate-tall"), plateTall2: document.getElementById("pk-plate-tall2"), canvas: document.getElementById("pk-canvas"), hud: document.getElementById("pk-hud"),
    ready: document.getElementById("pk-ready"), result: document.getElementById("pk-result"), chip: document.getElementById("pk-chip"),
    send: (message) => sendPickleball(message),
    waitForGame,
    now: () => (filmClock !== null ? filmClock : performance.now()),
    manualClock: query.get("film") === "1",
    canvasWidth: Number(query.get("canvas")) || undefined,
    // Receiver 106: `?weak=1` (or 0) draws as a 32-bit Chromecast's weak plan does (or not), for previews, films and tests.
    weak: query.get("weak") === "1" ? true : query.get("weak") === "0" ? false : undefined
  });
  let sendPickleball = () => {};
  window.__rallycadePickleball = pickleball;
  // ?pickleball=<recording.json>: a phone's recorded pickleball messages
  // ({messages: [{at, m}]}, `at` on the phone's clock in ms), played in real
  // time, or with &film=1 drawn moment by moment by window.__pickleballFilm(ms)
  // (scripts/pickleball/cast/film.mjs).
  if (pickleball && query.get("pickleball")) {
    pickleballModule.playRecording(pickleball, query.get("pickleball"), {
      film: query.get("film") === "1", delay: Number(query.get("delay") || 100), setClock: (ms) => { filmClock = ms; }
    });
  }

  // Receiver 146: boxing (testers) on its own channel (receiver-boxing.js): Shadow Boxing and 1v1 drawn from the phone's
  // drawing operations. Nothing of it is built or fetched until a phone starts or asks for boxing.
  // ?boxing=<recording.json> plays a phone's recorded messages (scripts/boxing/oracle.sh wire), with &film=1 drawn moment
  // by moment by window.__boxingFilm(ms) (scripts/boxing/cast/film.mjs).
  const boxingModule = previewSports && window.RallycadeBoxing;
  const boxing = boxingModule && boxingModule.createBoxing({
    send: (message) => sendBoxing(message),
    waitForGame,
    now: () => (filmClock !== null ? filmClock : performance.now()),
    manualClock: query.get("film") === "1",
    canvasWidth: Number(query.get("canvas")) || undefined,
    weak: query.get("weak") === "1" ? true : query.get("weak") === "0" ? false : undefined
  });
  let sendBoxing = () => {};
  window.__rallycadeBoxing = boxing;
  if (boxing && query.get("boxing")) {
    boxingModule.playRecording(boxing, query.get("boxing"), {
      film: query.get("film") === "1", delay: Number(query.get("delay") || 100), setClock: (ms) => { filmClock = ms; }
    });
  }

  // Dec 1 2026: the "Specials in play" card at a game's start (receiver-specials.js, shared/career/specials-intro.json),
  // sent on the game's own channel (the scene's or pickleball's) as {t: "specials", on: 1|0, k, ...}.
  const specialsModule = window.RallycadeSpecials;
  const specials = specialsModule && document.getElementById("specials")
    && specialsModule.createSpecials({ root: document.getElementById("specials"), tvSeconds: 4 });
  window.__rallycadeSpecials = specials;
  // ?specials=<a show message as JSON> shows the card on load, for renders and tests (`&hold=1` keeps it up).
  if (specials && query.get("specials")) {
    try {
      const shown = JSON.parse(query.get("specials"));
      if (query.get("hold") === "1") shown.ms = 4000;
      specials.handle(shown);
      if (query.get("hold") === "1") window.setInterval(() => specials.handle(shown), 1000);
    } catch (error) { console.error(error); }
  }

  if (!preview && !query.get("scene") && !query.get("pickleball") && !query.get("boxing") && !query.get("specials") && window.cast && window.cast.framework) {
    const context = window.cast.framework.CastReceiverContext.getInstance();
    let reportFailure = () => {};
    // Receiver 63: one phone owns the TV when a room shares it (receiver-shared.js).
    const sharedTV = window.RallycadeSharedTV ? window.RallycadeSharedTV.createSharedTV() : null;
    const acceptsChannel = (event) => !sharedTV || sharedTV.acceptsChannel(event.senderId, event.data);
    const drawState = (data) => {
      try { render(core.parseMessage(data)); } catch (error) { reportFailure("render", error); }
    };
    context.addCustomMessageListener(NAMESPACE, (event) => {
      if (sharedTV && !sharedTV.receive(event.senderId, "game", event.data).accept) return;
      drawState(event.data);
    });
    if (sharedTV) context.addEventListener(window.cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => sharedTV.disconnected(event.senderId));
    // The phone's own picture, when it streams one; the scoreboard above
    // stays underneath as the fallback.
    const videoModule = window.RallycadeReceiverVideo;
    let videoSender = null;
    let statusLine = null;
    const player = videoModule && videoModule.createPlayer(
      document.getElementById("stream"),
      (message) => { if (videoSender) context.sendCustomMessage(videoModule.NAMESPACE, videoSender, message); },
      (isLive) => { document.body.dataset.video = isLive ? "on" : "off"; },
      (text) => {
        // TestFlight phones ask for the player's counters on screen.
        if (!statusLine) {
          statusLine = document.createElement("div");
          statusLine.id = "stream-status";
          document.body.appendChild(statusLine);
        }
        statusLine.textContent = text;
      }
    );
    if (player) {
      reportFailure = player.report;
      context.addCustomMessageListener(videoModule.NAMESPACE, (event) => {
        if (!acceptsChannel(event)) return;
        videoSender = event.senderId;
        try { player.handle(event.data); } catch (error) { player.report("handle", error); }
      });
      // Any script failure on the TV reaches the phone's log.
      window.addEventListener("error", (event) => player.report("script", event.message + " @" + event.lineno));
      window.addEventListener("unhandledrejection", (event) => player.report("promise", event.reason));
    }
    if (scene) {
      let sceneGone = 0;
      sendScene = (message) => {
        if (sceneSender) context.sendCustomMessage(sceneModule.NAMESPACE, sceneSender, message);
      };
      context.addCustomMessageListener(sceneModule.NAMESPACE, (event) => {
        // A snapshot goes back to whoever asked (a test bench beside the
        // phone), which never becomes the stadium's sender.
        if (event.data && event.data.t === "card") {
          if (acceptsChannel(event) && cardView) cardView.receive(event.data);
          return;
        }
        if (event.data && event.data.t === "snap") {
          scene.snapshot(event.data.q, (message) => context.sendCustomMessage(sceneModule.NAMESPACE, event.senderId, message));
          return;
        }
        if (sharedTV) {
          const verdict = sharedTV.receive(event.senderId, "scene", event.data);
          if (!verdict.accept) return;
          if (verdict.replay) drawState(verdict.replay);
        }
        sceneSender = event.senderId;
        if (event.data && event.data.t === "claim") return;
        if (event.data && event.data.t === "hello") {
          stadiumPhone = true;
          steadyPhone = event.data.steady === 1;
          window.clearTimeout(sceneGone);
        }
        // Receiver 83: the stadium on, or its frames, is cricket selected.
        const kind = event.data && event.data.t;
        if (kind === "specials") { if (specials) specials.handle(event.data); return; }
        if (kind === "scene" && event.data.on !== 1 && specials) specials.clear();
        if ((kind === "scene" && event.data.on === 1) || kind === "f" || kind === "fs" || kind === "b") selectGame("cricket");
        if (kind === "scene" && waitingForScene) {
          waitingForScene = false;
          if (!event.data.firstBall || !event.data.on) window.RallycadeLoading();
        }
        try { scene.handle(event.data); } catch (error) { scene.report("handle", error); }
        // The first accepted greeting can precede the game screen on another
        // channel. Apply its ground/kit first. Never let a retry switch sports.
        if (kind === "hello" && game === null &&
            ["cricket", "pickleball", "penalties", "badminton", "boxing", "basketball"].includes(event.data.game)) {
          selectGame(event.data.game);
        }
        if (event.data && event.data.t === "scene") {
          if (event.data.on === 1) { sceneLost = false; if (lastState && PLAY_SCREENS.has(lastState.screen)) stadiumThisPlay = true; }
          else stadiumDrawn = false;
          updateHold();
        }
        if (event.data && event.data.t === "hello") { sceneLost = false; stadiumDrawn = false; updateHold(); }
      });
      window.addEventListener("error", (event) => scene.report("script", event.message + " @" + event.lineno));
      cardFailure = (where, error) => scene.report(where, error);
      // A phone that leaves takes its stadium with it, but not at once: a
      // dropped Wi-Fi connection comes back within seconds, and meanwhile
      // the stadium's last frame stays up rather than the HTML scoreboard
      // (build 158: "still some older chromecast screen showed up").
      context.addEventListener(window.cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => {
        if (event.senderId !== sceneSender) return;
        sceneSender = null;
        window.clearTimeout(sceneGone);
        sceneGone = window.setTimeout(() => { if (!sceneSender) { scene.setOn(false); stadiumPhone = false; sceneLost = true; updateHold(); } }, SCENE_GRACE_MS);
      });
    }
    // Receiver 59: the stadium's bitmaps and canvases are let go as the
    // receiver stops, so the TV can start it again at once.
    if (scene) {
      context.addEventListener(window.cast.framework.system.EventType.SHUTDOWN, () => scene.release());
      window.addEventListener("pagehide", () => scene.release());
      window.addEventListener("unload", () => scene.release());
    }
    const options = new window.cast.framework.CastReceiverOptions();
    options.customNamespaces = {};
    options.customNamespaces[NAMESPACE] = window.cast.framework.system.MessageType.JSON;
    if (videoModule) options.customNamespaces[videoModule.NAMESPACE] = window.cast.framework.system.MessageType.JSON;
    if (scene) options.customNamespaces[sceneModule.NAMESPACE] = window.cast.framework.system.MessageType.JSON;
    const musicModule = window.RallycadeMusic;
    if (musicModule) {
      // Receiver 107 (Nov 22 2026, rprjrxj1: the owner's new Guest Room Chromecast Ultra, -78 dBm, "lagging a lot"): a
      // Chromecast keeps no HTTP cache from one cast to the next, so every cast downloaded the 3.4 MB bed at page load
      // (the Living Room Ultra's resource timing: 3.37 of the page's 4.56 MB on a cast whose pictures came from the TV),
      // on the same Wi-Fi as the phone's setup pictures and first frames. It is kept on the TV with the stadium's
      // pictures (`scene.keptFile`, receiver 77's IndexedDB copies under the deploy's tree) and read from there by
      // later casts; a play waits for it. Without a kept copy (a preview, a test) the file plays from the site as before.
      const audio = new Audio();
      window.__rallycadeMusicAudio = audio;
      const bed = "music/music-theme.m4a";
      const source = scene && scene.keptFile ? scene.keptFile(bed) : Promise.resolve(bed);
      const ready = source.then((url) => { audio.src = url || bed; }, () => { audio.src = bed; });
      const music = musicModule.createPlayer({ audio, ready,
        send: (sender, message) => context.sendCustomMessage(musicModule.NAMESPACE, sender, message) });
      options.customNamespaces[musicModule.NAMESPACE] = window.cast.framework.system.MessageType.JSON;
      context.addCustomMessageListener(musicModule.NAMESPACE, event => { if (acceptsChannel(event)) music.handle(event.senderId, event.data); });
      context.addEventListener(window.cast.framework.system.EventType.SENDER_DISCONNECTED, event => music.disconnected(event.senderId));
      context.addEventListener(window.cast.framework.system.EventType.SHUTDOWN, () => music.stop());
      window.addEventListener("pagehide", () => music.stop());
      window.addEventListener("unload", () => music.stop());
    }
    // Receiver 215 (Dec 29 2026, the owner: "In chromecast could we move the sound to the tv?"; Dec 30: "Get all sports
    // fixed now"): each game's own sound, on that game's picture (receiver-sound.js). The files are kept on the TV with the
    // stadium's pictures and load only when a phone asks for a game's, after that game's pictures, never at page load.
    // Pictures left queued for later (no game chosen yet) don't count: they can wait there for as long as nobody plays.
    const soundModule = window.RallycadeSound, AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (soundModule && AudioContextClass) {
      const games = { cricket: scene, pickleball, boxing, penalties: penalties && penalties.penalties,
        badminton: badminton && badminton.game, basketball: basketball && basketball.game };
      const sound = soundModule.createPlayer({
        sports: () => Object.keys(soundModule.SPORTS).filter((name) => name === "cricket" || !!games[name]),
        quiet: soundModule.picturesFirst((name) => !!(games[name] && games[name].busy)),
        makeContext: () => new AudioContextClass({ latencyHint: "interactive" }),
        load: soundModule.fileLoader(() => scene),
        delayUntil: (at, name) => {
          if (name !== "cricket") return games[name] ? games[name].playout.until(at, performance.now()) : null;
          const phone = scene ? scene.clock.phoneNow(performance.now()) : null;
          return phone === null ? null : at - phone;
        },
        decode64: (text) => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0)).buffer,
        send: (sender, message) => context.sendCustomMessage(soundModule.NAMESPACE, sender, message) });
      window.__rallycadeSound = sound;
      options.customNamespaces[soundModule.NAMESPACE] = window.cast.framework.system.MessageType.JSON;
      context.addCustomMessageListener(soundModule.NAMESPACE, (event) => {
        if (!acceptsChannel(event)) return;
        try { sound.handle(event.senderId, event.data); } catch (error) { reportFailure("sound", error); }
      });
      context.addEventListener(window.cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => sound.disconnected(event.senderId));
      context.addEventListener(window.cast.framework.system.EventType.SHUTDOWN, () => sound.stop());
      window.addEventListener("pagehide", () => sound.stop());
      window.addEventListener("unload", () => sound.stop());
    }
    if (pickleball) {
      let pickleballSender = null, pickleballGone = 0;
      sendPickleball = (message) => { if (pickleballSender) context.sendCustomMessage(pickleballModule.NAMESPACE, pickleballSender, message); };
      options.customNamespaces[pickleballModule.NAMESPACE] = window.cast.framework.system.MessageType.JSON;
      context.addCustomMessageListener(pickleballModule.NAMESPACE, (event) => {
        if (!acceptsChannel(event)) return;
        pickleballSender = event.senderId;
        window.clearTimeout(pickleballGone);
        // Receiver 83: a pickleball view (its setup's ready card, the match, its result) or frame is pickleball selected.
        // Receiver 111: its view off while pickleball is on is no game chosen again (core.gameAfterPickleball).
        const data = event.data;
        if (data && data.t === "specials") { if (specials) specials.handle(data); return; }
        if (data && data.t === "view" && data.v === "off" && specials) specials.clear();
        const next = core.gameAfterPickleball(game, data);
        if (next !== game) selectGame(next);
        try { pickleball.handle(event.data); } catch (error) { pickleball.report("handle", error); }
      });
      context.addEventListener(window.cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => {
        if (event.senderId !== pickleballSender) return;
        pickleballSender = null;
        pickleballGone = pickleball.senderLeft(SCENE_GRACE_MS);
      });
      window.addEventListener("error", (event) => pickleball.report("script", event.message + " @" + event.lineno));
      context.addEventListener(window.cast.framework.system.EventType.SHUTDOWN, () => pickleball.release());
    }
    if (boxing) {
      let boxingSender = null, boxingGone = 0;
      sendBoxing = (message) => { if (boxingSender) context.sendCustomMessage(boxingModule.NAMESPACE, boxingSender, message); };
      options.customNamespaces[boxingModule.NAMESPACE] = window.cast.framework.system.MessageType.JSON;
      context.addCustomMessageListener(boxingModule.NAMESPACE, (event) => {
        if (!acceptsChannel(event)) return;
        boxingSender = event.senderId;
        window.clearTimeout(boxingGone);
        // A boxing view (its ready card, the round, its result) or frame is boxing chosen; its view going off while
        // boxing is on is no game chosen again (boxingModule.gameAfter, as pickleball's).
        const next = boxingModule.gameAfter(game, event.data);
        if (next !== game) selectGame(next);
        try { boxing.handle(event.data); } catch (error) { boxing.report("handle", error); }
      });
      context.addEventListener(window.cast.framework.system.EventType.SENDER_DISCONNECTED, (event) => {
        if (event.senderId !== boxingSender) return;
        boxingSender = null;
        boxingGone = boxing.senderLeft(SCENE_GRACE_MS);
      });
      window.addEventListener("error", (event) => boxing.report("script", event.message + " @" + event.lineno));
      context.addEventListener(window.cast.framework.system.EventType.SHUTDOWN, () => boxing.release());
    }
    options.disableIdleTimeout = true;
    options.skipPlayersLoad = true;
    if (penalties) penalties.cast(context, options, window.cast.framework.system, acceptsChannel);
    if (basketball) basketball.cast(context, options, window.cast.framework.system, acceptsChannel);
    if (badminton) badminton.cast(context, options, window.cast.framework.system, acceptsChannel);
    options.statusText = "RallyCade is ready";
    context.setApplicationState("RallyCade is ready");
    context.start(options);
  }
})();
