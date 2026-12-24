// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from '../src/web/markdown';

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
});
