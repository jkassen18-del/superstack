// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draw } from '../src/web/drawer';
import { Markdown } from '../src/web/markdown';

vi.mock('../src/web/drawer', () => ({ draw: vi.fn(async () => '<svg viewBox="0 0 9 9"></svg>') }));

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

describe('a diagram on a page', () => {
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
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(draw).not.toHaveBeenCalled();
    expect(options.root).toBe(page);
    act(() => come());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(draw).toHaveBeenCalledOnce();
    expect(page.querySelector('img')).not.toBeNull();
    vi.useRealTimers();
  });
});
