/**
 * Blocco dello scorrimento della pagina condiviso tra le finestre (scheda cliente, import dei clienti, inventario):
 * un contatore, così la pagina torna a scorrere solo quando l'ultima finestra si chiude, in qualsiasi ordine.
 */
let open = 0;
let saved = '';
export function lockScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (open++ === 0) { saved = document.body.style.overflow; document.body.style.overflow = 'hidden'; }
  let released = false;
  return () => { if (released) return; released = true; if (--open === 0) document.body.style.overflow = saved; };
}
