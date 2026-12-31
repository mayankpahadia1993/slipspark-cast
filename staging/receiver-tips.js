(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RallycadeTips = api;
})(typeof self === "undefined" ? this : self, function () {
  "use strict";
  // The line under "Getting the TV ready" (shared/tv/loading-tips.json, which says what may stand here and why). The
  // words are a copy of that file's, so the TV fetches nothing more while it loads; receiver-tips.test.cjs holds the
  // two together. Pure: which line at which moment. receiver.js draws it.
  const SECONDS = 6;
  const LABELS = {"tip": "TIP", "know": "GOOD TO KNOW"};
  const LINES = [
    {"id": "cricket-feet", "kind": "tip", "games": ["cricket"], "text": "Feet in view? Step forward to full balls and back to short ones for more runs."},
    {"id": "cricket-softer", "kind": "tip", "games": ["cricket"], "text": "Not sure of the timing? Swing softer. Big mistimed swings can be caught."},
    {"id": "cricket-wickets", "kind": "know", "games": ["cricket"], "text": "Wickets you bowl yourself earn coins. Skipped balls don’t."},
    {"id": "cricket-late-cut", "kind": "tip", "games": ["cricket"], "text": "Play a cut late and it can run away for four."},
    {"id": "cricket-saved", "kind": "know", "games": ["cricket"], "text": "Your match saves after every ball. You can finish it later."},
    {"id": "pickleball-out", "kind": "tip", "games": ["pickleball"], "text": "Ball flying long? Don’t swing. If it lands out, you win the rally."},
    {"id": "pickleball-speed", "kind": "tip", "games": ["pickleball"], "text": "Swing slowly to drop it short. Swing fast at a high ball to smash."},
    {"id": "pickleball-legend", "kind": "know", "games": ["pickleball"], "text": "Legend pays five times what Easy does."},
    {"id": "pickleball-middle", "kind": "tip", "games": ["pickleball"], "text": "Timing a bit off? Aim nearer the middle. Wide shots miss more."},
    {"id": "pickleball-eleven", "kind": "know", "games": ["pickleball"], "text": "Only games to 11 count for Most wins and Best win streak."},
    {"id": "pickleball-length", "kind": "know", "games": ["pickleball"], "text": "A game to 11 pays twice as much as a game to 5."},
    {"id": "soccer-sides", "kind": "tip", "games": ["penalties"], "text": "Keep changing sides. The keeper remembers your last three kicks."},
    {"id": "soccer-reach", "kind": "tip", "games": ["penalties"], "text": "In goal, a full arm reach is a full dive. Stay on your feet."},
    {"id": "soccer-hips", "kind": "know", "games": ["penalties"], "text": "On Easy and Medium, the kicker’s hips show where the ball will go."},
    {"id": "soccer-firm", "kind": "tip", "games": ["penalties"], "text": "Kick firmly. A slow ball gives the keeper time to see it."},
    {"id": "soccer-over", "kind": "tip", "games": ["penalties"], "text": "Using the camera? Too much power can send a high kick over."},
    {"id": "soccer-wait", "kind": "know", "games": ["penalties"], "text": "Take your time. The kicker only runs up once you kick."},
    {"id": "learns-timing", "kind": "know", "games": ["cricket", "pickleball"], "text": "The game learns your timing on each screen. Give it a few balls."},
    {"id": "game-mode", "kind": "tip", "text": "For quicker reactions, turn on Game Mode on your TV."},
    {"id": "phone-sound", "kind": "know", "chromecast": true, "phoneSound": true, "text": "Game sound comes from your phone. Turn it up."}
  ];

  // The nth line of a wait that began at `clock` (milliseconds since 1970). The minute picks the first one, so the
  // phone and the TV open on the same line without a message between them. A line the TV may not show is stepped over.
  function pick(game, chromecast, clock, elapsed, tvSound = false) {
    const lines = LINES.filter(line => !line.games || line.games.includes(game));
    if (!lines.length) return null;
    const minute = Math.max(0, Math.floor(clock / 60000)), count = lines.length;
    const start = (3 * minute + Math.floor(minute / count)) % count;
    const told = lines.slice(start).concat(lines.slice(0, start)).filter(line => (chromecast || !line.chromecast) && !(tvSound && line.phoneSound));
    return told.length ? told[Math.max(0, Math.floor(elapsed / (SECONDS * 1000))) % told.length] : null;
  }
  return { SECONDS, LABELS, LINES, pick };
});
