(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SlipSparkReceiverCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Boxing's screens (fight, versusSetup, versus, versusResult) went with
  // the first boxing (Oct 31 2026): an older tester build's fight state shows
  // ready. The boxing of Dec 2026 (receiver 146) has no screen here: it draws
  // on its own channel (receiver-boxing.js) and only names itself in `game`.
  const validScreens = new Set([
    "ready", "positioning", "cricket", "result", "cricketDuelHandoff", "cricketDuelResult", "timingCheck"
  ]);
  const verdicts = new Set(["early", "littleEarly", "perfect", "littleLate", "late", "noSwing"]);
  const cricketPhases = new Set([
    "ready", "countdown", "runUp", "delivery", "feedback", "trackingPaused", "finished"
  ]);
  const validActions = new Set([
    "neutral", "slipLeft", "slipRight", "duck", "highBlock", "bodyBlock",
    "counterLeft", "counterRight"
  ]);
  const jointNames = [
    "nose", "neck", "leftShoulder", "rightShoulder", "leftElbow", "rightElbow",
    "leftWrist", "rightWrist", "root", "leftHip", "rightHip"
  ];

  function number(value, fallback) {
    return Number.isFinite(Number(value)) ? Number(value) : fallback;
  }

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, number(value, minimum)));
  }

  // A cup celebration as the phone sends it (CastDisplayState.Celebration):
  // its words bounded, its amounts and times clamped, its trophy one of the
  // three, its kit colours "#RRGGBB" only. Anything else is none.
  function normalizeCelebration(value) {
    if (!value || typeof value !== "object" || typeof value.id !== "string" || !/^[A-Za-z0-9:_-]{1,128}$/.test(value.id)) return null;
    if (!["world", "club", "legend"].includes(value.trophy)) return null;
    return {
      id: value.id,
      trophy: value.trophy,
      eyebrow: boundedString(value.eyebrow, "", 60),
      title: boundedString(value.title, "CHAMPIONS", 40),
      subtitle: boundedString(value.subtitle, "", 80),
      payee: boundedString(value.payee, "The champion", 40),
      xp: Math.floor(clamp(value.xp, 0, 10000000)),
      coins: Math.floor(clamp(value.coins, 0, 10000000)),
      memo: boundedString(value.memo, "", 80),
      note: boundedString(value.note, "", 80),
      // Receiver 107: the way on where a raised hand ends nothing ("Continue
      // on your phone", a full match's result); null keeps "Raise a hand to
      // continue", "" none.
      hint: optionalString(value.hint, 60),
      // Receiver 67: the cup's matches, for the cheque's MICR line (0 from an older phone).
      matches: Math.floor(clamp(value.matches, 0, 99)),
      colors: Array.isArray(value.colors) ? value.colors.filter((c) => typeof c === "string" && /^#[0-9A-Fa-f]{6}$/.test(c)).slice(0, 4) : [],
      reduced: value.reduced === true,
      elapsed: Math.floor(clamp(value.elapsed, 0, 60000)),
      duration: Math.floor(clamp(value.duration, 1000, 60000))
    };
  }

  // A cup's next match for the HTML result (CupNextMatch).
  function normalizeNextMatch(value) {
    if (!value || typeof value !== "object" || typeof value.title !== "string" || !value.title) return null;
    return { eyebrow: boundedString(value.eyebrow, "NEXT MATCH", 60), title: boundedString(value.title, "", 60) };
  }

  function boundedString(value, fallback, maximumLength) {
    return String(value == null ? fallback : value).slice(0, maximumLength);
  }

  // The lines a phone sends under a result or a break, and what the TV says
  // when an older phone sends none. Receiver 107 (Nov 22 2026, the owner:
  // "when we are on the TV, it shows that raise your hand to bat again, but
  // that's not true. For example, weekend cricket"): a phone sends "" where a
  // raised hand does nothing, and the TV shows no line, never these defaults.
  // shared/cast/tv-raise-hints.json.
  const RESULT_HINT = "Raise both hands to go again · Results saved on your phone";
  const HANDOFF_NOTE = "Raise both hands at the crease to begin";
  const DUEL_RESULT_NOTE = "Raise both hands for another duel";
  const TIMING_NOTE = "Raise both hands to play your innings";
  function tvLine(value, fallback) {
    if (value == null) return fallback;
    return String(value).trim() ? String(value) : "";
  }

  function optionalString(value, maximumLength) {
    return value == null ? null : boundedString(value, "", maximumLength);
  }

  // Receiver 72 (Oct 24 2026): the level a phone's game state carries for the
  // holding screen ({title, value}: "BOWLING" "Easy", a friend's match's
  // "LEVEL"), as the HUD's `level`; null when it sends none (older phones).
  function normalizeLevel(value) {
    if (!value || typeof value !== "object" || typeof value.title !== "string" || typeof value.value !== "string") return null;
    const title = boundedString(value.title, "", 24).trim(), level = boundedString(value.value, "", 24).trim();
    return title && level ? { title, value: level } : null;
  }

  // The holding screen's line for it, as the phone's scorecard says it: "BOWLING · Easy".
  function levelLine(level) {
    return level ? level.title + " · " + level.value : "";
  }

  function allowedString(value, allowed, fallback) {
    const candidate = boundedString(value, fallback, 40);
    return allowed.has(candidate) ? candidate : fallback;
  }

  function normalizeJoints(value) {
    const input = value && typeof value === "object" ? value : {};
    return jointNames.reduce((result, name) => {
      const joint = input[name];
      if (!joint || typeof joint !== "object") return result;
      result[name] = {
        x: clamp(joint.x, 0, 1),
        y: clamp(joint.y, 0, 1),
        confidence: clamp(joint.confidence, 0, 1)
      };
      return result;
    }, {});
  }

  function normalizeStats(value) {
    if (!Array.isArray(value)) return [];
    return value.slice(0, 4).map((stat) => ({
      label: boundedString(stat && stat.label, "STAT", 32),
      value: boundedString(stat && stat.value, "0", 32)
    }));
  }

  // The games a public TV shows: Soccer too from receiver 227 (its phones' switch is features.penalties). The rest are testers'.
  const RELEASED_SPORTS = ["cricket", "pickleball", "penalties"];
  // Public sites share this script with staging. A sender cannot opt a public TV into preview sports.
  function previewSportsAt({ hostname, pathname, protocol }) {
    return protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname)
      || (hostname === "mayankpahadia1993.github.io" && pathname.startsWith("/slipspark-cast/staging/"));
  }

  function normalizeState(input, previewSports = true) {
    const value = input && typeof input === "object" ? input : {};
    const screen = validScreens.has(value.screen) ? value.screen : "ready";
    const normalized = {
      schemaVersion: number(value.schemaVersion, 2),
      sequence: Math.max(0, Math.floor(number(value.sequence, 0))),
      screen,
      positioning: null,
      cricket: null,
      result: null,
      cricketDuelHandoff: null,
      cricketDuelResult: null,
      timingCheck: null,
      // Receiver 117: the game the player is in, when the phone names it (phones from receiver 117's change on); else null.
      // Receiver 146: boxing too (testers' builds from Dec 2026; the older boxing's builds never sent `game`).
      game: value.game === "cricket" || value.game === "pickleball" || value.game === "boxing" ? value.game : null
    };

    // Penalty Shootout and Badminton (testers), beside the two above.
    if (value.game === "penalties" || value.game === "badminton") normalized.game = value.game;
    if (!previewSports && !RELEASED_SPORTS.includes(normalized.game)) normalized.game = null;

    if (screen === "positioning") {
      const positioning = value.positioning && typeof value.positioning === "object" ? value.positioning : {};
      normalized.positioning = {
        isReady: positioning.isReady === true,
        instruction: boundedString(positioning.instruction, "Fit your upper body in the frame", 160),
        eyebrow: positioning.eyebrow == null ? null : boundedString(positioning.eyebrow, "", 80),
        title: positioning.title == null ? null : boundedString(positioning.title, "", 120),
        detail: positioning.detail == null ? null : boundedString(positioning.detail, "", 240),
        hand: positioning.hand == null ? null : boundedString(positioning.hand, "", 60),
        canHold: positioning.canHold === true,
        progress: Math.max(0, Math.min(1, Number(positioning.progress) || 0)),
        // Build 134 phones name the gesture; older ones need both hands.
        holdLabel: boundedString(positioning.holdLabel, "Raise both hands to play", 60)
      };
    }

    if (screen === "cricket") {
      const cricket = value.cricket && typeof value.cricket === "object" ? value.cricket : {};
      normalized.cricket = {
        phase: allowedString(cricket.phase, cricketPhases, "ready"),
        phaseValue: optionalString(cricket.phaseValue, 80),
        phaseDetail: optionalString(cricket.phaseDetail, 160),
        runs: Math.floor(clamp(cricket.runs, 0, 99999)),
        wicketsLost: Math.floor(clamp(cricket.wicketsLost, 0, 20)),
        wicketLimit: Math.floor(clamp(cricket.wicketLimit, 1, 20)),
        ballsFaced: Math.floor(clamp(cricket.ballsFaced, 0, 999)),
        totalBalls: Math.floor(clamp(cricket.totalBalls, 1, 999)),
        runsNeeded: cricket.runsNeeded == null ? null : Math.floor(clamp(cricket.runsNeeded, 0, 99999)),
        ballsRemaining: Math.floor(clamp(cricket.ballsRemaining, 0, 999)),
        playerAction: allowedString(cricket.playerAction, validActions, "neutral"),
        level: normalizeLevel(cricket.level)
      };
    }

    if (screen === "result") {
      const result = value.result && typeof value.result === "object" ? value.result : {};
      normalized.result = {
        mode: boundedString(result.mode, "INNINGS", 48),
        headline: boundedString(result.headline, "Innings complete", 80),
        score: Math.floor(clamp(result.score, 0, 999999999)),
        caption: boundedString(result.caption, "FINAL SCORE", 48),
        isPersonalBest: result.isPersonalBest === true,
        stats: normalizeStats(result.stats),
        scoreText: result.scoreText == null ? null : boundedString(result.scoreText, "", 24),
        hint: result.hint == null ? null : boundedString(result.hint, "", 120),
        // Build 145 phones send what the innings earned.
        reward: result.reward && typeof result.reward === "object" ? {
          title: boundedString(result.reward.title, "YOU EARNED", 40),
          xp: Math.floor(clamp(result.reward.xp, 0, 1000000)),
          coins: Math.floor(clamp(result.reward.coins, 0, 1000000)),
          detail: boundedString(result.reward.detail, "", 120),
          // Career-9 phones add a level-up line and the milestones reached.
          levelUp: result.reward.levelUp == null ? null : boundedString(result.reward.levelUp, "", 60),
          milestones: Array.isArray(result.reward.milestones)
            ? result.reward.milestones.filter((line) => typeof line === "string" && line).slice(0, 4).map((line) => boundedString(line, "", 80))
            : []
        } : null,
        // Receiver 66 (TestFlight 211): a cup won, while the phone shows its
        // celebration, and a cup's next match.
        celebration: normalizeCelebration(result.celebration),
        nextMatch: normalizeNextMatch(result.nextMatch)
      };
    }

    if (screen === "cricketDuelHandoff") {
      const handoff = value.cricketDuelHandoff && typeof value.cricketDuelHandoff === "object" ? value.cricketDuelHandoff : {};
      normalized.cricketDuelHandoff = {
        target: Math.floor(clamp(handoff.target, 1, 99999)),
        balls: Math.floor(clamp(handoff.balls, 1, 999)),
        wickets: Math.floor(clamp(handoff.wickets, 1, 20)),
        rules: optionalString(handoff.rules, 120),
        title: optionalString(handoff.title, 80),
        note: optionalString(handoff.note, 120)
      };
    }

    if (screen === "cricketDuelResult") {
      const result = value.cricketDuelResult && typeof value.cricketDuelResult === "object" ? value.cricketDuelResult : {};
      const winner = ["first", "second", "tie"].includes(result.winner) ? result.winner : "tie";
      normalized.cricketDuelResult = {
        headline: boundedString(result.headline, "TIED", 80),
        margin: boundedString(result.margin, "SCORES LEVEL", 160),
        winner,
        firstRuns: Math.floor(clamp(result.firstRuns, 0, 99999)),
        firstWickets: Math.floor(clamp(result.firstWickets, 0, 20)),
        secondRuns: Math.floor(clamp(result.secondRuns, 0, 99999)),
        secondWickets: Math.floor(clamp(result.secondWickets, 0, 20)),
        firstName: optionalString(result.firstName, 40),
        secondName: optionalString(result.secondName, 40),
        eyebrow: optionalString(result.eyebrow, 40),
        note: optionalString(result.note, 120)
      };
    }

    if (screen === "timingCheck") {
      const check = value.timingCheck && typeof value.timingCheck === "object" ? value.timingCheck : {};
      normalized.timingCheck = {
        headline: boundedString(check.headline, "Timing check", 80),
        detail: optionalString(check.detail, 200),
        verdicts: (Array.isArray(check.verdicts) ? check.verdicts : []).slice(0, 12)
          .map((verdict) => verdicts.has(verdict) ? verdict : "noSwing"),
        lines: (Array.isArray(check.lines) ? check.lines : []).slice(0, 6)
          .map((line) => optionalString(line, 200)).filter(Boolean),
        note: boundedString(check.note, TIMING_NOTE, 120)
      };
    }

    // Build 154: a result screen's picture from the phone (receiver-card-
    // core.js) and the raise-hand ring drawn live over it. Build 158
    // (receiver 52): the stadium setup's picture too, its hold ring drawn
    // live from `positioning.progress`.
    const resultScreen = ["result", "cricketDuelResult", "timingCheck"].includes(screen);
    const pictureScreen = resultScreen || screen === "positioning";
    normalized.card = pictureScreen && typeof value.card === "string" && /^[0-9a-z]{1,32}\.[0-9a-z]{1,32}$/.test(value.card) ? value.card : null;
    normalized.hold = resultScreen && Number(value.hold) > 0 ? Math.min(1, Number(value.hold)) : null;
    // Receiver 56: the app-open welcome, on the ready screen only.
    normalized.welcome = screen === "ready" ? normalizeWelcome(value.welcome) : null;

    return normalized;
  }

  // The app-open welcome the phone is playing (CastDisplayState.Welcome):
  // its id, full or short, Reduce Motion, how far in it is, the
  // commentator's lines (words, start, length in ms) and when the TV hands
  // back to its ready screen. Anything else is no welcome.
  function normalizeWelcome(value) {
    if (!value || typeof value !== "object" || typeof value.id !== "string" || !/^[0-9a-z-]{1,40}$/.test(value.id)) return null;
    if (value.kind !== "full" && value.kind !== "short") return null;
    const ms = (x, max) => Math.max(0, Math.min(max, Math.round(number(x, 0))));
    const lines = (Array.isArray(value.lines) ? value.lines : []).slice(0, 3)
      .filter((line) => line && typeof line.text === "string" && line.text.trim())
      .map((line) => ({ text: boundedString(line.text, "", 160), at: ms(line.at, 60000), duration: ms(line.duration, 20000) }));
    return { id: value.id, kind: value.kind, reduced: value.reduced === true, elapsed: ms(value.elapsed, 60000), lines,
      end: ms(value.end, 60000) };
  }

  function parseMessage(data) {
    if (typeof data === "string") {
      try { return normalizeState(JSON.parse(data)); } catch (_) { return normalizeState(null); }
    }
    return normalizeState(data);
  }

  function sampleState(kind) {
    const base = { schemaVersion: 2, sequence: 10 };
    if (kind === "positioning") return normalizeState({ ...base, screen: "positioning", positioning: { isReady: true, instruction: "You’re ready.", eyebrow: "FIND YOUR CREASE", title: "You’re ready.", detail: "Return to your stance.\nRaise both hands and hold to start.", hand: "Right-handed batter", canHold: true, progress: 0.45 } });
    if (kind === "cricket") return normalizeState({ ...base, screen: "cricket", cricket: { phase: "delivery", phaseValue: "FULL!", phaseDetail: "DRIVE", runs: 18, wicketsLost: 1, wicketLimit: 3, ballsFaced: 7, totalBalls: 12, ballsRemaining: 5, playerAction: "counterRight", level: { title: "BOWLING", value: "Hard" } } });
    if (kind === "result") return normalizeState({ ...base, screen: "result", result: { mode: "STADIUM INNINGS", headline: "Innings complete", score: 48, scoreText: "48/2", caption: "NEW PERSONAL BEST", isPersonalBest: true, stats: [{ label: "OVERS", value: "2.0" }, { label: "SCORING SHOTS", value: "9" }, { label: "WICKETS LOST", value: "2" }], hint: "Raise a hand to bat again" } });
    // The build 152 Chromecast photo's screen, with a level-up and milestones
    // too: the fullest result screen there is.
    if (kind === "cricketResultLong") return normalizeState({ ...base, screen: "result", result: { mode: "RALLYCADE WORLD CUP · INDIA · GROUP 3/3 vs IRELAND", headline: "Fell short. Lost by 17 runs.", score: 18, scoreText: "18/3", caption: "RUNS", isPersonalBest: false, stats: [{ label: "TARGET", value: "36" }, { label: "OVERS", value: "2.1" }, { label: "RUN RATE", value: "8.3" }, { label: "GROUP", value: "3RD · 2 PTS" }], hint: "Raise a hand for the next match", reward: { title: "YOU EARNED", xp: 92, coins: 23, detail: "Out of the RallyCade World Cup. Pick a country and try again.", levelUp: "LEVEL UP · Level 13 · +65 coins", milestones: ["Milestone: 25 innings · +40 XP · +20 coins"] } } });
    // The two results of the build 153 photos (a chase won, Nets), for
    // before/after pictures of the phone's scorecard.
    if (kind === "chaseWon") return normalizeState({ ...base, screen: "result", result: { mode: "STADIUM INNINGS", headline: "Chased it down! Won with 12 balls to spare.", score: 37, scoreText: "37/1", caption: "NEW PERSONAL BEST", isPersonalBest: true, stats: [{ label: "TARGET", value: "35" }, { label: "OVERS", value: "2.0" }, { label: "RUN RATE", value: "18.5" }], hint: "Raise a hand for another chase", reward: { title: "CHASE WON", xp: 160, coins: 39, detail: "Target beaten. Bonus included." } } });
    if (kind === "nets") return normalizeState({ ...base, screen: "result", result: { mode: "STADIUM INNINGS", headline: "Nets complete", score: 42, scoreText: "42", caption: "RUNS", isPersonalBest: false, stats: [{ label: "BALLS", value: "12" }, { label: "SCORING SHOTS", value: "10" }], hint: "Raise a hand for more Nets" } });
    if (kind === "cricketDuelHandoff") return normalizeState({ ...base, screen: "cricketDuelHandoff", cricketDuelHandoff: { target: 32, balls: 12, wickets: 3 } });
    if (kind === "cricketDuelResult") return normalizeState({ ...base, screen: "cricketDuelResult", cricketDuelResult: { headline: "PLAYER 2 WINS", margin: "BY 2 WICKETS · 1 BALL TO SPARE", winner: "second", firstRuns: 31, firstWickets: 3, secondRuns: 32, secondWickets: 1 } });
    if (kind === "timingCheck") return normalizeState({ ...base, screen: "timingCheck", timingCheck: { headline: "Mostly early", detail: "Your swings met the ball about a quarter of a second before it reached you.", verdicts: ["early", "littleEarly", "perfect", "early", "littleEarly", "noSwing"], lines: ["Balls 1 and 4 were early.", "Balls 2 and 5 were a little early.", "Ball 3 was perfect.", "Ball 6 had no swing.", "Wait for the ball to reach the crease before you swing."], note: "Raise both hands to play your innings" } });
    // ?preview=cupCelebration / clubCelebration / legendCelebration: a cup
    // won, its celebration over the result (receiver 66); ?preview=cupNext:
    // a cup match with the next match.
    if (kind === "cupCelebration" || kind === "clubCelebration" || kind === "legendCelebration") {
      const world = kind === "cupCelebration", legend = kind === "legendCelebration";
      return normalizeState({ ...base, sequence: 3, screen: "result", result: { mode: world ? "RALLYCADE WORLD CUP · INDIA · WORLD CHAMPIONS" : "STADIUM INNINGS",
        headline: "Chased it down! Won with 4 balls to spare.", score: 42, scoreText: "42/2", caption: "RUNS", isPersonalBest: false,
        stats: [{ label: "TARGET", value: "42" }, { label: "OVERS", value: "1.2" }, { label: "RUN RATE", value: "31.5" }], hint: "Raise a hand to bat again",
        reward: { title: world ? "RALLYCADE WORLD CUP WON" : "CLUB CUP WON", xp: 306, coins: 391, detail: world ? "World Champion · Trophy · India kit" : "Club Champion · Trophy · Gold kit" },
        celebration: world
          ? { id: "preview-world", trophy: "world", eyebrow: "RALLYCADE WORLD CUP · INDIA", title: "WORLD CHAMPIONS", subtitle: "Beat West Indies in the final · Medium",
              payee: "Asha", xp: 1060, coins: 615, matches: 5, memo: "RallyCade World Cup · India · 5 matches", note: "Includes the 300-coin prize · India kit",
              colors: ["#1A73E6", "#FF8C1F"], reduced: false, elapsed: 0, duration: 15000 }
          : { id: "preview-" + (legend ? "legend" : "club"), trophy: legend ? "legend" : "club", eyebrow: legend ? "CLUB CUP · LEGEND" : "CLUB CUP · EASY",
              title: legend ? "CLUB CHAMPION" : "CUP WINNERS", subtitle: legend ? "All 3 chases won on Legend" : "All 3 chases won", payee: "The champion",
              xp: legend ? 1090 : 418, coins: legend ? 405 : 212, matches: 3, memo: legend ? "Club Cup · Legend · 3 chases" : "Club Cup · Easy · 3 chases",
              note: legend ? "Includes the 90-coin prize · Champion gold kit" : "Includes the 90-coin prize", colors: [], reduced: false, elapsed: 0, duration: 15000 } } });
    }
    // ?preview=longCelebration: the cheque's longest words (a 16-letter name, thousands in words, the longest country).
    if (kind === "longCelebration") return normalizeState({ ...base, sequence: 3, screen: "result", result: { mode: "RALLYCADE WORLD CUP · AFGHANISTAN · WORLD CHAMPIONS",
      headline: "Chased it down!", score: 61, scoreText: "61/2", caption: "RUNS", isPersonalBest: false, stats: [], hint: "Raise a hand to bat again",
      celebration: { id: "preview-long", trophy: "world", eyebrow: "RALLYCADE WORLD CUP · AFGHANISTAN", title: "WORLD CHAMPIONS", subtitle: "Beat South Africa in the final · Legend",
        payee: "Venkatanarasimha", xp: 7777, coins: 3777, matches: 5, memo: "RallyCade World Cup · Afghanistan · 5 matches",
        note: "Includes the 300-coin prize · Afghanistan kit", colors: [], reduced: false, elapsed: 0, duration: 15000 } } });
    if (kind === "cupNext") return normalizeState({ ...base, screen: "result", result: { mode: "RALLYCADE WORLD CUP · INDIA · INTO THE SEMI-FINALS", headline: "Chased it down! Won with 6 balls to spare.", score: 29, scoreText: "29/1", caption: "RUNS", isPersonalBest: false, stats: [{ label: "TARGET", value: "29" }, { label: "OVERS", value: "1.0" }, { label: "RUN RATE", value: "29.0" }], hint: "Raise a hand for the semi-final", reward: { title: "YOU EARNED", xp: 207, coins: 81, detail: "Semi-final v Sri Lanka next, for India." }, nextMatch: { eyebrow: "NEXT MATCH · SEMI-FINAL", title: "India v Sri Lanka" } } });
    if (kind === "ready" || !kind) return normalizeState({ ...base, sequence: 1, screen: "ready" });
    // ?preview=welcome: the app-open welcome as the phone sends it (an evening, a 4-day streak).
    if (kind === "welcome" || kind === "welcomeShort") {
      return normalizeState({ ...base, sequence: 2, screen: "ready", welcome: kind === "welcome"
        ? { id: "preview1", kind: "full", reduced: false, elapsed: 0, end: 4950,
            lines: [{ text: "Welcome back! The crowd's been waiting.", at: 1650, duration: 2850 },
              { text: "Four days in a row. Keep the streak going!", at: 4800, duration: 2600 }] }
        : { id: "preview2", kind: "short", reduced: false, elapsed: 0, end: 2050, lines: [{ text: "Back at the crease!", at: 300, duration: 1300 }] } });
    }
    return normalizeState({ ...base, sequence: 1, screen: "ready" });
  }

  // Build 153, a Chromecast: "the text is way too large" — "FELL SHORT. LOST
  // BY 17 RUNS." filled two lines at 7vw over the score. The result headline
  // is sized by its length: as large as one line allows (at most 5.6vw),
  // two lines only for a long one, never more. Widths are estimated from the
  // rounded heavy type (uppercase averages ~0.66em, a space ~0.3em).
  const HEADLINE = { maxVw: 5.6, oneLineMinVw: 3.8, minVw: 2.8, widthVw: 84 };
  function estimateWidth(text, fontPx) {
    let ems = 0;
    for (const ch of String(text)) ems += ch === " " ? 0.3 : /[.,·:'!]/.test(ch) ? 0.34 : /[0-9]/.test(ch) ? 0.62 : 0.68;
    return ems * fontPx;
  }
  function wrapLines(text, fontPx, maxWidth) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const word of words) {
      const next = line ? line + " " + word : word;
      if (line && estimateWidth(next, fontPx) > maxWidth) { lines.push(line); line = word; } else { line = next; }
    }
    if (line) lines.push(line);
    return lines;
  }
  function resultHeadlineSize(text, viewportWidth) {
    const vw = viewportWidth / 100;
    const maxWidth = HEADLINE.widthVw * vw;
    const max = Math.min(HEADLINE.maxVw * vw, 120);
    for (let px = max; px >= HEADLINE.oneLineMinVw * vw; px -= 1) {
      if (wrapLines(text, px, maxWidth).length <= 1) return { fontPx: Math.floor(px), lines: 1 };
    }
    for (let px = HEADLINE.oneLineMinVw * vw; px >= HEADLINE.minVw * vw; px -= 1) {
      const lines = wrapLines(text, px, maxWidth).length;
      if (lines <= 2) return { fontPx: Math.floor(px), lines };
    }
    const px = Math.floor(HEADLINE.minVw * vw);
    return { fontPx: px, lines: wrapLines(text, px, maxWidth).length };
  }

  // The setup eyebrow with its target hidden for its reveal, or null.
  const TARGET_REVEAL_MS = 700;
  function hideTarget(line) {
    const value = String(line || "");
    // Tizen 4 throws on lookbehind even when the line has no target.
    const win = value.replace(/\d+ TO WIN/, "? TO WIN");
    if (win !== value) return win;
    const chase = value.replace(/CHASING \d+/, "CHASING ?");
    return chase === value ? null : chase;
  }

  // A failure as a phone may report it (docs/diagnostics.md): a stage and a fixed code, never the message.
  // `where` is one of the receiver's own words; an error adds only its class. The message stays in the phone's
  // log line. Phones show the category; the numbers on `stats` are separate and unchanged.
  const failureStages = {
    image: "asset", kit: "asset", atlas: "asset", manifest: "asset", card: "asset", picture: "asset",
    music: "audio", audio: "audio", play: "audio",
    script: "script", promise: "script",
  };
  const errorClasses = new Set(["typeerror", "rangeerror", "referenceerror", "syntaxerror", "securityerror", "quotaexceedederror",
    "networkerror", "aborterror", "notallowederror", "notsupportederror", "invalidstateerror", "encodingerror"]);
  function failureReport(where, error) {
    const word = /^[a-zA-Z][a-zA-Z0-9]{0,15}$/.test(String(where)) ? String(where).toLowerCase() : "other";
    const name = String((error && error.name) || "").toLowerCase();
    const code = /^code \d{1,2}\b/.test(String(error)) ? String(error).slice(5).split(" ")[0] : errorClasses.has(name) ? name : "failed";
    return { cat: failureStages[word] || "render", code: word + "_" + code };
  }

  // Receiver 83: the game a message on pickleball's channel leaves the TV on, from `current` ("cricket", "pickleball" or
  // null for none chosen): a view other than off, or a frame, is pickleball. Receiver 111 (Nov 23 2026, hpk8jqqg): its
  // view going off while pickleball is on is the player leaving pickleball (its results, then its home, then the
  // games), so the TV is back to no game chosen and the stadium's pictures it keeps load again; never while cricket is
  // on (a phone's channels say hello, and pickleball's view off, at every cast).
  function gameAfterPickleball(current, message) {
    if (!message || typeof message !== "object") return current;
    if ((message.t === "view" && message.v && message.v !== "off") || message.t === "f") return "pickleball";
    if (message.t === "view" && message.v === "off" && current === "pickleball") return null;
    return current;
  }

  return { RESULT_HINT, HANDOFF_NOTE, DUEL_RESULT_NOTE, TIMING_NOTE, tvLine, failureReport, clamp, normalizeJoints, normalizeState, normalizeWelcome, normalizeCelebration, normalizeNextMatch, normalizeLevel, levelLine,
    parseMessage, sampleState, resultHeadlineSize, estimateWidth,
    wrapLines, hideTarget, TARGET_REVEAL_MS, gameAfterPickleball, previewSportsAt };
});
