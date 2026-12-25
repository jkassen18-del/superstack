import { baseKeymap, toggleMark } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { inputRules, undoInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { Slice, type MarkType, type Node } from 'prosemirror-model';
import { EditorState, NodeSelection, Plugin, TextSelection, type Command } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView, type NodeView } from 'prosemirror-view';
import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { blocks, matching, type Block } from './blocks';
import { kinds } from './chart';
import { beside, holder, insert, kindAt, keys, linkAt, outside, removeHolder, rules, tableAt, tableEdits, TEXT, turn, type Kind } from './commands';
import { closedOff, schema, toDoc, write, writeNode } from './doc';
import { COLOURS, safeHref } from './inline';
import { Menu, step } from './Menu';
import { cleaned, fromHtml, fromText, plainOf, sliceFor, tooBig } from './paste';

const N = schema.nodes, M = schema.marks;

/** A block with its own controls. React draws the controls, and the editor keeps the text inside. */
class Part implements NodeView {
  static count = 0;
  id = ++Part.count;
  dom = document.createElement('div');
  ui = document.createElement('div');
  contentDOM?: HTMLElement;
  constructor(public node: Node, public view: EditorView, public getPos: () => number | undefined, private changed: (part: Part, gone?: boolean) => void) {
    this.dom.className = 'part';
    this.dom.dataset.part = node.type.name;
    this.ui.contentEditable = 'false';
    this.dom.append(this.ui);
    if (!node.isLeaf) this.dom.append(this.contentDOM = document.createElement('div'));
    changed(this);
  }
  set(attrs: Record<string, string>) {
    const pos = this.getPos();
    if (pos === undefined) return;
    const tr = this.view.state.tr;
    for (const [name, value] of Object.entries(attrs)) tr.setNodeAttribute(pos, name, value);
    this.view.dispatch(tr);
  }
  update(node: Node) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.changed(this);
    return true;
  }
  stopEvent(e: Event) { return this.ui.contains(e.target as HTMLElement) && !!(e.target as HTMLElement).closest('input,textarea,select,button,label'); }
  ignoreMutation(m: { target: globalThis.Node }) { return !this.contentDOM?.contains(m.target); }
  destroy() { this.changed(this, true); }
}

function Controls({ part, preview }: { part: Part; preview: (markdown: string) => ReactNode }) {
  const { node } = part, { attrs } = node, [open, setOpen] = useState(false);
  const field = (label: string, name: string, placeholder = '') => <label><span>{label}</span><input value={attrs[name]} placeholder={placeholder} onChange={(e) => part.set({ [name]: e.target.value })} /></label>;
  /** The preview only shows the result: its own buttons and links do not work while editing. */
  const shown = (markdown: string) => <div className="shown" inert>{preview(markdown)}</div>;
  switch (node.type) {
    case N.chart: return <>
      <div className="fields"><label><span>Kind of chart</span><select value={attrs.kind} onChange={(e) => part.set({ kind: e.target.value })}>{[...new Set([...kinds, attrs.kind])].map((k) => <option key={k} value={k}>{k && k[0].toUpperCase() + k.slice(1)}</option>)}</select></label>{field('Title', 'title')}</div>
      {shown(writeNode(node))}
      <p className="hint">Change the numbers in this table. The chart follows.</p>
    </>;
    case N.details: return <div className="fields">{field('Title readers open', 'summary', 'More detail')}</div>;
    case N.diagram: return <>
      <div className="fields">{field('Title', 'title')}<button className="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide the text' : 'Edit the diagram text'}</button></div>
      {open && <textarea aria-label="Diagram text" value={attrs.text} rows={Math.min(14, attrs.text.split('\n').length + 1)} spellCheck={false} onChange={(e) => part.set({ text: e.target.value })} />}
      {shown(writeNode(node))}
    </>;
    case N.embed: return <><div className="fields">{attrs.kind === 'api' ? field('API endpoint', 'value', 'GET /pages/{id}') : field('Video title', 'value')}</div>{shown(writeNode(node))}</>;
    default: return <><p className="hint">This part can only be changed in Markdown.</p><pre>{attrs.text}</pre></>;
  }
}

/** Shows what to do on an empty line. */
const prompts = new Plugin({
  props: {
    decorations({ doc, selection }) {
      const { $from } = selection, at = $from.parent, one = doc.childCount === 1;
      if (at.content.size || !at.isTextblock || ![N.paragraph, N.heading].includes(at.type)) return null;
      const say = at.type === N.heading ? 'Heading' : one ? 'Write here. Type / to insert a block, or [[ to link a page.' : 'Type / to insert a block';
      return DecorationSet.create(doc, [Decoration.node($from.before(), $from.after(), { class: 'empty', 'data-say': say })]);
    },
  },
});
/** There is always a line to type on at the end, also inside an expandable block. */
const room = new Plugin({
  appendTransaction(trs, _, { doc, tr }) {
    if (!trs.some((t) => t.docChanged)) return null;
    const ends: number[] = [];
    doc.descendants((n, pos) => { if (n.type === N.details && closedOff(n.lastChild!)) ends.push(pos + n.nodeSize - 1); return n.type === N.details; });
    if (closedOff(doc.lastChild!)) ends.push(doc.content.size);
    for (const pos of ends.sort((a, b) => b - a)) tr.insert(pos, N.paragraph.create());
    return ends.length ? tr : null;
  },
});

interface Open { kind: 'block' | 'page'; from?: number; query: string; at: number; x: number; y: number; up?: boolean }
interface Choice { name: string; about: string; block?: Block }

export function VisualEditor({ body, onChange, preview, titles, onReady }: { body: string; onChange: (markdown: string) => void; preview: (markdown: string) => ReactNode; titles: string[]; /** Called with the text once it can be typed in. */ onReady?: (text: HTMLElement) => void }) {
  const box = useRef<HTMLDivElement>(null), view = useRef<EditorView>(null);
  const parts = useRef(new Map<number, Part>());
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [menu, setMenu] = useState<Open>();
  const [linking, setLinking] = useState(false);
  const [fault, setFault] = useState(false);
  const live = useRef({ onChange, menu, found: [] as Choice[], pick: (_: Choice) => {} });

  const found: Choice[] = !menu ? [] : menu.kind === 'block' ? matching(menu.query).map((b) => ({ name: b.name, about: b.about, block: b }))
    : titles.filter((t) => t.toLowerCase().includes(menu.query.toLowerCase())).slice(0, 8).map((t) => ({ name: t, about: 'Page' }));
  const pick = (choice: Choice) => {
    const v = view.current!, from = menu?.from;
    setMenu(undefined);
    if (choice.block) v.dispatch(insert(v.state, choice.block, from));
    else {
      const start = from ?? v.state.selection.from;
      v.dispatch(v.state.tr.replaceWith(start, v.state.selection.to, N.page.create({ title: choice.name })).scrollIntoView());
    }
    v.focus();
  };
  /** Where a menu opens: under the text, or above it near the bottom. */
  const place = (v: EditorView, pos: number) => {
    const at = v.coordsAtPos(pos), el = box.current!, area = el.getBoundingClientRect(), top = at.top - area.top, under = at.bottom - area.top + 6;
    const up = under + 250 > area.height && top >= 256, y = up ? top - 6 : Math.max(4, Math.min(under, area.height - 60));
    return { x: Math.max(8, Math.min(at.left - area.left, area.width - 290)), y: y + el.scrollTop, up };
  };
  live.current = { onChange, menu, found, pick };

  useEffect(() => {
    const first = toDoc(body), shown = parts.current;
    /** Opens the menu for `/` at the start of a line, and for `[[` anywhere. */
    const look = (v: EditorView) => {
      const { $cursor } = v.state.selection as TextSelection;
      if (!$cursor || $cursor.parent.type === N.pre) return setMenu(undefined);
      const before = $cursor.parent.textBetween(0, $cursor.parentOffset, undefined, '\ufffc');
      const slash = /^\/([a-z ]{0,20})$/i.exec(before), link = /\[\[([^[\]|\ufffc]{0,60})$/.exec(before), hit = slash ?? link;
      if (!hit) return setMenu(undefined);
      const from = $cursor.pos - hit[0].length;
      setMenu({ kind: slash ? 'block' : 'page', from, query: hit[1], at: 0, ...place(v, from) });
    };
    const part = (node: Node, v: EditorView, getPos: () => number | undefined) => new Part(node, v, getPos, (p, gone) => { if (gone) shown.delete(p.id); else shown.set(p.id, p); queueMicrotask(draw); });
    const put = (v: EditorView, slice: Slice) => {
      const { $from, empty } = v.state.selection, blank = empty && [N.paragraph, N.heading, N.quote].includes($from.parent.type) && !$from.parent.content.size && !slice.openStart && slice.content.firstChild?.isBlock;
      // Blocks take the place of an empty line instead of leaving it above them.
      const tr = blank ? v.state.tr.replaceWith($from.before(), $from.after(), slice.content) : v.state.tr.replaceSelection(slice);
      if (blank) tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map($from.after())), -1));
      if (slice.size) v.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
      return true;
    };
    /** Content from outside, cleaned. Content copied in this editor keeps its own form. */
    const read = (data: DataTransfer | null, target: Node, code: boolean, own: Slice): Slice | null => {
      const html = data?.getData('text/html') ?? '', plain = data?.getData('text/plain') ?? '';
      if (code) return plain ? new Slice(N.pre.create(null, schema.text(plain.replace(/\r\n?/g, '\n'))).content, 0, 0) : Slice.empty;
      const mine = html.includes('data-pm-slice'), nodes: readonly Node[] = mine ? own.content.content : html ? fromHtml(html) : fromText(plain);
      if (tooBig(target, nodes)) {
        const tr = v.state.tr.deleteSelection(), at = tr.mapping.map(outside(v.state));
        v.dispatch(tr.insert(at, nodes).setSelection(TextSelection.near(tr.doc.resolve(at), 1)).scrollIntoView().setMeta('paste', true));
        return Slice.empty;
      }
      return mine ? null : sliceFor(target, [...nodes]);
    };
    const v: EditorView = view.current = new EditorView(box.current!.querySelector<HTMLElement>('.surface')!, {
      state: EditorState.create({
        doc: first,
        plugins: [
          inputRules({ rules }), keymap(keys),
          keymap({ 'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo, Backspace: undoInputRule, 'Mod-b': toggleMark(M.strong), 'Mod-i': toggleMark(M.em), 'Mod-e': toggleMark(M.code), 'Mod-k': () => { setLinking(true); return true; } }),
          keymap(baseKeymap), history(), room, prompts,
        ],
      }),
      attributes: { class: 'doc', role: 'textbox', 'aria-multiline': 'true', tabindex: '0', 'aria-label': 'Page text', spellcheck: 'true' },
      nodeViews: Object.fromEntries(['chart', 'details', 'diagram', 'embed', 'raw'].map((name) => [name, part])),
      dispatchTransaction(tr) {
        const { state, transactions } = v.state.applyTransaction(tr);
        v.updateState(state);
        if (transactions.some((t) => t.docChanged)) {
          let text: string | undefined;
          try { text = state.doc.eq(first) ? body : write(state.doc); } catch { /* Said below: silence would look like saving. */ }
          setFault(text === undefined);
          if (text !== undefined) live.current.onChange(text);
        }
        if (tr.docChanged || tr.selectionSet) look(v);
        if (tr.selectionSet && !tr.docChanged) setLinking(false);
        draw();
      },
      handleKeyDown(_, e) {
        const { menu, found, pick } = live.current;
        if (!menu || !found.length || e.isComposing) return false;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setMenu({ ...menu, at: step(e.key, menu.at, found.length) });
        else if (e.key === 'Enter' || e.key === 'Tab') pick(found[menu.at]);
        else if (e.key === 'Escape') setMenu(undefined);
        else return false;
        return true;
      },
      handleDOMEvents: {
        blur: () => { setMenu(undefined); return false; },
        click: (_, e) => {
          const el = e.target as HTMLElement;
          // A link in the editor is text to change, so it does not open.
          if (el.closest('a')) e.preventDefault();
          if (!el.classList.contains('box')) return false;
          const $at = v.state.doc.resolve(v.posAtDOM(el.nextElementSibling!, 0));
          v.dispatch(v.state.tr.setNodeAttribute($at.before(), 'done', !$at.parent.attrs.done));
          return true;
        },
      },
      transformPasted: cleaned,
      clipboardTextSerializer: (slice) => plainOf(slice.content),
      handlePaste(_, e, own) {
        const { $from, $to } = v.state.selection, slice = read(e.clipboardData, $from.parent, $from.parent.type === N.pre && $from.sameParent($to), own);
        return slice ? put(v, slice) : false;
      },
      handleDrop(_, e, own, moved) {
        if (moved) return false;
        const at = v.posAtCoords({ left: e.clientX, top: e.clientY });
        if (!at || e.dataTransfer?.files.length) return true;
        const $at = v.state.doc.resolve(at.pos);
        v.dispatch(v.state.tr.setSelection(TextSelection.near($at)));
        const slice = read(e.dataTransfer, $at.parent, $at.parent.type === N.pre, own);
        if (!slice) return false;
        return put(v, slice);
      },
    });
    draw();
    onReady?.(v.dom);
    return () => { v.destroy(); view.current = null; };
    // The text is read once. A new `key` starts the editor again.
  }, []);

  const v = view.current, state = v?.state;
  const run = (command: Command) => () => { const now = view.current!; command(now.state, now.dispatch, now); now.focus(); };
  const block = state && kindAt(state), list = (kind: string): Kind => ({ type: N.list, attrs: { kind } });
  const style = block?.type === N.heading ? `${block.attrs.level}` : block?.type === N.paragraph ? '0' : '';
  const marked = (mark: MarkType) => !!state && (state.selection.empty ? !!mark.isInSet(state.storedMarks ?? state.selection.$from.marks()) : state.doc.rangeHasMark(state.selection.from, state.selection.to, mark));
  const button = (name: string, on: boolean, act: () => void, title?: string) => <button title={title} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={act}>{name}</button>;
  const plain = (name: string, act: () => void) => <button onMouseDown={(e) => e.preventDefault()} onClick={act}>{name}</button>;
  const openMenu = () => {
    v!.focus();
    v!.dispatch(v!.state.tr.scrollIntoView());
    setMenu({ kind: 'block', query: '', at: 0, ...place(v!, v!.state.selection.from) });
  };

  const link = state && linkAt(state), held = state && holder(state), chosen = state?.selection instanceof NodeSelection ? state.selection.node : null;
  const change = (attrs: Record<string, string>) => {
    const now = view.current!, tr = now.state.tr, pos = now.state.selection.from;
    for (const [name, value] of Object.entries(attrs)) tr.setNodeAttribute(pos, name, value);
    now.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
  };
  const setLink = (given: string) => {
    const now = view.current!, { from, to, empty } = now.state.selection, old = linkAt(now.state), tr = now.state.tr;
    const href = /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(given) ? `https://${given}` : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(given) ? `mailto:${given}` : given;
    if (given && !safeHref(href)) return 'Use an address that starts with https://';
    const a = old && empty ? old.from : from, b = old && empty ? old.to : to;
    if (a === b && href) tr.insertText(given, a).addMark(a, a + given.length, M.link.create({ href }));
    else { tr.removeMark(a, b, M.link); if (href) tr.addMark(a, b, M.link.create({ href })); }
    now.dispatch(tr);
    setLinking(false);
    now.focus();
    return '';
  };
  const item = state && state.selection.$from.parent.type === N.item && block?.attrs.kind === 'checks' ? state.selection.$from : null;

  return (
    <div className="visual">
      <div className="tools" role="toolbar" aria-label="Format text">
        <select aria-label="Text style" value={style} onChange={(e) => run(turn(e.target.value === '0' ? TEXT : { type: N.heading, attrs: { level: Number(e.target.value) } }, false))()}>
          {!style && <option value="">Style</option>}<option value="0">Text</option><option value="2">Heading</option><option value="3">Subheading</option>
        </select>
        {button('Bold', marked(M.strong), run(toggleMark(M.strong)), 'Ctrl or Cmd + B')}
        {button('Italic', marked(M.em), run(toggleMark(M.em)), 'Ctrl or Cmd + I')}
        {button('Code', marked(M.code), run(toggleMark(M.code)), 'Ctrl or Cmd + E')}
        {button('Link', !!link, () => setLinking(true), 'Ctrl or Cmd + K')}
        {button('Bullets', block?.attrs.kind === 'bullets', run(turn(list('bullets'))))}
        {button('Numbers', block?.attrs.kind === 'numbers', run(turn(list('numbers'))))}
        {button('Checklist', block?.attrs.kind === 'checks', run(turn(list('checks'))))}
        {button('Quote', block?.type === N.quote, run(turn({ type: N.quote, attrs: { kind: null } })))}
        {blocks.filter((b) => ['Table', 'Status'].includes(b.name)).map((b) => <span key={b.name}>{plain(b.name, () => { v!.dispatch(insert(v!.state, b)); v!.focus(); })}</span>)}
        {plain('More blocks', openMenu)}
      </div>
      <div className="tools about" role="toolbar" aria-label="Options for the selection">
        {linking || link ? <LinkField key={`${link?.from}${linking}`} href={link?.href ?? ''} focus={linking} save={setLink} remove={link ? () => setLink('') : undefined} close={() => { setLinking(false); v!.focus(); }} />
          : chosen?.type === N.status ? <>
            <label><span>Label</span><input value={chosen.attrs.label} onChange={(e) => change({ label: e.target.value })} /></label>
            <label><span>Colour</span><select value={chosen.attrs.colour} onChange={(e) => change({ colour: e.target.value })}>{COLOURS.map((c) => <option key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</option>)}</select></label>
          </> : chosen?.type === N.page ? <>
            <label><span>Page</span><select value={chosen.attrs.title} onChange={(e) => change({ title: e.target.value })}>{[...new Set([chosen.attrs.title, ...titles])].map((t) => <option key={t}>{t}</option>)}</select></label>
            <label><span>Text shown</span><input value={chosen.attrs.label} placeholder={chosen.attrs.title} onChange={(e) => change({ label: e.target.value })} /></label>
          </> : held ? <>
            {held.node.type === N.pre && <label><span>Language</span><input value={held.node.attrs.info} onChange={(e) => { const now = view.current!; now.dispatch(now.state.tr.setNodeAttribute(held.pos, 'info', e.target.value)); }} /></label>}
            {state && tableAt(state) && <>{plain('Add row', run(tableEdits.rowBelow))}{plain('Add column', run(tableEdits.columnRight))}{plain('Delete row', run(tableEdits.deleteRow))}{plain('Delete column', run(tableEdits.deleteColumn))}</>}
            {plain('Text above', run(beside(-1)))}{plain('Text below', run(beside(1)))}{plain('Delete block', run(removeHolder))}
          </> : block?.type === N.quote ? (
            <label><span>Look</span><select value={block.attrs.kind ?? ''} onChange={(e) => run(turn({ type: N.quote, attrs: { kind: e.target.value || null } }, false))()}><option value="">Quote</option><option value="note">Note</option><option value="tip">Tip</option><option value="warning">Warning</option></select></label>
          ) : item ? button('Done', item.parent.attrs.done, run((s, go) => { go?.(s.tr.setNodeAttribute(s.selection.$from.before(), 'done', !s.selection.$from.parent.attrs.done)); return true; }))
          : <span className="hint">Type / for blocks and [[ to link a page</span>}
      </div>
      {fault && <p className="fault" role="alert">Your last changes are not being kept. Copy your text, then undo the last change or choose Markdown.</p>}
      <div className="area" ref={box}>
        <div className="surface" onMouseDown={(e) => { if (e.target === e.currentTarget && v) { e.preventDefault(); v.dispatch(v.state.tr.setSelection(TextSelection.atEnd(v.state.doc))); v.focus(); } }} />
        {menu && <Menu label={menu.kind === 'page' ? 'Link a page' : 'Insert a block'} found={found} at={menu.at} x={menu.x} y={menu.y} up={menu.up} pick={pick} />}
      </div>
      {[...parts.current.values()].map((p) => createPortal(<Controls part={p} preview={preview} />, p.ui, `${p.id}`))}
    </div>
  );
}

function LinkField({ href, focus, save, remove, close }: { href: string; focus: boolean; save: (href: string) => string; remove?: () => void; close: () => void }) {
  const [value, setValue] = useState(href), [fault, setFault] = useState('');
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) box.current!.focus(); }, [focus]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); setFault(save(value.trim())); }}>
      <label><span>Web address</span><input ref={box} value={value} placeholder="https://" aria-invalid={!!fault} aria-describedby="link-fault" onChange={(e) => { setValue(e.target.value); setFault(''); }} onKeyDown={(e) => { if (e.key === 'Escape') close(); }} /></label>
      <button type="submit">Save link</button>
      {remove && <button type="button" onClick={remove}>Remove link</button>}
      <span id="link-fault" role="alert">{fault}</span>
    </form>
  );
}
