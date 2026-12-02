/** What a copy of a textarea takes from it to lay its text out the same. */
const LAYOUT = [
  'boxSizing',
  'width',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'textTransform',
  'wordSpacing',
  'tabSize',
] as const;

/**
 * Where character `index` of a textarea is drawn, on the screen, one line high: a browser says where a textarea is but
 * not where in it the cursor is, so its text up to there is laid out again in a hidden copy over it.
 */
export function caretRect(area: HTMLTextAreaElement, index: number): DOMRect {
  const style = getComputedStyle(area);
  const copy = document.createElement('div');
  for (const key of LAYOUT) copy.style[key] = style[key];
  Object.assign(copy.style, { position: 'fixed', top: '0', left: '0', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  copy.textContent = area.value.slice(0, index);
  const mark = document.createElement('span');
  mark.textContent = '​';
  copy.append(mark);
  document.body.append(copy);
  const box = area.getBoundingClientRect();
  const line = Number.parseFloat(style.lineHeight) || mark.offsetHeight;
  const rect = new DOMRect(box.left + mark.offsetLeft - area.scrollLeft, box.top + mark.offsetTop - area.scrollTop, 0, line);
  copy.remove();
  return rect;
}
