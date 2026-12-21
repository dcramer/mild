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
  // Where each mail program starts the history under a reply. Outlook's is the message it answers, unquoted, after its head.
  const HEADS = '#appendonsend, #divRplyFwdMsg, div[style*="border-top"]';
  const MARKS = '.gmail_quote, [class*="yahoo_quoted"], .protonmail_quote, .moz-cite-prefix, blockquote[type="cite"], ' + HEADS;
  const QUOTED = 'blockquote, .gmail_attr, [class*="yahoo_quoted"], .protonmail_quote, .moz-cite-prefix';
  const SIGNATURE = '.gmail_signature, .gmail_signature_prefix, [data-smartmail="gmail_signature"], #Signature, .moz-signature';
  const WROTE = /^-*\\s?On\\s.+\\swrote\\s?(:|-+)$/;
  const FORWARDED = /^(-+\\s?Forwarded message\\s?-+|Begin forwarded message:)$/i;
  const ORIGINAL = /^-{2,}\\s?Original (message|appointment)\\s?-{2,}$/i;
  // Outlook's rule over its head, in whatever language; Mailman's, the same, is over a list's name.
  const RULE = /^_{10,}$/;
  const FIELD = /^\\p{L}{2,10}\\s?:\\s/u;
  // What starts a list's footer: a signature's "--", Mailman's rule, Groups.io's two.
  const FOOTER = /^(--|_{10,}|_\\._,_\\._,_|(-=)+-?)$/;
  // A company's notice, added under everything on its way out.
  const NOTICE = /\\b(e-?mail|message|communication|transmission)\\b.*\\b(confidential|privileged|intended)\\b|\\bconfidentiality notice\\b/i;
  const FOOTER_LINES = 12;
  // The message as the browser draws it, line by line, without the blank ones: each line's words, and the text node and
  // offset it starts at. What is not drawn (a style sheet, a hidden block, a zero-width space) is not a line.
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
      if (node.matches('br')) {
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
    return found.map((line) => ({ ...line, text: line.text.replace(/[\\u200b-\\u200d\\u2060\\ufeff\\u00ad]/g, '').replace(/\\s+/g, ' ').trim() })).filter((line) => line.text !== '');
  };
  // Folds the history that ends the message behind •••: from the first place it starts with nothing after it that the
  // sender wrote under it. A reply written between quoted lines needs them, so only what is quoted after its last one folds.
  // A list's footer, a signature or a company's notice after the history stays, under it. So does anything after it in
  // a reply written above it, as Gmail folds it: what a program or a server put there is not the reply.
  const fold = (body) => {
    const said = lines(body);
    const follows = (element, node) => (element.compareDocumentPosition(node) & 4) !== 0;
    const quoted = said.map(({ node, text }) => {
      const parent = node.parentElement;
      if (text.startsWith('>') || parent.closest(QUOTED)) return true;
      // Gmail keeps a reply written between the lines inside its box, so after the box's first quote only quotes are history.
      const box = parent.closest('.gmail_quote');
      const first = box && [...box.children].find((child) => child.matches('blockquote'));
      return box !== null && !(first && follows(first, node));
    });
    const lastQuoted = quoted.lastIndexOf(true);
    // How many lines from \`i\` say whose the history is, wrapped or not; 0 if they do not.
    const attribution = (i) => {
      if (!/^-*\\s?On\\s/.test(said[i].text)) return 0;
      for (const n of [1, 2, 3]) if (i + n <= said.length && WROTE.test(said.slice(i, i + n).map((line) => line.text).join(' '))) return n;
      return 0;
    };
    // The sender wrote more than a greeting above the line at \`i\`, and none of it is history.
    const above = (i) => i >= 2 && said.slice(0, i).every((_, j) => !quoted[j] && attribution(j) === 0 && !startsHead(j));
    const head = (i) => {
      const { text } = said[i];
      if (ORIGINAL.test(text)) return true;
      if (RULE.test(text)) return i + 1 < said.length && FIELD.test(said[i + 1].text);
      const next = said.slice(i + 1, i + 6);
      return /^From:\\s/.test(text) && next.some((line) => /^(Sent|Date):\\s/.test(line.text)) && next.some((line) => /^(To|Subject):\\s/.test(line.text));
    };
    // The elements that mark a start, by the line each starts at.
    const marks = new Map();
    const heads = new Set();
    let at = 0;
    for (const mark of body.querySelectorAll(MARKS)) {
      while (at < said.length && !follows(mark, said[at].node)) at++;
      if (at === said.length) break;
      const isHead = mark.matches(HEADS);
      if (isHead ? mark.matches('div[style*="border-top"]') && !/^\\s*From:/.test(mark.textContent) : !mark.contains(said[at].node)) continue;
      if (!marks.has(at)) marks.set(at, mark);
      if (isHead) heads.add(at);
    }
    const startsHead = (i) => heads.has(i) || head(i);
    // The first line from \`i\` on that is not history.
    const historyEnd = (i) => {
      while (i < said.length) {
        // One inside a quote is of a message further back, and the quote can end before the message does.
        if (!quoted[i] && startsHead(i)) return said.length;
        const n = quoted[i] ? 1 : attribution(i);
        if (n === 0) return i;
        i += n;
      }
      return i;
    };
    const isFooter = (from) => {
      const rest = said.slice(from).filter((line) => !line.node.parentElement.closest(SIGNATURE));
      return rest.length === 0 || (rest.length <= FOOTER_LINES + 1 && (FOOTER.test(rest[0].text) || NOTICE.test(rest.slice(0, 3).map((line) => line.text).join(' '))));
    };
    const forward = root.querySelector('style')?.hasAttribute('data-sift-forward') === true;
    for (let i = 0; i < said.length; i++) {
      const { node, offset, text } = said[i];
      // A forward is all there is to read, and Outlook heads one as it heads a reply's history: only its subject says which.
      if (FORWARDED.test(text) || (forward && startsHead(i))) return;
      const n = attribution(i);
      let end = -1;
      if (startsHead(i) || marks.has(i) || (text.startsWith('>') && !said[i - 1]?.text.startsWith('>')) || (n > 0 && quoted[i + n])) end = historyEnd(i);
      // A program that marks nothing at all: an address and a date in the line that says whose it is, and no quote after it.
      else if (n > 0 && lastQuoted < i) {
        const whose = said.slice(i, i + n).map((line) => line.text).join(' ');
        if (/\\d/.test(whose) && whose.includes('@')) {
          const footer = said.findLastIndex((line, j) => j >= i + n && FOOTER.test(line.text));
          end = footer !== -1 && isFooter(footer) ? footer : said.length;
        }
      }
      if (end === -1 || (end < said.length && !isFooter(end) && !(above(i) && lastQuoted < end))) continue;
      const span = range();
      if (marks.has(i)) span.setStartBefore(marks.get(i));
      else span.setStart(node, offset);
      const before = range();
      before.setStart(body, 0);
      before.setEnd(span.startContainer, span.startOffset);
      // A message that is nothing but what it quotes is all there is to read; a picture of its own is something.
      if (i === 0 && !before.cloneContents().querySelector('img[src^="data:"]')) return;
      if (end < said.length) span.setEnd(said[end].node, said[end].offset);
      else span.setEnd(body, body.childNodes.length);
      const details = create('details');
      details.setAttribute('data-sift-quote', '');
      const summary = create('summary');
      summary.textContent = '•••';
      summary.setAttribute('aria-label', 'Show the quoted text');
      details.addEventListener('toggle', () => summary.setAttribute('aria-label', details.open ? 'Hide the quoted text' : 'Show the quoted text'));
      details.append(summary, span.extractContents());
      span.insertNode(details);
      return;
    }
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
