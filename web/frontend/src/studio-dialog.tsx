import {t as translateUI,useUiTranslation} from './i18n';
import {useRef,type ReactNode} from 'react';
import * as Dialog from '@radix-ui/react-dialog';

export function useDialogFocusReturn(){
 const opener=useRef<HTMLElement|null>(null);
 return {
  onOpenAutoFocus:()=>{opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;},
  onCloseAutoFocus:(event:Event)=>{
   if(!opener.current?.isConnected||!opener.current.getClientRects().length)return;
   event.preventDefault();opener.current.focus({preventScroll:true});
  },
 };
}

export function StudioDialog({title,children,onClose,className='',onCloseAutoFocus}:{
 title:string;
 children:ReactNode;
 onClose:()=>void;
 className?:string;
 onCloseAutoFocus?:(event:Event)=>void;
}){
 useUiTranslation('common');
 const focusReturn=useDialogFocusReturn();
 const composing=useRef(false);
 return <Dialog.Root open onOpenChange={open=>{if(!open)onClose();}}>
  <Dialog.Portal container={document.querySelector<HTMLElement>('.studio')||undefined}>
   <Dialog.Overlay className="studio-overlay"/>
   <Dialog.Content className={'studio-dialog night-dialog '+className} aria-describedby={undefined}
    onOpenAutoFocus={focusReturn.onOpenAutoFocus}
    onCompositionStartCapture={()=>{composing.current=true;}}
    onCompositionEndCapture={()=>{composing.current=false;}}
    onBlurCapture={()=>{composing.current=false;}}
    onEscapeKeyDown={event=>{
     // Radix handles Escape on the document before the input's own key handler.
     if(event.isComposing||event.keyCode===229||composing.current)event.preventDefault();
    }}
    onCloseAutoFocus={event=>{
     onCloseAutoFocus?.(event);
     if(!event.defaultPrevented)focusReturn.onCloseAutoFocus(event);
    }}>
    <div className="dialog-heading"><Dialog.Title>{title}</Dialog.Title><button type="button" aria-label={translateUI('common:closeDialog')} onClick={onClose}><span aria-hidden="true">×</span></button></div>
    {children}
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>;
}
