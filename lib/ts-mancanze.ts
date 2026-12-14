/**
 * Che cosa manca per compilare bene il documento in TeamSystem, e dove si sistema con un clic (richiesta di Teo del
 * 14/12/2026: «ogni passo dice cosa manca e porta con un clic dove si sistema»). È un'etichetta calcolata al momento:
 * non blocca niente, non disattiva mai «Copia», non è uno stato nuovo. Calcolo puro.
 */
import { customerMissing, openOrderLines, type Order, type State } from './domain.ts';
import { orderPalletsInfo } from './pallet-config.ts';

/** Dove si sistema: la schermata e il campo su cui mettere il cursore. */
export type Dove =
  | { kind: 'cliente'; customerId?: string; campo: 'code' | 'vatNumber' | 'taxCode' | 'legalAddress' | 'addresses' }
  | { kind: 'articolo'; itemId: string; campo: string }
  | { kind: 'pedane'; orderId: string }
  | { kind: 'mezzo'; orderId: string }
  | { kind: 'lotto'; lotCode: string }
  /** Conferma del carico dell'ordine (flusso completo, F1b): pronto senza conferma o «da chiarire». */
  | { kind: 'conferma'; orderId: string }
  /** Scarto del cartone rotto (lot.scrap con brokenOf {orderId, n}) del lotto lotId. */
  | { kind: 'scarto'; orderId: string; n: number; lotId: string }
  | { kind: 'impostazioni'; campo: 'tsCustomerCode' };

export type Mancanza = { key: string; testo: string; dove: Dove };

const SEDE: Record<string, string> = { 'indirizzo della sede legale': 'indirizzo', CAP: 'CAP', comune: 'comune', provincia: 'provincia' };

/** Lotti dell'uscita in corso: quelli del pronto, altrimenti le righe ancora aperte. */
function lotIdsOf(o: Order): string[] {
  if (o.status === 'prepared' && o.prepared) return o.prepared.lines.filter(l => l.quantity > 0).map(l => l.lotId);
  return openOrderLines(o).map(l => l.lotId);
}

/**
 * Cartoni rotti non ancora scartati (R7 v4, correzioni v4.1 punto 4): del pronto in corso e delle uscite già partite,
 * dalla prima registrazione di ogni uscita (quella che lot.scrap con brokenOf aggiorna).
 */
function openBroken(o: Order): { n: number; lotId: string; quantity: number; decide: boolean }[] {
  const out: { n: number; lotId: string; quantity: number; decide: boolean }[] = []; const seen = new Set<number>();
  for (const p of [...o.documents.map(d => d.prepared), ...(o.status === 'prepared' ? [o.prepared] : [])]) {
    if (!p || seen.has(p.n)) continue;
    seen.add(p.n);
    for (const b of p.broken ?? []) if (!b.scrapped) out.push({ n: p.n, lotId: b.lotId, quantity: b.quantity, decide: b.decide === true });
  }
  return out;
}

/** Mancanze degli ordini dati, senza doppioni (stesso cliente, stesso lotto, stesso articolo una volta sola). */
export function tsMancanze(state: State, orderIds: string[]): Mancanza[] {
  const out = new Map<string, Mancanza>();
  const add = (m: Mancanza) => { if (!out.has(m.key)) out.set(m.key, m); };
  const customers = new Map((state.customers ?? []).map(c => [c.id, c]));
  const lots = new Map(state.lots.map(l => [l.id, l])); const products = new Map(state.products.map(p => [p.id, p]));
  const wanted = new Set(orderIds); let found = false;
  for (const o of state.orders) {
    if (!wanted.has(o.id)) continue;
    found = true;
    const c = o.customerId ? customers.get(o.customerId) : undefined;
    if (!c) add({ key: `cliente-nuovo:${o.customer.toLocaleLowerCase('it').trim()}`, testo: `Manca ${o.customer} in anagrafica`, dove: { kind: 'cliente', campo: 'code' } });
    else {
      if (!c.code?.trim()) add({ key: `cliente:${c.id}:code`, testo: `Manca il codice cliente TeamSystem di ${c.name}`, dove: { kind: 'cliente', customerId: c.id, campo: 'code' } });
      const missing = customerMissing(c);
      if (missing.includes('partita IVA') && missing.includes('codice fiscale')) add({ key: `cliente:${c.id}:vatNumber`, testo: `Manca la partita IVA o il codice fiscale di ${c.name}`, dove: { kind: 'cliente', customerId: c.id, campo: 'vatNumber' } });
      const sede = missing.filter(x => x in SEDE).map(x => SEDE[x]);
      if (sede.length) add({ key: `cliente:${c.id}:legalAddress`, testo: `Manca nella sede legale di ${c.name}: ${sede.join(', ')}`, dove: { kind: 'cliente', customerId: c.id, campo: 'legalAddress' } });
    }
    if (o.delivery === 'noi') {
      if (!o.deliveryAddress?.trim()) add({ key: `indirizzo:${o.id}`, testo: `Manca l’indirizzo di consegna di ${o.customer}`, dove: { kind: 'cliente', ...(c ? { customerId: c.id } : {}), campo: 'addresses' } });
      if (!o.plan?.vehicleId) add({ key: `mezzo:${o.id}`, testo: `Manca il mezzo nel piano di carico di ${o.customer}`, dove: { kind: 'mezzo', orderId: o.id } });
    }
    // Conferma del carico (F1b): i pronti salvati da questa versione l'hanno sempre; quelli di prima no.
    if (o.status === 'prepared' && !o.prepared?.confirm) add({ key: `conferma:${o.id}`, testo: `Manca la conferma del carico di ${o.customer}`, dove: { kind: 'conferma', orderId: o.id } });
    if (o.unclear) add({ key: `chiarire:${o.id}`, testo: `Da chiarire: ${o.unclear.row !== undefined ? `riga R${o.unclear.row} di` : 'ordine di'} ${o.customer} (${o.unclear.note})`, dove: { kind: 'conferma', orderId: o.id } });
    for (const b of openBroken(o)) {
      const lot = lots.get(b.lotId); const p = lot ? products.get(lot.productId) : undefined;
      const label = `${p ? `${p.code} ` : ''}lotto ${lot?.code ?? '—'} × ${b.quantity} (cartone rotto)`;
      add({ key: `scarto:${o.id}:${b.n}:${b.lotId}`, testo: b.decide ? `Scarto da registrare dall’amministrazione: ${label}` : `Scarto non registrato: ${label}`, dove: { kind: 'scarto', orderId: o.id, n: b.n, lotId: b.lotId } });
    }
    if (orderPalletsInfo(state, o).stale) add({ key: `pedane:${o.id}`, testo: `Da rifare: le pedane di ${o.customer}`, dove: { kind: 'pedane', orderId: o.id } });
    for (const lotId of lotIdsOf(o)) {
      const lot = lots.get(lotId); if (!lot) continue;
      const p = products.get(lot.productId);
      if (p && !p.code.trim()) add({ key: `articolo:${p.id}`, testo: `Manca il codice dell’articolo ${p.name}`, dove: { kind: 'articolo', itemId: p.id, campo: 'code' } });
      if (!lot.expiry) add({ key: `lotto:${lot.code}`, testo: `Manca il TMC del lotto ${lot.code}`, dove: { kind: 'lotto', lotCode: lot.code } });
    }
  }
  if (found && !state.carichi?.tsCustomerCode) add({ key: 'impostazioni:tsCustomerCode', testo: 'Manca la conferma che i codici dei clienti sono quelli di TeamSystem', dove: { kind: 'impostazioni', campo: 'tsCustomerCode' } });
  return [...out.values()];
}
