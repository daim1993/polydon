// A grid that only keeps the visible cards in the page, so 100,000 assets scroll like 100.
const GAP = 16;
export class Grid {
  cards = new Map();
  length = 0;
  rows = false;
  constructor(scroller, area, { build, need }) {
    Object.assign(this, { scroller, area, build, need });
    scroller.addEventListener("scroll", () => this.schedule(), { passive: true });
    new ResizeObserver(() => this.layout()).observe(scroller);
  }
  schedule() {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.paint();
    });
  }
  // size: target card width. text: height of the caption under the picture.
  configure(size, text) {
    if (this.size === size && this.text === text) return;
    Object.assign(this, { size, text });
    this.layout();
  }
  layout() {
    const width = this.area.clientWidth;
    if (!width) return;
    const first = this.columns ? Math.floor(this.scroller.scrollTop / this.step) * this.columns : 0;
    const gap = this.rows ? 6 : GAP;
    this.columns = this.rows ? 1 : Math.max(1, Math.floor((width + gap) / (this.size + gap)));
    this.width = (width - gap * (this.columns - 1)) / this.columns;
    this.height = this.rows ? 72 : Math.round(this.width / 1.32) + this.text;
    this.gap = gap;
    const old = this.step;
    this.step = this.height + gap;
    this.fit();
    if (old && old !== this.step) this.scroller.scrollTop = Math.floor(first / this.columns) * this.step;
    for (const [i, el] of this.cards) this.place(el, i);
    this.paint();
  }
  fit() {
    const rows = Math.ceil(this.length / (this.columns || 1));
    this.area.style.height = Math.max(0, rows * (this.step || 0) - (this.gap || 0)) + "px";
  }
  place(el, i) {
    el.style.width = this.width + "px";
    el.style.height = this.height + "px";
    el.style.transform = `translate(${(i % this.columns) * (this.width + this.gap)}px, ${Math.floor(i / this.columns) * this.step}px)`;
  }
  reset(length, top = true) {
    for (const el of this.cards.values()) el.remove();
    this.cards.clear();
    this.area.replaceChildren();
    this.length = length;
    this.fit();
    if (top) this.scroller.scrollTop = 0;
    this.paint();
  }
  grow(length) {
    this.length = length;
    this.fit();
    this.paint();
  }
  range(extra) {
    const top = this.scroller.scrollTop - this.area.offsetTop,
      a = Math.floor(top / this.step) - extra,
      b = Math.ceil((top + this.scroller.clientHeight) / this.step) + extra;
    return [Math.max(0, a * this.columns), Math.min(this.length, b * this.columns)];
  }
  paint() {
    if (!this.columns) return;
    const [a, b] = this.range(1);
    for (const [i, el] of this.cards)
      if (i < a || i >= b) {
        el.remove();
        this.cards.delete(i);
      }
    for (let i = a; i < b; i++)
      if (!this.cards.has(i)) {
        const el = this.build(i);
        this.place(el, i);
        this.cards.set(i, el);
        this.area.append(el);
      }
    if (b > a) this.need(...this.range(4));
  }
  refresh(i) {
    const old = this.cards.get(i);
    if (!old) return;
    const el = this.build(i);
    this.place(el, i);
    old.replaceWith(el);
    this.cards.set(i, el);
  }
  reveal(i) {
    if (!this.columns) return;
    const y = Math.floor(i / this.columns) * this.step + this.area.offsetTop,
      { scrollTop, clientHeight } = this.scroller;
    if (y < scrollTop) this.scroller.scrollTop = y - 4;
    else if (y + this.height > scrollTop + clientHeight) this.scroller.scrollTop = y + this.height - clientHeight + 14;
    this.paint();
  }
}
