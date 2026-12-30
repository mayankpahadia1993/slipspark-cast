(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.RallycadeSpecials = api;
})(typeof window === "undefined" ? globalThis : window, function () {
  "use strict";
  // The "Specials in play" card at a game's start (Dec 1 2026, shared/career/specials-intro.json): the phone names
  // the special venue, gear and wind this game plays with, and the TV shows the same card over the stadium or the
  // court. The phone sends it on the game's own channel (cricket: the scene channel; pickleball: its own):
  //   show {t: "specials", on: 1, k, tag, title, items: [{id, name, lines}], ms}
  //   hide {t: "specials", on: 0, k}
  // The TV takes it down itself after `ms` (at most `tvSeconds`), so a phone that goes quiet never leaves it up.
  // Cheap on a Chromecast: the card's DOM is written once per show (textContent only), it fades with one
  // opacity/transform transition, and nothing runs between show and hide but one timer.
  const LIMITS = { items: 4, lines: 3, key: 64, tag: 16, title: 40, name: 40, line: 90, id: 64 };
  const DEFAULTS = { tag: "SPECIAL", title: "Specials in play", tvSeconds: 4, fadeMs: 300 };

  function clean(value, max) {
    if (typeof value !== "string") return "";
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
  }

  // A show message made safe, or null: at most 4 items of 3 lines, every string trimmed, an item without a name
  // or a line left out (no item, no card).
  function parseShow(message, tvSeconds) {
    if (!message || typeof message !== "object" || message.t !== "specials" || message.on !== 1) return null;
    const key = typeof message.k === "number" && Number.isFinite(message.k) ? String(message.k) : clean(message.k, LIMITS.key);
    if (!key || !Array.isArray(message.items)) return null;
    const items = [];
    for (const raw of message.items.slice(0, 16)) {
      if (items.length >= LIMITS.items) break;
      if (!raw || typeof raw !== "object") continue;
      const name = clean(raw.name, LIMITS.name);
      const lines = (Array.isArray(raw.lines) ? raw.lines.slice(0, 8) : []).map((line) => clean(line, LIMITS.line))
        .filter(Boolean).slice(0, LIMITS.lines);
      if (!name || !lines.length) continue;
      items.push({ id: clean(raw.id, LIMITS.id), name, lines });
    }
    if (!items.length) return null;
    const cap = Math.max(1, Number(tvSeconds) || DEFAULTS.tvSeconds) * 1000;
    const asked = Number(message.ms);
    const ms = Number.isFinite(asked) && asked > 0 ? Math.min(Math.max(asked, 500), cap) : cap;
    return { key, tag: clean(message.tag, LIMITS.tag) || DEFAULTS.tag, title: clean(message.title, LIMITS.title) || DEFAULTS.title, items, ms };
  }

  function createSpecials({ root, tvSeconds = DEFAULTS.tvSeconds, fadeMs = DEFAULTS.fadeMs, document: doc = null,
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) } = {}) {
    const page = doc || (root && root.ownerDocument) || (typeof document !== "undefined" ? document : null);
    let visible = false, key = null, timer = null, gone = null, shown = 0;

    function make(tagName, className, text) {
      const node = page.createElement(tagName);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    function draw(card) {
      while (root.firstChild) root.removeChild(root.firstChild);
      const panel = make("div", "sp-card");
      panel.appendChild(make("span", "sp-tag", card.tag));
      panel.appendChild(make("h2", "sp-title", card.title));
      const list = make("div", "sp-items");
      for (const item of card.items) {
        const row = make("div", "sp-item");
        if (item.id) row.dataset.id = item.id;
        row.appendChild(make("b", "sp-name", item.name));
        for (const line of item.lines) {
          const words = make("p", "sp-line");
          words.appendChild(make("i", "sp-bolt"));
          words.appendChild(make("span", "", line));
          row.appendChild(words);
        }
        list.appendChild(row);
      }
      panel.appendChild(list);
      root.appendChild(panel);
      root.dataset.count = String(card.items.length);
    }

    function arm(ms) {
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => { timer = null; hide(); }, ms);
    }

    function show(card) {
      if (gone !== null) { clearTimer(gone); gone = null; }
      if (visible && key === card.key) { arm(card.ms); return true; }
      draw(card);
      key = card.key; visible = true; shown += 1;
      root.hidden = false;
      root.removeAttribute && root.removeAttribute("aria-hidden");
      // The hidden attribute comes off first, the fade in on the next task (a style change in the same task would not
      // transition from the hidden state).
      root.dataset.on = "0";
      const token = shown;
      setTimer(() => { if (visible && token === shown) root.dataset.on = "1"; }, 20);
      arm(card.ms);
      return true;
    }

    function hide() {
      if (timer !== null) { clearTimer(timer); timer = null; }
      if (!visible) return false;
      visible = false; key = null;
      root.dataset.on = "0";
      if (root.setAttribute) root.setAttribute("aria-hidden", "true");
      const token = shown;
      if (gone !== null) clearTimer(gone);
      gone = setTimer(() => { gone = null; if (!visible && token === shown) root.hidden = true; }, fadeMs);
      return true;
    }

    // Returns true when the message was a specials message this module acted on.
    function handle(message) {
      if (!message || typeof message !== "object" || message.t !== "specials") return false;
      if (message.on === 1) {
        const card = parseShow(message, tvSeconds);
        return card ? show(card) : false;
      }
      if (message.on === 0) {
        const asked = typeof message.k === "number" ? String(message.k) : clean(message.k, LIMITS.key);
        if (!visible || asked !== key) return false;
        return hide();
      }
      return false;
    }

    root.hidden = true;
    root.dataset.on = "0";
    return {
      handle,
      // The game's view going off (its stadium or court) takes the card with it.
      clear: hide,
      get visible() { return visible; },
      get key() { return key; }
    };
  }

  return { LIMITS, DEFAULTS, parseShow, createSpecials };
});
