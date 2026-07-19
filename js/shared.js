/**
 * Number Line — cross-window message bus.
 *
 * Uses window-to-window `postMessage` between the controller and the game
 * window it opens. This works when the files are opened directly from disk
 * (file://) as well as when served over http, so no local server is required.
 *
 * `connect(getTarget)` — getTarget() returns the window to send messages to
 * (the game window from the controller, or window.opener from the game window).
 */
const GameBus = {
  TAG: "numberline-v1",

  connect(getTarget) {
    const resolveTarget = typeof getTarget === "function" ? getTarget : () => null;
    const handlers = [];

    window.addEventListener("message", (event) => {
      const data = event.data;
      if (!data || data.__numberline !== this.TAG) return;
      handlers.forEach((handler) => handler(data.payload));
    });

    return {
      send(message) {
        const target = resolveTarget();
        if (target && !target.closed) {
          target.postMessage({ __numberline: GameBus.TAG, payload: message }, "*");
        }
      },
      onMessage(handler) {
        if (typeof handler === "function") handlers.push(handler);
      },
    };
  },
};
