/**
 * What scrolls: the screen beside the rail (`data-scroller`, web/src/dashboard.tsx), never the document. After the
 * keyboard closes, iOS can leave the visible area short and offset until the app is rotated or quit (WebKit
 * FB19889436); then whatever is fixed or sticky over a scrolled document is drawn too high, the tab bar mid-screen,
 * and taps land on the wrong thing. Over a document that has not scrolled, it is drawn where it belongs. A page
 * without the frame (signing in, the specimen) scrolls the document.
 */
export const scroller = (): HTMLElement => document.querySelector<HTMLElement>('[data-scroller]') ?? document.documentElement;

/** Where the scroller's `scroll` events are sent: the window, when it is the document. */
export const scrollEvents = (el: HTMLElement): HTMLElement | Window => (el === document.documentElement ? window : el);

/**
 * Puts the scroller at `y`. By `scrollTop`, not `scrollTo`: on an iPhone Duo back from the background, WebKit ignores
 * `scrollTo(0, 0)` on a scrolled element until something else moves it.
 */
export const scrollToY = (y: number): void => {
  scroller().scrollTop = y;
};
