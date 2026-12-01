import {useEffect, useRef, type ReactNode} from 'react';

export function StudioMenu({label, trigger, className, children}: {
 label: string;
 trigger: ReactNode;
 className: string;
 children: ReactNode;
}) {
 const menu = useRef<HTMLDetailsElement>(null);
 const summary = useRef<HTMLElement>(null);

 function dismiss(restoreFocus = false) {
  if (!menu.current?.open) return;
  if (restoreFocus) summary.current?.focus({preventScroll:true});
  menu.current.open = false;
 }

 useEffect(() => {
  function outside(event: PointerEvent) {
   if (event.target instanceof Node && !menu.current?.contains(event.target)) dismiss();
  }
  document.addEventListener('pointerdown', outside);
  return () => document.removeEventListener('pointerdown', outside);
 }, []);

 return <details ref={menu} className={className}
  onBlur={event => {
   if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss();
  }}
  onKeyDown={event => {
   if (event.key !== 'Escape' || !menu.current?.open) return;
   event.preventDefault();
   event.stopPropagation();
   dismiss(true);
  }}>
  <summary ref={summary} aria-label={label} title={label}>{trigger}</summary>
  <div onClick={event => {
   if (!(event.target instanceof Element)) return;
   const button = event.target.closest<HTMLButtonElement>('button');
   if (button && event.currentTarget.contains(button) && !button.disabled) dismiss(true);
  }}>{children}</div>
 </details>;
}
