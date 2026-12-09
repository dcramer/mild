import { createHash } from 'node:crypto';

/** The dashboard's colours (`--background`, `--foreground`, `--supporting`, `--border`, `--highlight`, `--highlight-ink` in web/src/index.css), which the frame cannot read from the page. */
export const INK = { background: '#141413', foreground: '#f3f1eb', muted: '#b4b2a9', border: '#32322d', highlight: '#ffe033', highlightInk: '#111110' };

const lightness = (hex: string) => {
  const channels = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return (Math.max(...channels) + Math.min(...channels)) / 2;
};

/**
 * The one script a message's frame runs, Mild's own: the frame's policy allows it by its hash and nothing else, and the
 * cleaner strips every script the mail brings. It runs in the sandbox, with no origin of its own and no network, so even
 * mail that got a script past both could reach neither the dashboard nor anywhere else.
 *
 * It does what a mail app does to a message before showing it: darkens mail designed for white paper, folds the history
 * a reply quotes under it behind •••, scales mail written wider than the column down to fit, and tells the page how tall
 * the message is (whether it asked for images it did not get, and whether it is on paper, which Show original colours
 * shows as sent), so the frame is as tall as the message, whatever height its template sets, and the page scrolls as one. Told by the page the words a search
 * found it by (`{ sift: 'mark', words }`), it marks each in its text, whole, case and accents aside, as Gmail does.
 *
 * Darkening is done as the mail apps that darken mail do it (Outlook, Gmail's apps), not by inverting the whole page,
 * which turns photographs into negatives: the sender's own dark styles are switched on (the cleaner turns them off,
 * `asLight`), then each colour still drawn light is turned dark, keeping its hue, from the colours as the browser
 * resolved them, so inline styles, `bgcolor` and style sheets are all caught alike. Text is lightened only over a
 * background that ended up dark. Images are left as sent. The frame's address ending `#original` shows it all as sent, and changing it switches without a reload.
 *
 * It runs before the message is parsed, so what it takes from `document` is the browser's own: an image named
 * `createElement` would replace `document.createElement` once parsed. Plain JavaScript, not a function's source,
 * which a bundler would rewrite with helpers from outside it.
 */
export const FRAME_SCRIPT = `(() => {
  const root = document.documentElement;
  const create = document.createElement.bind(document);
  const walk = document.createTreeWalker.bind(document);
  const range = document.createRange.bind(document);
  const on = document.addEventListener.bind(document);
  const sheets = document.styleSheets;
  const computed = window.getComputedStyle.bind(window);
  const up = window.parent;
  // The dashboard's ground (--background) and ink (--foreground), as HSL lightness.
  const GROUND = ${lightness(INK.background)};
  const INK = ${lightness(INK.foreground)};
  const rgb = (value) => {
    const m = /^rgba?\\(([^)]*)\\)$/.exec(value);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return [r, g, b].some((c) => !Number.isFinite(c)) || !Number.isFinite(a) ? null : { r, g, b, a };
  };
  const linear = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const luminance = ({ r, g, b }) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  // Lightness moved to \`to(l)\` and chroma scaled by \`keep\` (as far as the new lightness allows), hue kept.
  const relit = ({ r, g, b, a }, to, keep = 1) => {
    const [R, G, B] = [r / 255, g / 255, b / 255];
    const max = Math.max(R, G, B);
    const min = Math.min(R, G, B);
    const d = max - min;
    const l = (max + min) / 2;
    const h = d === 0 ? 0 : max === R ? (((G - B) / d) % 6 + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    const L = to(l);
    const c = Math.min(d * keep, 1 - Math.abs(2 * L - 1));
    const x = c * (1 - Math.abs((h % 2) - 1));
    const [p, q, t] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
    const v = (n) => Math.round((n + L - c / 2) * 255);
    return { r: v(p), g: v(q), b: v(t), a };
  };
  const css = ({ r, g, b, a }) => 'rgb(' + r + ' ' + g + ' ' + b + ' / ' + a + ')';
  // A light ground goes dark in reverse order of its lightness, white to the dashboard's own, a tint fainter, since
  // the same colour reads stronger on dark; one already dark stays. A light line goes no darker than the dashboard's
  // own (--border), so it still shows on the ground it divides.
  const LIGHT = 0.35;
  const ground = (colour) => (luminance(colour) > LIGHT ? relit(colour, (l) => GROUND + (1 - l) * 0.5, 0.6) : colour);
  const line = (colour) => (luminance(colour) > LIGHT ? relit(colour, (l) => Math.max(GROUND + (1 - l) * 0.5, 0.2), 0.6) : colour);
  // A gradient's colours, each as a ground; an image's own are unknown, and left.
  const COLOURS = /rgba?\\([^)]*\\)/g;
  const grounds = (image) => image.replace(COLOURS, (colour) => (rgb(colour) ? css(ground(rgb(colour))) : colour));
  const SIDES = ['top', 'right', 'bottom', 'left'];
  let undo = [];
  const set = (element, property, value) => {
    undo.push([element, property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]);
    element.style.setProperty(property, value, 'important');
  };
  // The cleaner writes the sender's dark styles as \`(grid:1)\`, which never matches, and their light ones as \`(grid:0)\`.
  const flip = (media) => media.replace(/grid: ?([01])/g, (_, n) => 'grid:' + (1 - Number(n)));
  const flipMedia = () => {
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.media && /grid/.test(rule.media.mediaText)) rule.media.mediaText = flip(rule.media.mediaText);
        if (rule.cssRules) walk(rule.cssRules);
      }
    };
    for (const sheet of sheets) walk(sheet.cssRules);
    for (const element of root.querySelectorAll('[media]')) element.setAttribute('media', flip(element.getAttribute('media')));
  };
  const darken = () => {
    const read = [root, ...root.querySelectorAll('body, body *')].map((element) => {
      const style = computed(element);
      const bg = rgb(style.backgroundColor);
      return {
        element,
        color: rgb(style.color),
        bg: bg && bg.a > 0.1 ? bg : null,
        image: style.backgroundImage,
        borders: SIDES.map((side) => (style.getPropertyValue('border-' + side + '-width') === '0px' ? null : rgb(style.getPropertyValue('border-' + side + '-color')))),
      };
    });
    const at = new Map(read.map((seen) => [seen.element, seen]));
    const under = new Map();
    // The luminance of what an element's text is drawn over once darkened: its colour, a gradient's first, or else its
    // parent's. A picture is taken as the colour under it, which it is while images are blocked; Outlook does the same.
    const over = (seen) => {
      if (!seen) return 0;
      if (under.has(seen.element)) return under.get(seen.element);
      const stop = /gradient/.test(seen.image) ? rgb(seen.image.match(COLOURS)?.[0] ?? '') : null;
      const below = seen.bg ?? stop;
      const found = below ? luminance(ground(below)) : over(at.get(seen.element.parentElement));
      under.set(seen.element, found);
      return found;
    };
    for (const seen of read) {
      const { element, color, bg, borders } = seen;
      if (bg && ground(bg) !== bg) set(element, 'background-color', css(ground(bg)));
      if (/gradient/.test(seen.image)) set(element, 'background-image', grounds(seen.image));
      borders.forEach((border, i) => {
        if (border && line(border) !== border) set(element, 'border-' + SIDES[i] + '-color', css(line(border)));
      });
      const behind = over(seen);
      if (color && luminance(color) < LIGHT && behind < 0.18) set(element, 'color', css(relit(color, (l) => INK - l * 0.4)));
    }
    set(root, 'color-scheme', 'dark');
  };
  let darkened = false;
  // Only mail on paper is darkened: a letter is already in the dashboard's ink. Mild's own style is the document's first.
  const colour = () => {
    const dark = root.querySelector('style')?.hasAttribute('data-sift-paper') === true && location.hash !== '#original';
    if (dark === darkened) return;
    darkened = dark;
    flipMedia();
    if (dark) darken();
    else {
      for (const [element, property, value, priority] of undo.reverse()) value ? element.style.setProperty(property, value, priority) : element.style.removeProperty(property);
      undo = [];
    }
  };
  // Where each mail program starts the history under a reply. Outlook's own app marks it only by a rule over "From:".
  const MARKS = '.gmail_quote, .yahoo_quoted, .protonmail_quote, .moz-cite-prefix, #appendonsend, #divRplyFwdMsg, blockquote[type="cite"], div[style*="border-top"]';
  const is = (node, selector) => node.nodeType === 1 && node.matches(selector);
  // Words only: a sender's tracking pixel after the history, which Superhuman and mail trackers put last, is no reply.
  const shows = (node) => (node.nodeType === 1 || node.nodeType === 3) && node.textContent.trim() !== '';
  // Outlook's history is the message it answers, unquoted, in the blocks after its head.
  const HEADS = '#appendonsend, #divRplyFwdMsg, div[style*="border-top"]';
  // Where a mailing list's footer starts, which stays under the history it follows; null where there is none.
  let stop = null;
  const past = (node) => stop !== null && (node === stop.node || node.contains(stop.node) || (stop.node.compareDocumentPosition(node) & 4) !== 0);
  const after = (node) => {
    const rest = [];
    for (let next = node.nextSibling; next; next = next.nextSibling) if (shows(next) && !past(next)) rest.push(next);
    return rest;
  };
  // A blockquote no program marked starts history only under "On …, Ada <ada@example.org> wrote:", the line before it
  // back to the last break or block; its nodes, which may be text, a mailto link and text again.
  const ATTRIBUTION = /^On\\s[\\s\\S]+\\swrote:$/;
  const attribution = (quote) => {
    const line = [];
    for (let node = quote.previousSibling; node; node = node.previousSibling) {
      if (is(node, 'br')) {
        if (line.some(shows)) break;
        continue;
      }
      if (node.nodeType !== 1 && node.nodeType !== 3) continue;
      line.unshift(node);
      if (node.nodeType === 1 && computed(node).display !== 'inline') break;
    }
    return ATTRIBUTION.test(line.map((node) => node.textContent).join('').replace(/\\s+/g, ' ').trim()) ? line : null;
  };
  // Where the history starts, and the line that says whose it is, which the quote under it follows.
  const history = (body) => {
    for (const mark of body.querySelectorAll(MARKS + ', blockquote')) {
      if (!mark.matches(MARKS)) {
        const line = attribution(mark);
        if (line) return { start: line[0], line };
      } else if (!mark.matches('div[style*="border-top"]') || /^\\s*From:/.test(mark.textContent)) return { start: mark, line: mark.matches('.moz-cite-prefix') ? [mark] : [] };
    }
    return null;
  };
  // Folds from where \`span\` starts to the end of the message, or to its footer, behind •••.
  const wrap = (body, span) => {
    const before = range();
    before.setStart(body, 0);
    before.setEnd(span.startContainer, span.startOffset);
    if (stop) span.setEnd(stop.node, stop.offset);
    else span.setEnd(body, body.childNodes.length);
    // A forward, or a message that is nothing but what it quotes, is all there is to read.
    if (before.toString().trim() === '' || /forwarded message/i.test(span.toString())) return false;
    const details = create('details');
    details.setAttribute('data-sift-quote', '');
    const summary = create('summary');
    summary.textContent = '•••';
    summary.setAttribute('aria-label', 'Show the quoted text');
    details.addEventListener('toggle', () => summary.setAttribute('aria-label', details.open ? 'Hide the quoted text' : 'Show the quoted text'));
    details.append(summary, span.extractContents());
    span.insertNode(details);
    return true;
  };
  const foldMarked = (body) => {
    const found = history(body);
    if (!found) return false;
    const { start, line } = found;
    // Only history that ends the message: a reply written between quoted lines needs them.
    const rest = after(start).filter((next) => !(line.length > 0 && (line.includes(next) || is(next, 'blockquote'))));
    if (!is(start, HEADS) && rest.length > 0) return false;
    for (let at = start.parentElement; at && at !== body && at !== root; at = at.parentElement) if (after(at).length > 0) return false;
    const span = range();
    span.setStartBefore(start);
    return wrap(body, span);
  };
  // The message as the browser draws it, line by line: each line's words, and the text node and offset it starts at.
  const lines = (body) => {
    const found = [];
    let current = null;
    const visit = (node) => {
      if (node.nodeType === 3) {
        const parts = /^pre/.test(computed(node.parentElement).whiteSpace) ? node.data.split('\\n') : [node.data];
        let offset = 0;
        parts.forEach((part, i) => {
          if (i > 0 || !current) {
            current = { node, offset, text: '' };
            found.push(current);
          }
          current.text += part;
          offset += part.length + 1;
        });
        return;
      }
      if (node.nodeType !== 1) return;
      if (is(node, 'br')) {
        current = null;
        return;
      }
      const display = computed(node).display;
      if (display === 'none') return;
      if (display !== 'inline') current = null;
      for (const child of node.childNodes) visit(child);
      if (display !== 'inline') current = null;
    };
    visit(body);
    return found.map((line) => ({ ...line, text: line.text.replace(/\\s+/g, ' ').trim() }));
  };
  // A "-- " line with no more than a signature's under it, outside any history: a mailing list's footer, as Google Groups adds to every post.
  const SIGNATURE_LINES = 12;
  const footer = (all) => {
    const at = all.findLastIndex((line) => line.text === '--');
    if (at === -1 || all[at].node.parentElement.closest(MARKS + ', blockquote')) return -1;
    const under = all.slice(at + 1).filter((line) => line.text !== '').length;
    return under > 0 && under <= SIGNATURE_LINES ? at : -1;
  };
  // History quoted as text, "> " before each line, that nothing marks: from the line that says whose it is, or the first quoted line.
  const ATTRIBUTION_START = /^On\\s/;
  const ATTRIBUTION_END = /\\swrote:$|^wrote:$/;
  const foldLines = (body, all) => {
    const said = all.filter((line) => line.text !== '');
    const quoted = (from) => from < said.length && said.slice(from).every((line) => line.text.startsWith('>'));
    for (const [i, line] of said.entries()) {
      const starts =
        (ATTRIBUTION.test(line.text) && quoted(i + 1)) ||
        (ATTRIBUTION_START.test(line.text) && ATTRIBUTION_END.test(said[i + 1]?.text ?? '') && quoted(i + 2)) ||
        (line.text.startsWith('>') && quoted(i));
      if (!starts) continue;
      const span = range();
      span.setStart(line.node, line.offset);
      return wrap(body, span);
    }
    return false;
  };
  // History that ends the message, or that only a footer follows, which stays under it. The footer is looked past only
  // where the history alone is not found: under Outlook's head, the message answered runs to the end, its signature too.
  const fold = (body) => {
    const all = lines(body);
    stop = null;
    if (foldMarked(body) || foldLines(body, all)) return;
    const at = footer(all);
    if (at === -1) return;
    stop = all[at];
    foldMarked(body) || foldLines(body, all.slice(0, at));
  };
  let width = -1;
  let told = '';
  let blocked = false;
  const fit = () => {
    root.style.zoom = '';
    const room = root.clientWidth;
    const wide = root.scrollWidth;
    // Past half size it is unreadable; it scrolls sideways in its frame instead.
    if (wide > room + 1) root.style.zoom = String(Math.max(room / wide, 0.5));
  };
  const tell = () => {
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      fit();
    }
    const height = Math.ceil(root.getBoundingClientRect().height);
    const paper = root.querySelector('style')?.hasAttribute('data-sift-paper') === true;
    const said = height + ' ' + blocked;
    if (said === told) return;
    told = said;
    up.postMessage({ sift: 'mail-frame', height, blocked, paper }, '*');
  };
  on('securitypolicyviolation', (event) => {
    if (event.effectiveDirective !== 'img-src' || blocked) return;
    blocked = true;
    tell();
  });
  // The words a search found the message by, marked in its text; marked again for each telling, and taken off for none.
  let marked = [];
  const mark = (words) => {
    for (const element of marked) element.replaceWith(...element.childNodes);
    marked = [];
    const body = root.querySelector('body');
    if (!body || words.length === 0) return tell();
    const plain = (word) => word.normalize('NFKD').replace(/\\p{M}/gu, '').toLowerCase();
    const found = (word) => words.some((w) => plain(word) === w.word || (w.start && plain(word).startsWith(w.word)));
    const texts = [];
    for (const nodes = walk(body, NodeFilter.SHOW_TEXT); nodes.nextNode(); ) if (!nodes.currentNode.parentElement?.closest('script,style')) texts.push(nodes.currentNode);
    for (const text of texts) {
      const runs = [...text.data.matchAll(/[\\p{L}\\p{N}\\p{M}]+/gu)].filter((run) => found(run[0]));
      for (const run of runs.reverse()) {
        const span = range();
        span.setStart(text, run.index);
        span.setEnd(text, run.index + run[0].length);
        const element = create('mark');
        element.style.setProperty('background-color', '${INK.highlight}', 'important');
        element.style.setProperty('color', '${INK.highlightInk}', 'important');
        span.surroundContents(element);
        marked.push(element);
      }
    }
    tell();
  };
  window.addEventListener('message', (event) => {
    const said = event.data;
    if (event.source !== up || typeof said !== 'object' || said === null || said.sift !== 'mark' || !Array.isArray(said.words)) return;
    mark(said.words.filter((w) => typeof w === 'object' && w !== null && typeof w.word === 'string' && w.word !== '' && typeof w.start === 'boolean'));
  });
  window.addEventListener('hashchange', colour);
  on('DOMContentLoaded', () => {
    colour();
    const body = root.querySelector('body');
    if (body) fold(body);
    blocked ||= root.querySelector('[data-sift-remote]') !== null;
    // As tall as what it holds, so the frame can be as tall as that: a template's \`height: 100%\` would be the frame's,
    // and the sender's sheet comes after Mild's, so only a style on the element itself is sure to win.
    for (const element of [root, body]) {
      element?.style.setProperty('height', 'auto', 'important');
      element?.style.setProperty('min-height', '0', 'important');
    }
    root.style.overflowY = 'hidden';
    const watch = new ResizeObserver(tell);
    watch.observe(root);
    if (body) watch.observe(body);
    tell();
  });
})();`;

/** For the frame's policy: this script and no other. */
export const FRAME_SCRIPT_HASH = `'sha256-${createHash('sha256').update(FRAME_SCRIPT).digest('base64')}'`;
