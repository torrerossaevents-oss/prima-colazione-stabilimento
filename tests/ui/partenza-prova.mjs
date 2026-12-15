/**
 * Partenza di un ordine nuovo nelle prove dell'interfaccia (collaudo giro 2, punto 8): l'ordine pronto passa a TeamSystem,
 * si registra il numero del documento emesso e poi parte con il carico; con «consegniamo noi» serve il mezzo (ATP valido).
 * Il riferimento libero vale solo per gli ordini di prima. Solo dati «PROVA», solo anteprima locale.
 *
 * post(action) manda un'azione al server; state() rilegge lo stato. L'ordine deve essere già pronto (order.prepare).
 */
export async function partiConDocumento({ post, state, orderId, number, date, vehicleId, kind = 'DDT', pallets = 1, extra = {} }) {
  await post({ type: 'ts.send', groups: [{ orderIds: [orderId], kind }] });
  const o = (await state()).orders.find(x => x.id === orderId);
  await post({ type: 'ts.issue', entries: [{ ref: o.ts.ref, number, date }], source: 'mano' });
  // Scarico automatico (flusso completo, F6): con il carico confermato il numero ha già fatto partire l'ordine (per esempio chi
  // ritira); allora non si registra una seconda partenza (unione dei pezzi, 15/12/2026).
  if ((await state()).orders.find(x => x.id === orderId).status !== 'prepared') return;
  if (o.delivery === 'noi' && !vehicleId) throw new Error('Con «consegniamo noi» serve il mezzo.');
  await post({ type: 'order.dispatch', orderId, load: { pallets, epalOut: 0, ...(o.delivery === 'noi' ? { vehicleId } : {}) }, ...extra });
}
