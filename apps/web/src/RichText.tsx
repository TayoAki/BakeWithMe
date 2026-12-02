// A small rich text box: bold, italic, underline, bulleted and numbered lists. What it saves is plain text with
// light marks (**bold**, *italic*, __underline__, "• " and "1. " lines), which the guide pages are drawn from.
import { useEffect, useRef, type ReactNode } from 'react';

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const inline = (line: string) => esc(line).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/__(.+?)__/g, '<u>$1</u>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/\*\*|__|\*/g, '');
export function toHtml(src: string): string {
  const out: string[] = [];
  let list: { tag: string; items: string[] } | null = null;
  const flush = () => { if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${x}</li>`).join('')}</${list.tag}>`); list = null; };
  for (const line of src.split('\n')) {
    const b = line.match(/^\s*[•\-]\s+(.*)$/), n = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const tag = b ? 'ul' : n ? 'ol' : null;
    if (tag) { if (list && list.tag !== tag) flush(); list ??= { tag, items: [] }; list.items.push(inline((b ?? n)![1])); }
    else { flush(); out.push(`<div>${line.trim() ? inline(line) : '<br>'}</div>`); }
  }
  flush();
  return out.join('');
}

/** Reads the edited box back into marked text. */
export function fromDom(root: Node): string {
  const lines: string[] = [];
  let cur = '';
  const end = () => { lines.push(cur); cur = ''; };
  const text = (node: Node, bold: boolean, italic: boolean, under: boolean) => {
    for (const c of Array.from(node.childNodes)) {
      if (c.nodeType === Node.TEXT_NODE) {
        const t = (c.textContent ?? '').replace(/[*_]{2,}|\*/g, '').replace(/\u00a0/g, ' ');
        if (!t) continue;
        // Marks hug the words, so trailing spaces stay outside them.
        const lead = t.match(/^\s*/)![0], tail = t.match(/\s*$/)![0], core = t.slice(lead.length, t.length - tail.length);
        const wrap = `${bold ? '**' : ''}${under ? '__' : ''}${italic ? '*' : ''}`;
        cur += core ? `${lead}${wrap}${core}${[...wrap].reverse().join('')}${tail}` : t;
        continue;
      }
      if (!(c instanceof HTMLElement)) continue;
      const tag = c.tagName, st = c.style;
      if (tag === 'BR') { end(); continue; }
      if (tag === 'UL' || tag === 'OL') { if (cur) end(); let k = 0; for (const li of Array.from(c.children)) { k++; cur = tag === 'UL' ? '• ' : `${k}. `; text(li, bold, italic, under); end(); } continue; }
      const block = tag === 'DIV' || tag === 'P' || tag === 'LI';
      if (block && cur) end();
      text(c, bold || tag === 'B' || tag === 'STRONG' || Number(st.fontWeight) >= 600 || st.fontWeight === 'bold', italic || tag === 'I' || tag === 'EM' || st.fontStyle === 'italic', under || tag === 'U' || st.textDecoration.includes('underline'));
      if (block && (cur || !c.textContent)) end();
    }
  };
  text(root, false, false, false);
  if (cur) end();
  return lines.join('\n').replace(/\*\*\*\*|____|(?<!\*)\*\*(?!\*)(?=\s*\*\*)/g, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
}
export const plainLength = (src: string) => src.replace(/\*\*|__|\*/g, '').length;

const tool = (label: string, cmd: string, face: ReactNode) => ({ label, cmd, face });
const TOOLS = [
  tool('Bold', 'bold', <b>B</b>), tool('Italic', 'italic', <i>I</i>), tool('Underline', 'underline', <u>U</u>),
  tool('Bulleted list', 'insertUnorderedList', <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M9 6.500h11M9 12h11M9 17.500h11" /><circle cx="4.500" cy="6.500" r="1" fill="currentColor" /><circle cx="4.500" cy="12" r="1" fill="currentColor" /><circle cx="4.500" cy="17.500" r="1" fill="currentColor" /></svg>),
  tool('Numbered list', 'insertOrderedList', <span className="gd-num">1.</span>),
];

export function RichText({ id, value, onChange, max, label }: { id: string; value: string; onChange: (next: string) => void; max: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  // The box owns its contents while someone types; it is refilled only when the text changes from outside.
  useEffect(() => { const el = box.current; if (el && value !== last.current) { el.innerHTML = toHtml(value); last.current = value; } }, [value]);
  const read = () => { const el = box.current; if (!el) return; const next = fromDom(el); last.current = next; onChange(next); };
  const run = (cmd: string) => { box.current?.focus(); document.execCommand(cmd); read(); };
  return (
    <div className="gd-editor">
      <div className="gd-tools" role="toolbar" aria-label="Formatting">
        {TOOLS.map((t) => <button key={t.cmd} type="button" className="icon-btn gd-tool" aria-label={t.label} title={t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => run(t.cmd)}>{t.face}</button>)}
      </div>
      <div id={id} ref={box} className="gd-rich" contentEditable role="textbox" aria-multiline="true" aria-label={label} suppressContentEditableWarning
        onInput={read}
        onBeforeInput={(e) => { const ev = e.nativeEvent as InputEvent; if (ev.inputType?.startsWith('insert') && ev.inputType !== 'insertParagraph' && plainLength(last.current ?? '') >= max && !window.getSelection()?.toString()) e.preventDefault(); }}
        onPaste={(e) => { e.preventDefault(); const room = Math.max(0, max - plainLength(last.current ?? '')); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').slice(0, room)); }}
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && ['b', 'i', 'u'].includes(e.key.toLowerCase())) { e.preventDefault(); run({ b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()]!); } }} />
    </div>
  );
}
