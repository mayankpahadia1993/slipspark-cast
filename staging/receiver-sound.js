(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RallycadeSound = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";
  // Receiver 215 (Dec 29 2026, the owner: "In chromecast could we move the sound to the tv?"; docs/design/TV_SOUND.md): the
  // game's own sound from the TV. The phone still decides every sound; it names an effect this receiver ships, or sends a
  // commentator's or a chant's clip as bytes, with the moment of the game it belongs to. The TV plays it as its picture
  // reaches that moment, so the bat is heard as the TV shows it. A sender can never make the TV fetch anything.
  // Dec 30 2026 (the owner: "Get all sports fixed now"): every game's, one game's files held at a time.
  const NAMESPACE = "urn:x-cast:com.slipspark.sound", VERSION = 1;
  const LEASE_MS = 3000;
  // A shot this late (its message was held up) is dropped rather than heard out of place; nothing is planned further ahead.
  const LATE_MS = 400, AHEAD_MS = 5000;
  // A waiting shot is looked at again this often, this many times, and moved when its picture is at least this much sooner.
  const LOOK_EVERY_MS = 20, LOOKS = 4, SOONER_MS = 8;
  // A line waits this long for its next clip, then what is left of it is dropped.
  const CLIP_WAIT_MS = 1500;
  const MAX_CLIP_BYTES = 600000, MAX_CLIP_PARTS = 24, MAX_CLIPS = 24, MAX_SHOTS = 12;
  // shared/commentary/mix.json `duck` and `voice` (receiver-sound.test.cjs holds them equal).
  const DUCK = { floor: 0.125, attack: 0.03, release: 0.3 };
  const CLIP_GAP = 0.04, CUT_FADE = 0.12;
  // The apps' own files (scripts/cast-sounds.sh). WAV: a compressed file starts late, and a bat sound can't.
  const numbered = (name, count) => Array.from({ length: count }, (_, i) => name + (i + 1));
  const CROWD = ["applause", "cheer", "murmur", "ooh", "ovation"].map((name) => "pickleball-crowd-" + name);
  const PADDLE = [...numbered("pickleball-bounce-", 3), ...numbered("pickleball-net-", 2),
    ...["hard", "medium", "mistimed", "soft"].flatMap((name) => numbered("pickleball-paddle-" + name + "-", 3)), ...CROWD];
  const SPORTS = {
    cricket: [...["block", "good", "lofted", "middled", "mistimed", "nick"].flatMap((name) => numbered("bat-" + name + "-", 3)),
      ...numbered("bat-stumps-", 2), ...numbered("bat-thick-edge-", 3),
      ...["pitch", "applause", "cheer", "gasp", "groan", "murmur", "roar"].map((name) => "cricket-" + name)],
    pickleball: PADDLE,
    badminton: PADDLE,
    penalties: ["cricket-pitch", "pickleball-net-1", "pickleball-paddle-hard-1", ...CROWD],
    basketball: [...["bounce", "glass", "horn", "rim", "swish", "swish2"].map((name) => "basketball-" + name), "pickleball-crowd-applause", "pickleball-crowd-murmur"],
    boxing: ["boxing_bell_one", "boxing_bell_three", ...numbered("boxing_block_", 2), "boxing_clapper", ...numbered("boxing_head_heavy_", 3),
      ...numbered("boxing_head_light_", 3), ...numbered("boxing_mitt_", 3), "boxing_thud", "boxing_tick", ...numbered("boxing_whoosh_", 2),
      ...CROWD.filter((name) => !name.endsWith("applause"))]
  };
  // shared/cast/tv-sound.json `sports`: the crowd under each game, and how far the TV's crowd drops under the voice (Boxing's
  // phone sends its crowd and gloves already lowered).
  const RULES = { cricket: { bed: "cricket-murmur", duck: DUCK.floor } };
  Object.keys(SPORTS).filter((name) => name !== "cricket").forEach((name) => {
    RULES[name] = { bed: "pickleball-crowd-murmur", duck: name === "boxing" ? 1 : DUCK.floor };
  });
  // Each file is on the site once, in the folder of the game it was made for.
  const fileOf = (name) => "sounds/" + (/^bat-/.test(name) ? "cricket" : name.split(/[-_]/)[0]) + "/" + name + ".wav";
  const within = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

  // `makeContext`: an AudioContext, made on the first `warm` only (a TV that never plays a game's sound never opens one).
  // `load(path)`: a promise of the file's ArrayBuffer. `quiet(sport)`: a promise, kept once the pictures on their way are in.
  // `delayUntil(at, sport)`: ms until this TV's picture of that game shows the phone's moment `at` (negative when it is
  // past), null while the clocks are not known. `decode64`: base64 to an ArrayBuffer. `sports()`: the games this TV draws.
  function createPlayer({ makeContext, load, quiet = () => Promise.resolve(), delayUntil, send, decode64, sports = () => Object.keys(SPORTS), now = Date.now,
    setTimer = setTimeout, clearTimer = clearTimeout }) {
    let owner = null, id = null, sequence = -1, deadline = 0, lease = null;
    let context = null, master = null, fx = null, crowd = null, voiceBus = null;
    let sport = null, warming = 0, loading = false, playing = false;
    const buffers = new Map();       // effect name -> AudioBuffer
    const shots = new Set();
    let bed = null, bedLevel = 0;
    let chant = null;
    const clips = new Map();         // key -> { parts, count, bytes, buffer, failed, waiting }
    let lines = [], speaking = null, ducked = false, voiceTimer = null, lineToken = 0;
    const counts = { shots: 0, sooner: 0, late: 0, unknown: 0, lines: 0, dropped: 0, behind: 0, worst: 0 };

    function reply(t, extra) {
      if (owner) send(owner, Object.assign({ t, id, seq: sequence, time: now() }, extra || {}));
    }
    function open() {
      if (context) return;
      context = makeContext();
      master = context.createGain(); master.connect(context.destination);
      fx = context.createGain(); fx.connect(master);
      crowd = context.createGain(); crowd.connect(master);
      voiceBus = context.createGain(); voiceBus.connect(master);
    }
    function ramp(param, to, seconds, from) {
      const at = context.currentTime;
      param.cancelScheduledValues(at);
      param.setValueAtTime(from === undefined ? param.value : from, at);
      if (seconds > 0) param.linearRampToValueAtTime(to, at + seconds); else param.setValueAtTime(to, at);
    }
    function halt(entry, seconds) {
      if (!entry || entry.halted) return;
      entry.halted = true;
      try {
        if (seconds > 0) ramp(entry.gain.gain, 0, seconds);
        entry.source.stop(context.currentTime + Math.max(0, seconds || 0));
      } catch (_) { /* never started */ }
    }
    function start(buffer, bus, gain, { rate = 1, delay = 0, loop = false, ended } = {}) {
      const source = context.createBufferSource(), level = context.createGain();
      source.buffer = buffer; source.loop = loop; source.playbackRate.value = rate; level.gain.value = gain;
      source.connect(level); level.connect(bus);
      const entry = { source, gain: level, halted: false };
      source.onended = () => { source.disconnect(); level.disconnect(); if (ended) ended(entry); };
      source.start(context.currentTime + Math.max(0, delay));
      return entry;
    }
    const wait = (at) => {
      if (!Number.isFinite(at)) return 0;
      const ms = delayUntil(at, sport);
      return Number.isFinite(ms) ? ms : 0;
    };

    // MARK: The crowd under the voice

    function duck(on) {
      if (ducked === on || !context) return;
      ducked = on;
      ramp(crowd.gain, on ? RULES[sport].duck : 1, on ? DUCK.attack : DUCK.release);
    }

    // MARK: The commentator

    function settleVoice() {
      if (!speaking && !lines.length) duck(false);
    }
    function dropLine(line) { line.keys.slice(line.next).forEach((key) => clips.delete(key)); }
    function nextPiece() {
      clearTimer(voiceTimer); voiceTimer = null;
      if (speaking || !playing) return;
      const line = lines[0];
      if (!line) { settleVoice(); return; }
      if (line.next >= line.keys.length) { lines.shift(); nextPiece(); return; }
      const token = lineToken, key = line.keys[line.next], clip = clips.get(key);
      if (!clip || !clip.buffer) {
        if (!clip || !clip.failed) {
          const left = line.waitUntil - now();
          if (left > 0) { voiceTimer = setTimer(() => { if (token === lineToken) nextPiece(); }, left); return; }
        }
        // Its clip never came, or would not decode: the rest of a sentence without it makes no sense.
        counts.dropped += 1;
        dropLine(line); lines.shift(); nextPiece(); return;
      }
      const index = line.next;
      line.next += 1;
      clips.delete(key);
      duck(true);
      speaking = start(clip.buffer, voiceBus, line.gain, { delay: index > 0 ? CLIP_GAP : 0, ended: (entry) => {
        if (speaking !== entry) return;
        speaking = null;
        line.waitUntil = now() + CLIP_WAIT_MS;
        nextPiece();
      } });
      speaking.line = line; speaking.index = index;
    }
    function hush(seconds) {
      lineToken += 1;
      clearTimer(voiceTimer); voiceTimer = null;
      lines.forEach(dropLine); lines = [];
      const last = speaking; speaking = null;
      halt(last, seconds);
      duck(false);
    }
    function say(message) {
      const keys = message.k;
      if (!Array.isArray(keys) || !keys.length || keys.length > 12 || !keys.every((k) => typeof k === "string" && k.length > 0 && k.length <= 80)
          || !within(message.g, 0, 1)) return;
      // A result interrupts what is being said; `w` waits for it (CricketCommentary.playRecorded).
      if (message.w !== 1) {
        const kept = new Set(keys);
        const waitingClips = new Map(Array.from(clips).filter(([key]) => kept.has(key)));
        hush(0.02);
        waitingClips.forEach((clip, key) => clips.set(key, clip));
      }
      lines.push({ keys: keys.slice(), next: 0, gain: message.g, ball: message.ball === 1,
        essential: within(message.ess, 0, keys.length) ? message.ess : 0, waitUntil: now() + CLIP_WAIT_MS });
      counts.lines += 1;
      nextPiece();
    }
    // The next ball is on its way: what is left of the last one's line fades, except the call itself.
    function cut() {
      lines = lines.filter((line) => {
        if (!line.ball) return true;
        const keep = Math.max(line.next, line.essential);
        line.keys.slice(keep).forEach((key) => clips.delete(key));
        line.keys = line.keys.slice(0, keep);
        return line.next < line.keys.length || (speaking && speaking.line === line);
      });
      if (speaking && speaking.line.ball && speaking.index >= speaking.line.essential) {
        const last = speaking;
        last.line.keys = last.line.keys.slice(0, last.line.next);
        halt(last, CUT_FADE);      // `ended` moves on to whatever waits.
      }
    }
    function clip(message) {
      const { k, i, n, d } = message;
      if (typeof k !== "string" || !k.length || k.length > 80 || !Number.isInteger(i) || !Number.isInteger(n) || n < 1 || n > MAX_CLIP_PARTS
          || i < 0 || i >= n || typeof d !== "string") return;
      let entry = clips.get(k);
      if (!entry || entry.count !== n || entry.buffer || entry.failed) {
        while (clips.size >= MAX_CLIPS) clips.delete(clips.keys().next().value);
        entry = { parts: new Array(n), got: 0, count: n, bytes: 0, buffer: null, failed: false };
        clips.set(k, entry);
      }
      if (entry.parts[i]) return;
      let part;
      try { part = decode64(d); } catch (_) { entry.failed = true; nextPiece(); return; }
      entry.parts[i] = part; entry.got += 1; entry.bytes += part.byteLength;
      if (entry.bytes > MAX_CLIP_BYTES) { entry.failed = true; entry.parts = []; nextPiece(); return; }
      if (entry.got < n || !context) return;
      const whole = new Uint8Array(entry.bytes);
      let offset = 0;
      entry.parts.forEach((p) => { whole.set(new Uint8Array(p), offset); offset += p.byteLength; });
      entry.parts = [];
      const done = (buffer) => { entry.buffer = buffer; if (chant && chant.key === k && !chant.entry) playChant(); nextPiece(); };
      const failed = () => { entry.failed = true; nextPiece(); };
      try { Promise.resolve(context.decodeAudioData(whole.buffer)).then(done, failed); } catch (_) { failed(); }
    }

    // MARK: The crowd's chant

    function stopChant(seconds) {
      if (!chant) return;
      halt(chant.entry, seconds);
      clips.delete(chant.key);
      chant = null;
    }
    function playChant() {
      const waiting = chant, held = clips.get(waiting.key);
      if (!held || !held.buffer) return;
      clips.delete(waiting.key);
      waiting.entry = start(held.buffer, crowd, waiting.gain, { delay: Math.max(0, wait(waiting.at)) / 1000,
        ended: () => { if (chant === waiting) chant = null; } });
    }

    // MARK: Effects and the bed

    function shot(message) {
      const { n, g, r = 1, at } = message;
      if (typeof n !== "string" || !within(g, 0, 1) || !within(r, 0.5, 2)) return;
      const buffer = buffers.get(n);
      if (!buffer) { counts.unknown += 1; return; }
      const delay = wait(at);
      if (delay < -LATE_MS || delay > AHEAD_MS) { counts.late += 1; return; }
      if (shots.size >= MAX_SHOTS) { const oldest = shots.values().next().value; shots.delete(oldest); oldest.halt(0.02); }
      counts.shots += 1;
      const entry = { shot: null, halted: false };
      const begin = (ms) => start(buffer, message.crowd === 1 ? crowd : fx, g, { rate: r, delay: ms / 1000, ended: (ended) => { if (entry.shot === ended) shots.delete(entry); } });
      entry.halt = (seconds) => { entry.halted = true; halt(entry.shot, seconds); };
      entry.shot = begin(delay);
      shots.add(entry);
      // Planned at once, so a busy page can't make it late; then looked at again, because the picture may come sooner than
      // its usual delay (a paddle's contact is drawn the moment it arrives, a frame after its sound: playout.until).
      let due = now() + delay;
      const settle = (behind) => { counts.behind += behind; counts.worst = Math.max(counts.worst, behind); };
      if (delay <= SOONER_MS || message.crowd === 1) { settle(Math.max(0, -delay)); return; }
      let looks = 0;
      (function look() {
        setTimer(() => {
          if (entry.halted || !playing || now() >= due - SOONER_MS) { settle(0); return; }
          const left = wait(at);
          if (left < due - now() - SOONER_MS) {
            const old = entry.shot;
            entry.shot = begin(left); halt(old, 0);
            due = now() + left;
            counts.sooner += 1;
            if (left <= 0) { settle(-left); return; }
          }
          if (++looks < LOOKS) look(); else settle(0);
        }, LOOK_EVERY_MS);
      })();
    }
    function setBed(level, seconds) {
      if (!within(level, 0, 1)) return;
      const buffer = buffers.get(RULES[sport].bed);
      if (level === bedLevel || !buffer) return;
      const fade = within(seconds, 0, 10) ? seconds : 0.2;
      bedLevel = level;
      if (level === 0) { halt(bed, Math.max(0.02, fade)); bed = null; return; }
      if (!bed) bed = start(buffer, crowd, 0, { loop: true });
      ramp(bed.gain.gain, level, fade);
    }

    // MARK: One phone's lease

    function stop(seconds = 0) {
      clearTimer(lease); lease = null;
      const was = playing;
      playing = false;
      if (!context) return;
      hush(seconds); stopChant(seconds);
      clips.clear();
      shots.forEach((entry) => entry.halt(seconds)); shots.clear();
      halt(bed, seconds); bed = null; bedLevel = 0;
      if (was) reply("sound", { on: 0 });
    }
    function renew(expires) {
      deadline = Math.min(expires, now() + LEASE_MS);
      clearTimer(lease);
      lease = setTimer(function lapse() {
        if (now() >= deadline) stop(0.2); else lease = setTimer(lapse, deadline - now());
      }, Math.max(0, deadline - now()));
    }
    // Every effect decoded before the first ball, so none costs a frame of the game (the phone keeps the sound until then).
    // Another game's are let go first: a TV has little memory, and its own copies come back quickly.
    function warm(wanted) {
      const names = Object.prototype.hasOwnProperty.call(SPORTS, wanted) && sports().includes(wanted) ? SPORTS[wanted] : null;
      if (!names) { reply("sound-error", { code: "sound_sport" }); return; }
      if (sport === wanted && loading) return;
      if (sport === wanted && names.every((name) => buffers.has(name)) && context && context.state === "running") { reply("loaded", { sport }); return; }
      if (sport !== wanted) stop(0.2);
      const token = ++warming;
      loading = true;
      sport = wanted;
      const fail = (code) => { if (token !== warming) return; loading = false; stop(); sport = null; reply("sound-error", { code }); };
      try { open(); } catch (_) { fail("sound_context"); return; }
      const needed = new Set(names);
      Array.from(buffers.keys()).forEach((name) => { if (!needed.has(name)) buffers.delete(name); });
      const began = now();
      const one = (name) => (buffers.has(name) ? Promise.resolve() : load(fileOf(name))
        .then((bytes) => context.decodeAudioData(bytes)).then((buffer) => { if (token === warming) buffers.set(name, buffer); }));
      // Three at a time: the game's pictures share the TV's connection.
      const queue = names.slice();
      const lane = () => (queue.length && token === warming ? one(queue.shift()).then(lane) : Promise.resolve());
      Promise.all([Promise.resolve(context.resume ? context.resume() : undefined), quiet(wanted).then(() => Promise.all([lane(), lane(), lane()]))]).then(() => {
        if (token !== warming) return;
        if (context.state && context.state !== "running") { fail("sound_blocked"); return; }
        loading = false;
        reply("loaded", { sport, ms: now() - began });
      }, () => fail("sound_load"));
    }

    function handle(sender, raw) {
      let message;
      try { message = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (_) { return; }
      if (!message || typeof message.id !== "string" || !message.id || message.id.length > 64) return;
      if (message.t === "hello" && message.v === VERSION) {
        if (owner !== sender || id !== message.id) { stop(); owner = sender; id = message.id; sequence = -1; }
        reply("ready", { v: VERSION, sent: message.sent, sports: sports() });
        return;
      }
      if (owner !== sender || id !== message.id) return;
      const { seq, expires } = message;
      if (!Number.isInteger(seq) || seq <= sequence || !Number.isFinite(expires)) return;
      sequence = seq;
      if (message.t === "stop") { stop(within(message.fade, 0, 5) ? message.fade : 0); return; }
      if (expires <= now()) { counts.late += 1; return; }
      if (message.t === "warm") { warm(message.sport); return; }
      // Everything else plays, and only once this sport is loaded.
      if (!context || loading || !sport) return;
      if (message.t === "keep") {
        playing = true;
        renew(expires);
        setBed(message.bed, message.fade);
        reply("sound", { on: 1, state: context.state, counts: Object.assign({}, counts) });
        return;
      }
      if (!playing) return;
      switch (message.t) {
        case "play": shot(message); break;
        case "clip": clip(message); break;
        case "say": say(message); break;
        case "cut": cut(); break;
        case "hush": hush(0.05); break;
        // The innings is over: its bat, crowd and chant fade; the commentator's closing line carries on (as on the phone).
        case "settle": {
          const fade = within(message.fade, 0, 5) ? message.fade : 0;
          shots.forEach((entry) => entry.halt(fade)); stopChant(fade);
          break;
        }
        case "chant":
          if (typeof message.k !== "string" || !within(message.g, 0, 1)) break;
          stopChant(0.05);
          chant = { key: message.k, gain: message.g, at: message.at, entry: null };
          playChant();
          break;
        case "chant-fade": stopChant(within(message.fade, 0, 10) ? message.fade : 0); break;
        default: break;
      }
    }
    return { handle, stop, counts,
      // Whether that game's sound is this TV's with the phone now on it (the tip that sends the player to the phone's).
      plays(name) { return owner !== null && sports().includes(name); },
      disconnected(sender) { if (sender === owner) { stop(0.2); owner = null; id = null; } },
      get state() { return { playing, sport, loaded: buffers.size, shots: shots.size, bed: bedLevel, speaking: !!speaking, lines: lines.length, ducked, clips: clips.size, chant: !!chant }; } };
  }
  // The files' bytes, from the TV's own copies (`keptFile`). `scene` gives the stadium, which keeps them, or null on a TV
  // without one.
  function fileLoader(scene) {
    const place = (path) => { const stadium = scene(); return stadium && stadium.keptFile ? stadium.keptFile(path) : Promise.resolve(path); };
    return (path) => place(path).then((url) => fetch(url)).then((response) => {
      if (!response.ok) throw new Error("fetch " + path);
      return response.arrayBuffer();
    });
  }
  // Kept once the game's own pictures on their way are in (`busy(sport)`, looked at four times a second, and quiet for
  // half a second), or after `limit` ms: an innings' or a match's pictures come before its sounds.
  function picturesFirst(busy, { limit = 10000, every = 250, setTimer = setTimeout, now = Date.now } = {}) {
    return (sport) => new Promise((resolve) => {
      const until = now() + limit;
      let still = 0;
      (function look() {
        still = busy(sport) ? 0 : still + 1;
        if (still > 2 || now() >= until) resolve(); else setTimer(look, every);
      })();
    });
  }

  return { NAMESPACE, VERSION, LEASE_MS, LATE_MS, DUCK, CLIP_GAP, CUT_FADE, SPORTS, RULES, fileOf, createPlayer, fileLoader, picturesFirst };
});
