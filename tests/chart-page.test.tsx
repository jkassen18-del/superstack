// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Again, draw } from '../src/web/drawer';
import { Markdown } from '../src/web/markdown';

vi.mock('../src/web/drawer', () => ({ Again: class extends Error {}, draw: vi.fn(async () => '<svg viewBox="0 0 9 9"></svg>') }));

/** These run in a page, because the faults they cover appear only once a chart measures its space. */
const watched = new Set<Element>();
let root: Root, page: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  watched.clear();
  vi.stubGlobal('ResizeObserver', class {
    mine = new Set<Element>();
    constructor(private seen: (entries: { contentRect: { width: number } }[]) => void) {}
    observe(el: Element) {
      if (!(el instanceof Element)) throw new TypeError('not an element');
      this.mine.add(el);
      watched.add(el);
      this.seen([{ contentRect: { width: 500 } }]);
    }
    disconnect() { this.mine.forEach((el) => watched.delete(el)); }
  });
  page = document.body.appendChild(document.createElement('div'));
  root = createRoot(page);
});
afterEach(() => { act(() => root.unmount()); page.remove(); vi.unstubAllGlobals(); });
const show = (body: string) => act(() => root.render(<Markdown body={body} link={() => null} embed={() => null} />));
const ROWS = '| Month | New |\n|---|---|\n| May | 4 |\n| June | 6 |';

describe('a chart on a page', () => {
  it.each([
    ['an unknown kind', `:::chart bubble My title\n${ROWS}\n:::`, 'Start with a kind'],
    ['a word for a number', ':::chart bar My title\n| A | B |\n|---|---|\n| x | lots |\n:::', 'is not a number'],
    ['no table', ':::chart bar My title\n:::', 'Add a table'],
  ])('explains %s when the page opens, and keeps the title', (_, body, text) => {
    show(`${body}\n\nThe rest`);
    expect(page.textContent).toContain('This chart needs a change.');
    expect(page.textContent).toContain(text);
    expect(page.textContent).toContain('My title');
    expect(page.textContent).toContain('The rest');
  });

  it('measures its space again after a mistake is fixed', () => {
    for (const kind of ['bar', 'bubble', 'bar']) show(`:::chart ${kind} T\n${ROWS}\n:::`);
    const svg = page.querySelector('.c-plot svg')!;
    expect(svg.getAttribute('width')).toBe('500');
    expect([...watched].every((el) => page.contains(el))).toBe(true);
  });

  it('keeps the box for a doughnut inside its chart', () => {
    show(':::chart doughnut T\n| A | B |\n|---|---|\n| x | 90 |\n| y | 10 |\n:::');
    const plot = page.querySelector<HTMLElement>('.c-plot [tabindex]')!;
    act(() => { plot.focus(); plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    const tip = page.querySelector<HTMLElement>('.c-tip')!, half = parseFloat(tip.style.maxWidth) / 2;
    expect(tip.dataset.side).toBe('under');
    expect(parseFloat(tip.style.left)).toBeGreaterThanOrEqual(half);
  });
});

describe('the box beside a slice', () => {
  /** Each case puts the middle of the chosen slice near a different edge. */
  it.each([['top', [2, 49, 49], 0], ['right', [50, 50], 0], ['bottom', [49, 2, 49], 1], ['left', [50, 50], 1]] as const)('stays inside the chart at the %s', (_, values, index) => {
    show(`:::chart pie T\n| A | B |\n|---|---|\n${values.map((v, i) => `| s${i} | ${v} |`).join('\n')}\n:::`);
    const plot = page.querySelector<HTMLElement>('.c-plot [tabindex]')!, size = Number(plot.querySelector('svg')!.getAttribute('height'));
    act(() => plot.focus());
    for (let i = 0; i <= index; i++) act(() => { plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    const tip = page.querySelector<HTMLElement>('.c-tip')!, half = parseFloat(tip.style.maxWidth) / 2, left = parseFloat(tip.style.left), top = parseFloat(tip.style.top);
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain(`s${index}`);
    expect(left - half).toBeGreaterThanOrEqual(0);
    expect(left + half).toBeLessThanOrEqual(size);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(size);
  });
});

describe('a diagram on a page', () => {
  const near = () => vi.stubGlobal('IntersectionObserver', class {
    constructor(private tell: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.tell([{ isIntersecting: true }]); }
    disconnect() {}
  });
  const still = () => vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));

  it('offers another try when the tool did not load, and none when the text is at fault', async () => {
    vi.useFakeTimers();
    still();
    near();
    vi.mocked(draw).mockRejectedValueOnce(new Again('Too slow.'));
    show('```mermaid T\nflowchart LR\nA-->B\n```');
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(page.textContent).toContain('not drawn yet. Too slow.');
    act(() => page.querySelector<HTMLElement>('.chart-fault button')!.click());
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(page.querySelector('img')).not.toBeNull();
    vi.mocked(draw).mockRejectedValueOnce(new Error('Wrong word.'));
    show('```mermaid T\nflowchart LR\nA--B\n```');
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(page.textContent).toContain('needs a change. Wrong word.');
    expect(page.querySelector('.chart-fault button')).toBeNull();
    vi.useRealTimers();
  });

  it('prints its text when it is not drawn, and closes it again', async () => {
    still();
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    show('```mermaid T\nflowchart LR\nA-->B\n```');
    const text = page.querySelector('details')!;
    act(() => { dispatchEvent(new Event('beforeprint')); });
    expect(text.open).toBe(true);
    act(() => { dispatchEvent(new Event('afterprint')); });
    expect(text.open).toBe(false);
    text.open = true;
    act(() => { dispatchEvent(new Event('beforeprint')); dispatchEvent(new Event('afterprint')); });
    expect(text.open).toBe(true);
  });

  it('is drawn only when the reader is near, measured inside the scrolling area', async () => {
    vi.useFakeTimers();
    let come = () => {}, options: IntersectionObserverInit = {};
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('IntersectionObserver', class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void, given: IntersectionObserverInit) { options = given; come = () => tell([{ isIntersecting: true }]); }
      observe() {}
      disconnect() {}
    });
    page.style.overflowY = 'auto';
    show('```mermaid T\nflowchart LR\nA-->B\n```');
    vi.mocked(draw).mockClear();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(draw).not.toHaveBeenCalled();
    expect(options.root).toBe(page);
    expect(options.rootMargin).toBe('600px');
    act(() => come());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(draw).toHaveBeenCalledOnce();
    expect(page.querySelector('img')).not.toBeNull();
    vi.useRealTimers();
  });
});
