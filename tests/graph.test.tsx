// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GraphView } from '../src/web/GraphView';
import { browser } from './support/screen';

let reduced = false;
const seen: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
beforeAll(() => browser(() => reduced, (tell) => seen.push(tell)));

describe('graph movement', () => {
  let root: Root, box: HTMLElement;
  beforeEach(() => { localStorage.clear(); reduced = false; seen.length = 0; document.body.append(box = document.createElement('div')); root = createRoot(box); });
  afterEach(async () => { await act(async () => root.unmount()); box.remove(); });
  const button = (name: string) => box.querySelector<HTMLElement>(`button[aria-label^="${name}"]`) ?? undefined;
  const press = (name: string) => act(async () => button(name)!.click());
  const make = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, team: 't', title: `P${i}` }));
  const show = async (n = 4) => { await act(async () => root.render(<GraphView pages={make(n)} links={make(n).map((x, i) => ({ from: x.id, to: `p${(i + 1) % n}` }))} teams={[{ id: 't', color: '#000' }]} label="Graph" />)); };
  const near = (yes: boolean) => act(async () => { for (const tell of seen) tell([{ isIntersecting: yes }]); });
  const place = () => [...box.querySelectorAll('[data-page]')].map((el) => el.getAttribute('transform')).join();
  const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

  it('starts when the graph is on screen, and stops when it is not', async () => {
    await show();
    await wait(150);
    expect(place()).not.toMatch(/translate\(-?\d*\.\d*[1-9]/);
    await near(true);
    await wait(200);
    const moving = place();
    expect(moving).toMatch(/translate/);
    await wait(200);
    expect(place()).not.toBe(moving);
    await near(false);
    expect(box.querySelector<HTMLElement>('.graph')!.dataset.seen).toBe('false');
    const still = place();
    await wait(200);
    expect(place()).toBe(still);
  });

  it('settles when paused, remembers the choice and starts again', async () => {
    await show();
    await near(true);
    await wait(150);
    await press('Pause the movement');
    expect(localStorage.getItem('graph-motion')).toBe('off');
    await wait(500);
    const still = place();
    await wait(150);
    expect(place()).toBe(still);
    await press('Play the movement');
    await wait(250);
    expect(place()).not.toBe(still);
    expect(localStorage.getItem('graph-motion')).toBe('on');
  });

  it('never starts for people who asked for reduced motion', async () => {
    reduced = true;
    await show();
    await near(true);
    await wait(150);
    expect(place()).not.toMatch(/translate/);
    expect(button('Pause the movement')).toBeUndefined();
  });

  it('stays still above 120 pages', async () => {
    await show(120);
    expect(button('Pause the movement')).toBeDefined();
    await show(121);
    expect(button('Pause the movement')).toBeUndefined();
  });
});
