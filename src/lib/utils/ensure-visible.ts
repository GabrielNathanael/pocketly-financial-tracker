/**
 * Scroll a focused element into view, accounting for the mobile virtual keyboard.
 * On PWA/mobile, the keyboard can cover inputs even after scrollIntoView.
 *
 * Retries a few times because iOS Safari/PWA keyboard animation and
 * visualViewport resize settle late, and nested scroll containers may need
 * more than one pass to bring the field above the keyboard.
 */
export function ensureVisibleAboveKeyboard(el: HTMLElement, delay = 300) {
  const scroll = () => {
    if (!el.isConnected) return;
    const vv = window.visualViewport;
    if (vv) {
      const rect = el.getBoundingClientRect();
      const visibleTop = vv.offsetTop;
      const visibleBottom = vv.offsetTop + vv.height;
      const margin = 24;

      if (rect.bottom > visibleBottom - margin || rect.top < visibleTop + margin) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      return;
    }

    el.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const delays = delay > 0 ? [delay, delay + 180, delay + 420] : [0, 120, 300];
  for (const d of delays) {
    if (d <= 0) requestAnimationFrame(scroll);
    else window.setTimeout(scroll, d);
  }
}
