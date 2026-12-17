/**
 * Configurazione › Carichi e documenti (pezzo 4 dei carichi, 11/12/2026): conti puri per i mezzi, le impostazioni dei
 * carichi e lo spazio dei dati operativi. Nessuna regola nuova: le regole restano in lib/domain.ts (vehicle.*, carichi.update).
 */
import { atpExpiryDay, atpStatus, normalizePlate, type CarichiSettings, type CarichiSettingsInput, type DocKind, type Vehicle, type VehicleInput } from './domain.ts';

/** Testi di base delle impostazioni (stessi di lib/domain.ts quando la chiave è assente). */
export const TRANSPORT_REASON_BASE = 'Vendita';
export const FOOT_NOTES_BASE = 'Prodotto surgelato – conservare a −18 °C o più freddo.';
/** Soglie dello spazio dei dati: avviso da 1,2 MB, rosso da 1,6 MB (il limite di sempre è 2 MB). */
export const STATE_WARN_BYTES = 1_200_000;
export const STATE_STOP_BYTES = 1_600_000;
/** Scelte della valvola manuale (giorni degli ordini chiusi a portata di mano). */
export const HOT_DAY_CHOICES = [30, 21, 14, 10, 7] as const;
export const EPAL_VALUE_ERROR = 'Valore di un’EPAL: scrivi un importo come 10,97.';

export type StateLevel = 'ok' | 'warn' | 'stop';
export function stateLevel(bytes: number): StateLevel {
  return bytes < STATE_WARN_BYTES ? 'ok' : bytes < STATE_STOP_BYTES ? 'warn' : 'stop';
}
/** «0,8 MB» con un decimale, troncato (così il testo non supera mai la soglia del colore); sopra zero almeno 0,1. */
function mbText(bytes: number): string {
  const tenths = Math.max(bytes > 0 ? 1 : 0, Math.floor(bytes / 100_000));
  return (tenths / 10).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
/** «0,8 MB su 2 MB». */
export function stateText(bytes: number): string { return `${mbText(bytes)} MB su 2 MB`; }

const dayText = (day: string) => day.split('-').reverse().join('/');
const monthText = (month: string) => month.split('-').reverse().join('/');
function daysLeft(month: string, today: string): number {
  return Math.round((Date.parse(atpExpiryDay(month) + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86_400_000);
}

export type ChipTone = 'green' | 'amber' | 'blue' | 'red' | 'gray';
/** Chip dell'ATP di un mezzo, dallo stato del dominio (atpStatus): stessi colori di «Da fare adesso», entro 30 giorni
 * ambra (warn), entro 60 giorni blu (info), scaduto rosso. */
export function atpChip(v: Pick<Vehicle, 'atpClass' | 'atpExpiry'>, today: string): { tone: ChipTone; text: string } {
  const status = atpStatus(v, today);
  if (status === 'missing' || !v.atpExpiry) return { tone: 'gray', text: 'Scadenza ATP da scrivere' };
  const end = dayText(atpExpiryDay(v.atpExpiry));
  if (status === 'expired') return { tone: 'red', text: `ATP scaduto il ${end}: niente surgelati` };
  if (status === 'ok') return { tone: 'green', text: `ATP${v.atpClass ? ' ' + v.atpClass : ''} valido fino al ${monthText(v.atpExpiry)}` };
  const left = daysLeft(v.atpExpiry, today);
  return { tone: status === 'soon30' ? 'amber' : 'blue', text: left === 0 ? `ATP: scade oggi (${end})` : `ATP: scade fra ${left} ${left === 1 ? 'giorno' : 'giorni'} (${end})` };
}

/** Euro scritti a mano («10,97», «10», «10.97 €») in centesimi; vuoto = null. Errore con il messaggio da mostrare. */
export function centsFromEuro(raw: string): number | null {
  const s = raw.replace(/€/g, '').replace(/\s+/g, '');
  if (!s) return null;
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) throw new Error(EPAL_VALUE_ERROR);
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (cents > 100_000) throw new Error('Valore di un’EPAL: da 0 a 1.000 euro.');
  return cents;
}
/** «10,97 €». */
export function euroText(cents: number): string {
  return (cents / 100).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}
const euroField = (cents: number | undefined) => cents === undefined ? '' : (cents / 100).toLocaleString('it-IT', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false });

/** Campi della finestra del mezzo, come testo. */
/** across: pedane affiancate ('2' = come prima, '3'); lift: sponda idraulica (P10a). */
export type VehicleDraft = { name: string; plate: string; slots: string; atpClass: string; atpNumber: string; atpExpiry: string; note: string; across?: '2' | '3'; lift?: boolean };
export const EMPTY_VEHICLE: VehicleDraft = { name: '', plate: '', slots: '', atpClass: 'FRC', atpNumber: '', atpExpiry: '', note: '', across: '2', lift: false };
export function vehicleDraftOf(v: Vehicle): VehicleDraft {
  return { name: v.name, plate: v.plate, slots: String(v.slots), atpClass: v.atpClass ?? '', atpNumber: v.atpNumber ?? '', atpExpiry: v.atpExpiry ?? '', note: v.note ?? '', across: v.across === 3 ? '3' : '2', lift: v.lift === true };
}
/** Dalla finestra al comando: targa normalizzata (se non valida resta com'è, e risponde il dominio), posti numero, vuoti tolti. */
export function vehicleInputFromDraft(d: VehicleDraft): VehicleInput {
  const plate = normalizePlate(d.plate) ?? d.plate.trim();
  const slots = d.slots.trim() === '' ? Number.NaN : Number(d.slots.trim());
  const out: VehicleInput = { name: d.name.trim(), plate, slots };
  const atpClass = d.atpClass.trim().toUpperCase(); if (atpClass) out.atpClass = atpClass;
  const atpNumber = d.atpNumber.trim(); if (atpNumber) out.atpNumber = atpNumber;
  const atpExpiry = d.atpExpiry.trim(); if (atpExpiry) out.atpExpiry = atpExpiry;
  const note = d.note.trim(); if (note) out.note = note;
  // P10a: si mandano solo i valori diversi dal camion di prima (3 affiancate, sponda presente).
  if (d.across === '3') out.across = 3;
  if (d.lift) out.lift = true;
  return out;
}

/** Bozza del modulo «Impostazioni dei carichi» (requireColdChecks e requireDocNumber non si mostrano: Teo, 11/12/2026). */
export type CarichiDraft = { pickupKind: DocKind; transportReason: string; footNotes: string; epalValue: string; fullTraceSince: string; bolseqEnabled: boolean; tsCustomerCode: boolean; autoUnload: boolean; hotOrderDays: number };
export function carichiSettingsDraft(saved: CarichiSettings | undefined, hotDays: number): CarichiDraft {
  const c = saved ?? {};
  return { pickupKind: c.pickupKind ?? 'FA', transportReason: c.transportReason ?? '', footNotes: c.footNotes ?? '', epalValue: euroField(c.epalValueCents), fullTraceSince: c.fullTraceSince ?? '', bolseqEnabled: c.bolseqEnabled === true, tsCustomerCode: c.tsCustomerCode === true, autoUnload: c.autoUnload === true, hotOrderDays: hotDays };
}
/** Le sole chiavi cambiate rispetto al salvato, per una sola carichi.update; {} = niente da salvare. Mai freddo né numero. */
export function carichiSettingsChanges(d: CarichiDraft, saved: CarichiSettings | undefined, hotDays: number): CarichiSettingsInput {
  const c = saved ?? {};
  const out: CarichiSettingsInput = {};
  if (d.pickupKind !== (c.pickupKind ?? 'FA')) out.pickupKind = d.pickupKind;
  const reason = d.transportReason.trim(); if (reason !== (c.transportReason ?? '')) out.transportReason = reason || null;
  const notes = d.footNotes.trim(); if (notes !== (c.footNotes ?? '')) out.footNotes = notes || null;
  const cents = centsFromEuro(d.epalValue); if ((cents ?? undefined) !== c.epalValueCents) out.epalValueCents = cents;
  if (d.fullTraceSince !== (c.fullTraceSince ?? '')) out.fullTraceSince = d.fullTraceSince || null;
  if (d.bolseqEnabled !== (c.bolseqEnabled === true)) out.bolseqEnabled = d.bolseqEnabled;
  if (d.tsCustomerCode !== (c.tsCustomerCode === true)) out.tsCustomerCode = d.tsCustomerCode;
  if (d.autoUnload !== (c.autoUnload === true)) out.autoUnload = d.autoUnload;
  if (d.hotOrderDays !== hotDays) out.hotOrderDays = d.hotOrderDays;
  return out;
}

/** Voci di «Da fare adesso» per la Panoramica (chi le mostra aggiunge icona e azione). */
export type CarichiAlert = { key: string; tone: 'stop' | 'warn' | 'info'; title: string; detail: string };
/** ATP dei mezzi attivi: scaduto (stop), entro 30 giorni (warn), entro 60 giorni (info). */
export function atpAlerts(vehicles: Vehicle[] | undefined, today: string): CarichiAlert[] {
  const out: CarichiAlert[] = [];
  for (const v of vehicles ?? []) {
    if (!v.active || !v.atpExpiry) continue;
    const status = atpStatus(v, today); const end = dayText(atpExpiryDay(v.atpExpiry));
    if (status === 'expired') out.push({ key: 'atp' + v.id, tone: 'stop', title: `ATP del ${v.name} scaduto il ${end}: niente surgelati`, detail: `Targa ${v.plate}: dopo il rinnovo scrivi la nuova scadenza nel mezzo.` });
    else if (status === 'soon30') out.push({ key: 'atp' + v.id, tone: 'warn', title: `ATP del ${v.name}: scade il ${end}`, detail: `Targa ${v.plate}: prenota il rinnovo dell’attestato.` });
    else if (status === 'soon60') out.push({ key: 'atp' + v.id, tone: 'info', title: `ATP del ${v.name}: scade il ${end}, prenota il rinnovo`, detail: `Targa ${v.plate}: dopo il rinnovo scrivi la nuova scadenza nel mezzo.` });
  }
  const order = { stop: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
/** Dati operativi da 1,2 MB in su: voce ambra (la lettura dice il peso; in prova non si misura). */
export function stateAlert(bytes: number | null): Omit<CarichiAlert, 'key'> | null {
  if (bytes === null || bytes < STATE_WARN_BYTES) return null;
  return { tone: 'warn', title: `Dati operativi a ${mbText(bytes)} MB su 2`, detail: 'Riduci i giorni degli ordini chiusi in Configurazione › Carichi e documenti' };
}
