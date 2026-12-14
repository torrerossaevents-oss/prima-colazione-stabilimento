/**
 * Messaggi di controllo dei moduli in italiano (simulazione breve, 14/12/2026): il browser li scrive nella sua lingua
 * («Please select an item in the list»). Si mettono sul <form>: all'«invalid» il messaggio italiano, appena si scrive o si
 * sceglie il messaggio si toglie (per i pulsanti di scelta su tutto il gruppo), così il modulo torna valido.
 */
import type { SyntheticEvent } from 'react';

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isField = (t: EventTarget | null): t is Field => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

/** Il messaggio italiano per il primo problema del campo ('' = nessuno). */
export function italianMessage(el: Field): string {
  const v = el.validity;
  if (v.valueMissing) {
    if (el instanceof HTMLSelectElement) return 'Scegli una voce dall’elenco.';
    if (el.type === 'radio') return 'Scegli una delle opzioni.';
    if (el.type === 'checkbox') return 'Spunta la casella per continuare.';
    return 'Compila questo campo.';
  }
  if (el instanceof HTMLInputElement) {
    if (v.rangeUnderflow) return `Il valore più piccolo è ${el.min}.`;
    if (v.rangeOverflow) return `Il valore più grande è ${el.max}.`;
    if (v.stepMismatch) return 'Scrivi un numero intero.';
    if (v.badInput || v.typeMismatch) return 'Il valore scritto non è valido.';
    if (v.tooShort) return `Scrivi almeno ${el.minLength} caratteri.`;
    if (v.patternMismatch) return 'Il formato non è quello richiesto.';
  }
  return '';
}

/** Toglie il messaggio dal campo e, per i pulsanti di scelta, da tutto il gruppo. */
function clear(t: EventTarget | null) {
  if (!isField(t)) return;
  if (t instanceof HTMLInputElement && t.type === 'radio' && t.name && t.form) {
    for (const r of t.form.querySelectorAll<HTMLInputElement>('input[type="radio"]')) if (r.name === t.name) r.setCustomValidity('');
  } else t.setCustomValidity('');
}

/** Da spargere sul <form>: `<form {...ITALIAN_VALIDITY}>`. */
export const ITALIAN_VALIDITY = {
  onInvalidCapture: (e: SyntheticEvent<HTMLFormElement>) => {
    const t = e.target; if (!isField(t)) return;
    t.setCustomValidity('');
    const text = italianMessage(t); if (text) t.setCustomValidity(text);
  },
  onInputCapture: (e: SyntheticEvent<HTMLFormElement>) => clear(e.target),
  onChangeCapture: (e: SyntheticEvent<HTMLFormElement>) => clear(e.target),
};
