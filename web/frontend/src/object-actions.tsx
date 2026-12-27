import {useState, type ReactElement} from 'react';
import * as Menu from '@radix-ui/react-context-menu';
import i18n from './i18n';

export type ObjectAction = {id: string; label: string; run: () => void; disabled?: boolean};
type Entry = {label: string; actions: ObjectAction[]};

function ActionMenu({label, actions}: Entry) {
  return <Menu.Portal container={document.querySelector('.studio') as HTMLElement || undefined}>
    <Menu.Content className="object-actions" aria-label={label} collisionPadding={10}>
      <Menu.Label className="object-actions-label">{label}</Menu.Label>
      {actions.map(action => <Menu.Item key={action.id} disabled={action.disabled} onSelect={action.run}>
        {action.label}
      </Menu.Item>)}
    </Menu.Content>
  </Menu.Portal>;
}

type ListActionsProps = {
  children: ReactElement;
  attribute: 'data-chapter-key' | 'data-command-key';
  resolve: (key: string) => Entry | undefined;
};

// One menu per list. Resolve the active item again after reordering or async updates.
export function ListActions({children, attribute, resolve}: ListActionsProps) {
  const [key, setKey] = useState('');
  const entry = key ? resolve(key) : undefined;
  function itemKey(target: EventTarget) {
    if (!(target instanceof Element)) return '';
    return target.closest('[' + attribute + ']')?.getAttribute(attribute) || '';
  }
  return <Menu.Root dir={i18n.dir()} onOpenChange={open => { if (!open) setKey(''); }}>
    <Menu.Trigger asChild
      onContextMenu={event => {
        const next = itemKey(event.target);
        if (!next) event.preventDefault();
        setKey(next);
      }}
      onPointerDown={event => {
        if (event.pointerType !== 'mouse') setKey(itemKey(event.target));
      }}>
      {children}
    </Menu.Trigger>
    {entry && <ActionMenu {...entry}/>}
  </Menu.Root>;
}

export function ObjectActions({children, ...entry}: Entry & {children: ReactElement}) {
  return <Menu.Root dir={i18n.dir()}>
    <Menu.Trigger asChild>{children}</Menu.Trigger>
    <ActionMenu {...entry}/>
  </Menu.Root>;
}
