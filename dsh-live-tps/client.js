/**
 * Live output speed for the composer dock.
 *
 * The shipped ActivityPill reports a whole-session average: it adds a step's
 * tokens and decode time only when that step finishes, so the figure stands
 * still while the model generates. This entry reports the opposite reading —
 * the speed of the step streaming right now, over a short sliding window.
 *
 * The provider reports exact usage only when a step completes, so the live
 * figure is estimated from the characters received so far. It is prefixed with
 * an approximation sign; the shipped pill remains the exact figure.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-live-tps',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** Sliding window the reading spans, in milliseconds. */
    const WINDOW_MS = 2000;
    /** How often the idle sweep runs, in milliseconds. */
    const TICK_MS = 200;
    /** Silence after which the reading is withdrawn, in milliseconds. */
    const IDLE_MS = 1200;

    /**
     * Rough token weight of one code point: CJK runs near 1.6 characters per
     * token and latin near 3.7, so a mixed stream lands between the two.
     * @param character - one code point of streamed output.
     * @returns estimated tokens for that code point.
     */
    function tokenWeight(character) {
      const code = character.codePointAt(0);
      if (code < 0x80) {
        if (code === 0x20 || code === 0x0a || code === 0x09) return 0.16;
        return 0.27;
      }
      if (code >= 0x2e80 && code <= 0x9fff) return 0.62;
      if (code >= 0xf900 && code <= 0xfaff) return 0.62;
      if (code >= 0xff00 && code <= 0xffef) return 0.62;
      return 0.45;
    }

    /** @param text - streamed text. @returns its estimated token count. */
    function estimate(text) {
      let tokens = 0;
      for (const character of text) tokens += tokenWeight(character);
      return tokens;
    }

    /**
     * Tokens accumulated by the step streaming right now, or null when no step
     * is streaming. Reasoning and tool-call arguments count too: all of them
     * are generated tokens.
     * @param snapshot - the current Chat snapshot.
     * @returns estimated tokens, or null when idle.
     */
    function selectLiveTokens(snapshot) {
      if (snapshot === null || typeof snapshot !== 'object') return null;
      const legacy = snapshot.legacy;
      if (legacy === null || typeof legacy !== 'object') return null;
      const partial = legacy.partial;
      if (partial === null || typeof partial !== 'object') return null;
      const blocks = partial.blocks;
      if (!Array.isArray(blocks)) return null;
      let tokens = 0;
      for (const block of blocks) {
        if (block === null || typeof block !== 'object') continue;
        if (block.kind === 'text' || block.kind === 'reasoning') {
          if (typeof block.text === 'string') tokens += estimate(block.text);
          continue;
        }
        if (block.kind === 'tool-call') {
          if (typeof block.argsRaw === 'string') tokens += estimate(block.argsRaw);
        }
      }
      return tokens;
    }

    /**
     * Reading over the sliding window: the newest sample against the earliest
     * sample still inside the window. A span under 0.3 s cannot be told apart
     * from chunk-arrival jitter, so it yields no reading.
     * @param samples - ascending samples for the live step.
     * @param now - current wall clock, in milliseconds.
     * @returns tokens per second, or null when no fresh reading exists.
     */
    function readRate(samples, now) {
      if (samples.length === 0) return null;
      const newest = samples[samples.length - 1];
      if (now - newest.t > IDLE_MS) return null;
      let base = newest;
      for (let index = samples.length - 2; index >= 0; index -= 1) {
        const sample = samples[index];
        if (newest.t - sample.t <= WINDOW_MS) base = sample;
        else break;
      }
      const seconds = (newest.t - base.t) / 1000;
      if (seconds < 0.3) return null;
      const value = (newest.tokens - base.tokens) / seconds;
      if (!Number.isFinite(value) || value <= 0) return null;
      return value;
    }

    /** Stand-in selector when the dock did not hand this entry a Chat seat. */
    function useNoChat() {
      return null;
    }

    /**
     * One row per Session: the reading always describes the conversation the
     * composer belongs to.
     */
    function LiveRate(props) {
      const hook = typeof props.useChat === 'function' ? props.useChat : useNoChat;
      const current = hook(selectLiveTokens);
      const samples = React.useRef([]);
      const [, tick] = React.useState(0);

      React.useEffect(function () {
        if (typeof current !== 'number' || !Number.isFinite(current)) return;
        const list = samples.current;
        const now = Date.now();
        const last = list.length === 0 ? null : list[list.length - 1];
        if (last !== null && current < last.tokens) list.length = 0;
        list.push({ t: now, tokens: current });
        const floor = now - WINDOW_MS - IDLE_MS;
        while (list.length > 0 && list[0].t < floor) list.shift();
      }, [current]);

      React.useEffect(function () {
        const timer = setInterval(function () {
          const list = samples.current;
          if (list.length === 0) return;
          const newest = list[list.length - 1];
          if (Date.now() - newest.t > IDLE_MS) {
            list.length = 0;
            tick(function (value) { return value + 1; });
          }
        }, TICK_MS);
        return function () { clearInterval(timer); };
      }, []);

      const rate = readRate(samples.current, Date.now());
      if (rate === null) return null;
      const reading = rate >= 10 ? String(Math.round(rate)) : String(Math.round(rate * 10) / 10);
      return h('span', {
        'data-dsh-live-tps': '',
        title: 'Live output speed: 2 s sliding window, estimated from characters',
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '1px 8px',
          color: 'var(--dsw-alias-label-tertiary)',
          fontSize: '12px',
          lineHeight: '20px',
          whiteSpace: 'nowrap',
        },
      }, h('span', {
        'aria-hidden': true,
        style: {
          width: '6px',
          height: '6px',
          borderRadius: '999px',
          background: 'currentColor',
          opacity: 0.7,
        },
      }), '≈' + reading + ' tok/s');
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', function () {
          return ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'live-tps',
            order: 2,
          }, LiveRate);
        });
      },
    };
  },
});