/**
 * Scroll a focused element into view, accounting for the mobile virtual keyboard.
 * On PWA/mobile, the keyboard can cover inputs even after scrollIntoView.
 */
export function ensureVisibleAboveKeyboard(el: HTMLElement, delay = 300) {
  const scroll = () => {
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

  if (delay > 0) {
    setTimeout(scroll, delay);
  } else {
    requestAnimationFrame(scroll);
  }
}
