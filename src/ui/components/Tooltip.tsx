// App-wide hover tooltips, replacing the OS ones. Any element with data-tip="…" gets one;
// a stray title="…" is converted on hover so the OS tooltip never shows. Elements inside
// [data-notip] (which draw their own hover card) get none.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Tip {
  text: string;
  /** anchor: the point the tooltip hangs from or sits above */
  x: number;
  y: number;
  above: boolean;
}

const DELAY = 350;
const WARM = 400; // moving between tooltipped elements shortly after one closed shows the next at once

export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastHidden = 0;
    let mouse = { x: 0, y: 0 };

    const textOf = (el: HTMLElement) => {
      const t = el.getAttribute('title');
      if (t !== null) {
        el.removeAttribute('title');
        if (t) el.setAttribute('data-tip', t);
      }
      return el.getAttribute('data-tip') || '';
    };
    const place = (el: HTMLElement): Tip | null => {
      if (!el.isConnected) return null;
      const text = textOf(el);
      if (!text.trim()) return null;
      const r = el.getBoundingClientRect();
      // big elements (cards, panes): hang it from the pointer; small ones (buttons): from the element
      const big = r.height > 44;
      const x = big ? mouse.x : r.left + r.width / 2;
      const below = big ? mouse.y + 18 : r.bottom + 6;
      const above = below + 80 > window.innerHeight;
      return { text, x, y: above ? (big ? mouse.y - 10 : r.top - 6) : below, above };
    };
    const hide = () => {
      clearTimeout(timer);
      if (current) lastHidden = Date.now();
      current = null;
      setTip(null);
    };
    const onOver = (e: MouseEvent) => {
      mouse = { x: e.clientX, y: e.clientY };
      const t = e.target;
      if (!(t instanceof Element)) return;
      const el = t.closest('[data-tip],[title]') as HTMLElement | null;
      const blocked = !!t.closest('[data-notip]');
      if (el && !blocked) textOf(el);
      if (blocked || !el) return void (current && hide());
      if (el === current) return;
      hide();
      current = el;
      const show = () => current === el && setTip(place(el));
      if (Date.now() - lastHidden < WARM) show();
      else timer = setTimeout(show, DELAY);
    };
    const onMove = (e: MouseEvent) => (mouse = { x: e.clientX, y: e.clientY });
    const onLeaveWindow = (e: MouseEvent) => !e.relatedTarget && hide();
    // keep the text current if the element's tooltip changes while it's showing
    const mo = new MutationObserver(() => current && setTip((cur) => (cur ? place(current!) : cur)));
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-tip', 'title'] });

    document.addEventListener('mouseover', onOver, true);
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseout', onLeaveWindow, true);
    for (const ev of ['mousedown', 'keydown', 'wheel', 'dragstart', 'blur'] as const) window.addEventListener(ev, hide, true);
    return () => {
      mo.disconnect();
      document.removeEventListener('mouseover', onOver, true);
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseout', onLeaveWindow, true);
      for (const ev of ['mousedown', 'keydown', 'wheel', 'dragstart', 'blur'] as const) window.removeEventListener(ev, hide, true);
    };
  }, []);

  // keep it on screen horizontally
  useLayoutEffect(() => {
    const b = boxRef.current;
    if (!b || !tip) return setShift(0);
    const r = b.getBoundingClientRect();
    const left = tip.x - r.width / 2;
    setShift(left < 8 ? 8 - left : left + r.width > window.innerWidth - 8 ? window.innerWidth - 8 - (left + r.width) : 0);
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={boxRef}
      className="tip"
      style={{ left: tip.x + shift, top: tip.y, transform: `translate(-50%, ${tip.above ? '-100%' : '0'})` }}
    >
      {tip.text}
    </div>
  );
}
