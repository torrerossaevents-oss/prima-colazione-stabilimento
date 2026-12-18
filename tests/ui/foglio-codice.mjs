/**
 * Correzione giro 1 (osservatore): dall'API il pronto vuole il codice del foglio stampato (lib/domain.ts, SHEET_MISSING_TEXT).
 * Le prove a video che preparano i dati con l'API aggiungono il codice come lo scriverebbe l'ufficio dal foglio:
 * orderSheetCode dell'ordine nello stato del server. Il «ha preso un altro lotto» delle pagine di prima (altLot) resta senza.
 */
import { applyAction, openOrderLines, orderSheetCode } from '../../lib/domain.ts';

export async function withSheet(base, action) {
  if (!action || action.type !== 'order.prepare' || action.sheet !== undefined) return action;
  if (Array.isArray(action.lines) && action.lines.some(l => l && l.altLot === true)) return action;
  const state = (await (await fetch(base + '/api/workspace')).json()).state;
  const order = state.orders.find(o => o.id === action.orderId);
  return order ? { ...action, sheet: orderSheetCode(order) } : action;
}

/**
 * Modalità prova (stato nel browser): scrive nella finestra aperta il codice del foglio dell'ordine scelto da pick(state),
 * come l'ufficio lo copia dal foglio stampato.
 */
export async function typeTrialSheet(page, pick) {
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1') ?? '{}'));
  const order = pick(state);
  if (!order) throw new Error('Ordine non trovato nello stato di prova.');
  await page.getByRole('dialog').last().locator('input[name="sheetCode"]').first().fill(orderSheetCode(order));
}

/**
 * Pronto «di prima» con tutte le righe spuntate «ha preso un altro lotto» (altLot), come lo salvava la versione pubblicata
 * prima del flusso completo: la conferma del carico di adesso non lo offre più. Si scrive nello stato di prova del browser
 * con le regole del dominio (senza sheetRequired, come le pagine di prima) e si ricarica la pagina.
 */
export async function injectOldAltLot(page, pick) {
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1') ?? '{}'));
  const order = pick(state);
  if (!order) throw new Error('Ordine non trovato nello stato di prova.');
  const lines = openOrderLines(order).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped, altLot: true }));
  const next = applyAction(state, { type: 'order.prepare', orderId: order.id, lines }, { actor: 'Operatore PROVA' });
  await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), ['prima-colazione-prova-v1', next]);
  await page.reload();
  await afterReload(page);
}

/**
 * Pronto «di prima» senza conferma del carico, come lo salvava la versione pubblicata (nessun campo confirm): «Lotto preso
 * diverso» resta possibile solo su questi pronti (F5b, components/orders-panel.tsx). Si scrive nello stato di prova.
 */
export async function injectOldPrepare(page, pick) {
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1') ?? '{}'));
  const order = pick(state);
  if (!order) throw new Error('Ordine non trovato nello stato di prova.');
  const next = applyAction(state, { type: 'order.prepare', orderId: order.id }, { actor: 'Operatore PROVA' });
  const o = next.orders.find(x => x.id === order.id); delete o.prepared.confirm;
  await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), ['prima-colazione-prova-v1', next]);
  await page.reload();
  await afterReload(page);
}

/**
 * Modalità prova con «Scarico automatico al numero» spento (Configurazione, carichi.update autoUnload: false): per le prove
 * delle regole del numero di TeamSystem prima della partenza (numero sostituito, «usalo qui», tipo cambiato). Con il
 * carico confermato e lo scarico acceso il numero farebbe partire subito l'ordine (tests/auto-unload.test.ts).
 */
export async function trialManualUnload(page) {
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('prima-colazione-prova-v1') ?? '{}'));
  const next = applyAction(state, { type: 'carichi.update', settings: { autoUnload: false } }, { actor: 'Operatore PROVA' });
  await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), ['prima-colazione-prova-v1', next]);
  await page.reload();
  await afterReload(page);
}

/** Dopo il ricaricamento la pagina rilegge l'archivio: si aspetta che la prova sia di nuovo attiva e i pulsanti liberi. */
async function afterReload(page) {
  await page.locator('.site-status').first().waitFor({ state: 'attached' });
  await page.getByText('Nulla viene salvato').first().waitFor();
  await page.waitForTimeout(1500);
}
