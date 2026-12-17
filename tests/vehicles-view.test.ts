/** Mezzi, impostazioni dei carichi e spazio dei dati (pezzo 4 dei carichi): conti puri della Configurazione. Solo dati inventati. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { atpAlerts, atpChip, carichiSettingsChanges, carichiSettingsDraft, centsFromEuro, EPAL_VALUE_ERROR, euroText, stateAlert, stateLevel, stateText, vehicleInputFromDraft } from '../lib/vehicles-view.ts';

const today = '2026-12-11';

test('spazio dei dati: verde sotto 1,2 MB, ambra sotto 1,6 MB, rosso da 1,6 MB', () => {
  assert.equal(stateLevel(0), 'ok');
  assert.equal(stateLevel(1_199_999), 'ok');
  assert.equal(stateLevel(1_200_000), 'warn');
  assert.equal(stateLevel(1_599_999), 'warn');
  assert.equal(stateLevel(1_600_000), 'stop');
  assert.equal(stateLevel(2_100_000), 'stop');
});

test('spazio dei dati a parole, con un decimale e senza arrotondare in su', () => {
  assert.equal(stateText(800_000), '0,8 MB su 2 MB');
  assert.equal(stateText(1_199_999), '1,1 MB su 2 MB');
  assert.equal(stateText(1_200_000), '1,2 MB su 2 MB');
  assert.equal(stateText(1_600_000), '1,6 MB su 2 MB');
  assert.equal(stateText(30_000), '0,1 MB su 2 MB', 'un archivio quasi vuoto non dice 0,0');
  assert.equal(stateText(0), '0,0 MB su 2 MB');
});

test('chip dell’ATP con oggi fisso: i 5 casi, entro 30 giorni ambra ed entro 60 blu', () => {
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2027-03' }, today), { tone: 'green', text: 'ATP FRC valido fino al 03/2027' });
  assert.deepEqual(atpChip({ atpExpiry: '2027-03' }, today), { tone: 'green', text: 'ATP valido fino al 03/2027' });
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2027-01' }, today), { tone: 'blue', text: 'ATP: scade fra 51 giorni (31/01/2027)' });
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2026-12' }, today), { tone: 'amber', text: 'ATP: scade fra 20 giorni (31/12/2026)' });
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2027-01' }, '2027-01-01'), { tone: 'amber', text: 'ATP: scade fra 30 giorni (31/01/2027)' }, '30 giorni: ancora ambra');
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2027-01' }, '2026-12-31'), { tone: 'blue', text: 'ATP: scade fra 31 giorni (31/01/2027)' }, '31 giorni: blu');
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2026-12' }, '2026-12-30'), { tone: 'amber', text: 'ATP: scade fra 1 giorno (31/12/2026)' });
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2026-12' }, '2026-12-31'), { tone: 'amber', text: 'ATP: scade oggi (31/12/2026)' });
  assert.deepEqual(atpChip({ atpClass: 'FRC', atpExpiry: '2026-11' }, today), { tone: 'red', text: 'ATP scaduto il 30/11/2026: niente surgelati' });
  assert.deepEqual(atpChip({ atpClass: 'FRC' }, today), { tone: 'gray', text: 'Scadenza ATP da scrivere' });
});

test('valore di un’EPAL: euro con la virgola in centesimi', () => {
  assert.equal(centsFromEuro('10,97'), 1097);
  assert.equal(centsFromEuro('10'), 1000);
  assert.equal(centsFromEuro(' 10,5 € '), 1050);
  assert.equal(centsFromEuro('10.97'), 1097);
  assert.equal(centsFromEuro('0'), 0);
  assert.equal(centsFromEuro(''), null, 'vuoto = non indicato');
  assert.throws(() => centsFromEuro('10,975'), { message: EPAL_VALUE_ERROR });
  assert.throws(() => centsFromEuro('abc'), { message: EPAL_VALUE_ERROR });
  assert.throws(() => centsFromEuro('-3'), { message: EPAL_VALUE_ERROR });
  assert.throws(() => centsFromEuro('1000,01'), { message: 'Valore di un’EPAL: da 0 a 1.000 euro.' });
  assert.equal(EPAL_VALUE_ERROR, 'Valore di un’EPAL: scrivi un importo come 10,97.');
  assert.equal(euroText(1097), '10,97 €');
  assert.equal(euroText(1000), '10,00 €');
});

test('mezzo dalla finestra: targa normalizzata, posti numero, campi vuoti tolti', () => {
  assert.deepEqual(vehicleInputFromDraft({ name: ' Furgone PROVA 1 ', plate: 'ab 123 cd', slots: '6', atpClass: 'frc', atpNumber: '', atpExpiry: '2027-03', note: '  ' }),
    { name: 'Furgone PROVA 1', plate: 'AB123CD', slots: 6, atpClass: 'FRC', atpExpiry: '2027-03' });
  // Targa non valida: resta com'è scritta, così il dominio risponde con il suo messaggio.
  const bad = vehicleInputFromDraft({ name: 'Furgone', plate: ' a-1 ', slots: '', atpClass: '', atpNumber: 'IT-123', atpExpiry: '', note: 'Cassone nuovo' });
  assert.equal(bad.plate, 'a-1');
  assert.ok(Number.isNaN(bad.slots), 'posti vuoti: il dominio dice «Posti pedana: un numero intero da 1 a 40.»');
  assert.equal(bad.atpNumber, 'IT-123');
  assert.equal(bad.note, 'Cassone nuovo');
  assert.equal('atpClass' in bad, false);
  assert.equal('atpExpiry' in bad, false);
});

test('impostazioni dei carichi: una sola operazione con le sole chiavi cambiate, mai freddo né numero', () => {
  const saved = { requireColdChecks: true as const, requireDocNumber: true as const, epalValueCents: 1097, transportReason: 'Vendita PROVA' };
  const draft = carichiSettingsDraft(saved, 30);
  assert.deepEqual(draft, { pickupKind: 'FA', transportReason: 'Vendita PROVA', footNotes: '', epalValue: '10,97', fullTraceSince: '', bolseqEnabled: false, tsCustomerCode: false, autoUnload: false, hotOrderDays: 30 });
  assert.deepEqual(carichiSettingsChanges(draft, saved, 30), {}, 'nessuna modifica: niente da mandare');
  const changed = { ...draft, pickupKind: 'DDT' as const, bolseqEnabled: true, hotOrderDays: 14, epalValue: '12', transportReason: ' ', fullTraceSince: '2026-12-01' };
  assert.deepEqual(carichiSettingsChanges(changed, saved, 30), { pickupKind: 'DDT', bolseqEnabled: true, hotOrderDays: 14, epalValueCents: 1200, transportReason: null, fullTraceSince: '2026-12-01' });
  // Scarico automatico al numero (revisione #78, difetto 6): spento di base, si manda solo se cambia.
  assert.deepEqual(carichiSettingsChanges({ ...draft, autoUnload: true }, saved, 30), { autoUnload: true });
  assert.deepEqual(carichiSettingsChanges({ ...draft, autoUnload: false }, { ...saved, autoUnload: true }, 30), { autoUnload: false });
  assert.equal(carichiSettingsDraft({ autoUnload: true }, 30).autoUnload, true);
  const keys = Object.keys(carichiSettingsChanges({ ...changed, tsCustomerCode: true, footNotes: 'Note PROVA' }, saved, 30));
  assert.equal(keys.includes('requireColdChecks') || keys.includes('requireDocNumber'), false);
  assert.throws(() => carichiSettingsChanges({ ...draft, epalValue: 'abc' }, saved, 30), { message: EPAL_VALUE_ERROR });
});

test('«Da fare adesso»: ATP a 60 e 30 giorni o scaduto, solo dei mezzi attivi; dati oltre 1,2 MB', () => {
  const v = (id: string, name: string, atpExpiry?: string, active = true) => ({ id, name, plate: 'PROVA' + id, slots: 6, active, ...(atpExpiry ? { atpExpiry } : {}) });
  const alerts = atpAlerts([v('1', 'Furgone 2', '2026-11'), v('2', 'Furgone 3', '2026-12'), v('3', 'Furgone 4', '2027-01'), v('4', 'Furgone 5', '2027-06'), v('5', 'Furgone 6'), v('6', 'Furgone 7', '2026-11', false)], today);
  assert.deepEqual(alerts.map(a => [a.tone, a.title]), [
    ['stop', 'ATP del Furgone 2 scaduto il 30/11/2026: niente surgelati'],
    ['warn', 'ATP del Furgone 3: scade il 31/12/2026'],
    ['info', 'ATP del Furgone 4: scade il 31/01/2027, prenota il rinnovo'],
  ]);
  assert.deepEqual(atpAlerts(undefined, today), []);
  assert.equal(stateAlert(1_199_999), null);
  assert.equal(stateAlert(null), null);
  assert.deepEqual(stateAlert(1_300_000), { tone: 'warn', title: 'Dati operativi a 1,3 MB su 2', detail: 'Riduci i giorni degli ordini chiusi in Configurazione › Carichi e documenti' });
  assert.equal(stateAlert(1_700_000)?.tone, 'warn');
});
