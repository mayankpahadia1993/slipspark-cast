(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RallycadeSound = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";
  // Receiver 206 (Dec 29 2026, the owner: "In chromecast could we move the sound to the tv?"; docs/design/TV_SOUND.md): the
  // game's own sound from the TV. The phone still decides every sound; it names an effect this receiver ships, or sends a
  // commentator's or a chant's clip as bytes, with the moment of the game it belongs to. The TV plays it as its picture
  // reaches that moment, so the bat is heard as the TV shows it. A sender can never make the TV fetch anything.
  const NAMESPACE = "urn:x-cast:com.slipspark.sound", VERSION = 1;
  const LEASE_MS = 3000;
  // A shot this late (its message was held up) is dropped rather than heard out of place; nothing is planned further ahead.
  const LATE_MS = 400, AHEAD_MS = 5000;
  // A line waits this long for its next clip, then what is left of it is dropped.
  const CLIP_WAIT_MS = 1500;
  const MAX_CLIP_BYTES = 600000, MAX_CLIP_PARTS = 24, MAX_CLIPS = 24, MAX_SHOTS = 12;
  // shared/commentary/mix.json `duck` and `voice` (receiver-sound.test.cjs holds them equal).
  const DUCK = { floor: 0.125, attack: 0.03, release: 0.3 };
  const CLIP_GAP = 0.04, CUT_FADE = 0.12;
  // SlipSpark/Resources/CricketAudio, copied byte for byte. WAV: a compressed file starts late, and a bat sound can't.
  const SPORTS = {
    cricket: ["bat-block-1", "bat-block-2", "bat-block-3", "bat-good-1", "bat-good-2", "bat-good-3", "bat-lofted-1", "bat-lofted-2",
      "bat-lofted-3", "bat-middled-1", "bat-middled-2", "bat-middled-3", "bat-mistimed-1", "bat-mistimed-2", "bat-mistimed-3",
      "bat-nick-1", "bat-nick-2", "bat-nick-3", "bat-stumps-1", "bat-stumps-2", "bat-thick-edge-1", "bat-thick-edge-2",
      "bat-thick-edge-3", "cricket-pitch", "cricket-applause", "cricket-cheer", "cricket-gasp", "cricket-groan", "cricket-murmur",
      "cricket-roar"]
  };
  const within = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

  // `makeContext`: an AudioContext, made on the first `warm` only (a TV that never plays a game's sound never opens one).
  // `load(path)`: a promise of the file's ArrayBuffer. `delayUntil(at)`: ms until this TV's picture shows the phone's
  // moment `at` (negative when it is past), null while the clocks are not known. `decode64`: base64 to an ArrayBuffer.
  function createPlayer({ makeContext, load, delayUntil, send, decode64, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let owner = null, id = null, sequence = -1, deadline = 0, lease = null;
    let context = null, master = null, fx = null, crowd = null, voiceBus = null;
    let sport = null, warming = 0, playing = false;
    const buffers = new Map();       // effect name -> AudioBuffer
    const shots = new Set();
    let bed = null, bedLevel = 0;
    let chant = null;
    const clips = new Map();         // key -> { parts, count, bytes, buffer, failed, waiting }
    let lines = [], speaking = null, ducked = false, voiceTimer = null, lineToken = 0;
    const counts = { shots: 0, late: 0, unknown: 0, lines: 0, dropped: 0, behind: 0, worst: 0 };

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
      const ms = delayUntil(at);
      return Number.isFinite(ms) ? ms : 0;
    };

    // MARK: The crowd under the voice

    function duck(on) {
      if (ducked === on || !context) return;
      ducked = on;
      ramp(crowd.gain, on ? DUCK.floor : 1, on ? DUCK.attack : DUCK.release);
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
      if (shots.size >= MAX_SHOTS) { const oldest = shots.values().next().value; shots.delete(oldest); halt(oldest, 0.02); }
      counts.shots += 1;
      // How far after its picture a shot started (ms): what a home TV's test reads.
      const behind = Math.max(0, -delay);
      counts.behind += behind; counts.worst = Math.max(counts.worst, behind);
      shots.add(start(buffer, message.crowd === 1 ? crowd : fx, g, { rate: r, delay: delay / 1000, ended: (entry) => shots.delete(entry) }));
    }
    function setBed(level, seconds) {
      if (!within(level, 0, 1)) return;
      const buffer = buffers.get("cricket-murmur");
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
      shots.forEach((entry) => halt(entry, seconds)); shots.clear();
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
    function warm(wanted) {
      const names = Object.prototype.hasOwnProperty.call(SPORTS, wanted) ? SPORTS[wanted] : null;
      if (!names) { reply("sound-error", { code: "sound_sport" }); return; }
      if (sport === wanted && buffers.size === names.length && context && context.state === "running") { reply("loaded", { sport }); return; }
      if (warming && sport === wanted) return;
      const token = ++warming;
      sport = wanted;
      const fail = (code) => { if (token !== warming) return; warming = 0; sport = null; stop(); reply("sound-error", { code }); };
      try { open(); } catch (_) { fail("sound_context"); return; }
      const began = now();
      const one = (name) => (buffers.has(name) ? Promise.resolve() : load("sounds/" + wanted + "/" + name + ".wav")
        .then((bytes) => context.decodeAudioData(bytes)).then((buffer) => { buffers.set(name, buffer); }));
      // Three at a time: the stadium's pictures share the TV's connection.
      const queue = names.slice();
      const lane = () => (queue.length && token === warming ? one(queue.shift()).then(lane) : Promise.resolve());
      Promise.all([Promise.resolve(context.resume ? context.resume() : undefined), lane(), lane(), lane()]).then(() => {
        if (token !== warming) return;
        if (context.state && context.state !== "running") { fail("sound_blocked"); return; }
        warming = 0;
        reply("loaded", { sport, ms: now() - began });
      }, () => fail("sound_load"));
    }

    function handle(sender, raw) {
      let message;
      try { message = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (_) { return; }
      if (!message || typeof message.id !== "string" || !message.id || message.id.length > 64) return;
      if (message.t === "hello" && message.v === VERSION) {
        if (owner !== sender || id !== message.id) { stop(); owner = sender; id = message.id; sequence = -1; }
        reply("ready", { v: VERSION, sent: message.sent, sports: Object.keys(SPORTS) });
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
      if (!context || warming || !sport) return;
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
          shots.forEach((entry) => halt(entry, fade)); stopChant(fade);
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
    return { handle, stop, counts, disconnected(sender) { if (sender === owner) { stop(0.2); owner = null; id = null; } },
      get state() { return { playing, sport, loaded: buffers.size, shots: shots.size, bed: bedLevel, speaking: !!speaking, lines: lines.length, ducked, clips: clips.size, chant: !!chant }; } };
  }
  return { NAMESPACE, VERSION, LEASE_MS, LATE_MS, DUCK, CLIP_GAP, CUT_FADE, SPORTS, createPlayer };
});
