/**
 * Ricontrollo del reparto alla #89 (giro b), gruppo s3, M8 bassi: a interruttore delle pedane SPENTO la finestra del
 * mezzo e l'indirizzo #cella si comportano come in f585c06. Una prova per riga della tabella dei casi
 * (docs/revisione-89/s3.md). Le pagine sono .tsx e node non le carica: per i casi 1, 2, 5, 6 e 7 si legge il codice
 * della pagina; a video li ripetono tests/ui/rev89-r4-spento.mjs (finestra del mezzo, #cella) e tests/ui/carichi-mezzi.mjs.
 * Dati del mezzo (casi 3 e 4): prova a caso con seme fisso 20261218 su 300 casi, contro il calcolo di f585c06 copiato qui.
 * Solo dati PROVA.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMPTY_VEHICLE, vehicleDraftOf, vehicleInputFromDraft, type VehicleDraft } from '../lib/vehicles-view.ts';
import { applyAction, initialState, type State, type Vehicle } from '../lib/domain.ts';

const root = new URL('../', import.meta.url);
const source = (file: string) => readFileSync(new URL(file, root), 'utf8');
const SEED = 20261218;
/** Generatore a seme fisso (mulberry32), come nelle altre prove della revisione 89. */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** vehicleInputFromDraft di f585c06 (lib/vehicles-view.ts), copiato lettera per lettera (normalizePlate a parte). */
function oldInput(d: Omit<VehicleDraft, 'across' | 'lift'>) {
  const out: Record<string, unknown> = { name: d.name.trim(), slots: d.slots.trim() === '' ? Number.NaN : Number(d.slots.trim()) };
  const atpClass = d.atpClass.trim().toUpperCase(); if (atpClass) out.atpClass = atpClass;
  const atpNumber = d.atpNumber.trim(); if (atpNumber) out.atpNumber = atpNumber;
  const atpExpiry = d.atpExpiry.trim(); if (atpExpiry) out.atpExpiry = atpExpiry;
  const note = d.note.trim(); if (note) out.note = note;
  return out;
}
const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
/** Ciò che l'ufficio scrive nella finestra del mezzo (campi di f585c06). */
function typed(r: () => number, i: number) {
  return { name: pick(r, ['Furgone PROVA', '  Camion PROVA ', 'Bilico PROVA']) + ' ' + i, plate: `PR${String(i).padStart(3, '0')}VA`,
    slots: String(1 + Math.floor(r() * 40)), atpClass: pick(r, ['FRC', 'frc', '', ' FNA ']), atpNumber: pick(r, ['', 'IT-PROVA-' + i]),
    atpExpiry: pick(r, ['', '2027-03', '2026-12']), note: pick(r, ['', 'Nota PROVA', '   ']) };
}
const ctx = (k: number) => ({ now: '2026-12-18T09:00:00.000Z', id: (() => { let n = 0; return () => `s3-${k}-${++n}`; })(), actor: 'ufficio-prova' });
const off = (s: State) => ({ ...s, palletCfg: undefined }) as State;
const fieldsBlock = (file: string) => { const m = source(file).match(/\{palletsOn\(state\) && <>([\s\S]*?)<\/>\}/); return m?.[1] ?? ''; };

test('caso 1: a spento la finestra del mezzo non mostra «Pedane affiancate» né «Sponda idraulica» (come f585c06)', () => {
  const page = source('components/carichi-settings.tsx');
  // I due campi stanno solo dentro il blocco che si vede a pedane accese, e una volta sola nella pagina.
  assert.equal(page.match(/TRUCK_TEXT\.acrossLabel/g)?.length, 1, 'acrossLabel una volta sola');
  assert.equal(page.match(/TRUCK_TEXT\.liftLabel/g)?.length, 1, 'liftLabel una volta sola');
  const block = fieldsBlock('components/carichi-settings.tsx');
  assert.match(block, /TRUCK_TEXT\.acrossLabel/, 'Pedane affiancate solo a pedane accese');
  assert.match(block, /TRUCK_TEXT\.liftLabel/, 'Sponda idraulica solo a pedane accese');
});

test('caso 2: ad acceso i due campi ci sono (stesso blocco, legato all’interruttore della pagina)', () => {
  const block = fieldsBlock('components/carichi-settings.tsx');
  assert.match(block, /<Field label=\{TRUCK_TEXT\.acrossLabel\}/);
  assert.match(block, /<Field label=\{TRUCK_TEXT\.liftLabel\}/);
});

test(`caso 3: a spento il mezzo nuovo salvato ha gli stessi campi di f585c06 (300 casi, seme ${SEED})`, () => {
  const r = rng(SEED);
  for (let i = 0; i < 300; i++) {
    const t = typed(r, i);
    // A spento la finestra parte da EMPTY_VEHICLE e i due campi nuovi non si vedono: restano al loro valore di partenza.
    const input = vehicleInputFromDraft({ ...EMPTY_VEHICLE, ...t });
    const { plate, ...rest } = input;
    assert.deepEqual(rest, oldInput(t), `caso ${i}`);
    assert.equal(plate, t.plate, `caso ${i}`);
    const s = applyAction(off(initialState()), { type: 'vehicle.add', vehicle: input } as never, ctx(i));
    const v = s.vehicles!.at(-1)!;
    assert.deepEqual(Object.keys(v).filter(k => k === 'across' || k === 'lift'), [], `caso ${i}: niente campi nuovi`);
    assert.doesNotMatch(s.audit.at(-1)!.detail, /affiancate|sponda/i, `caso ${i}: storico come f585c06`);
  }
});

test(`caso 4: a spento la modifica di un mezzo che ha già pedane affiancate o sponda li conserva (300 casi, seme ${SEED + 1})`, () => {
  const r = rng(SEED + 1);
  for (let i = 0; i < 300; i++) {
    const t = typed(r, i);
    const extra = { ...(r() < 0.5 ? { across: 3 } : {}), ...(r() < 0.5 ? { lift: true } : {}) };
    let s = applyAction(off(initialState()), { type: 'vehicle.add', vehicle: { ...vehicleInputFromDraft({ ...EMPTY_VEHICLE, ...t }), ...extra } } as never, ctx(i));
    const before = s.vehicles!.at(-1)! as Vehicle;
    // Si cambia solo il nome nella finestra: i campi nascosti vengono dalla bozza del mezzo (vehicleDraftOf).
    const draft = { ...vehicleDraftOf(before), name: before.name + ' bis' };
    s = applyAction(s, { type: 'vehicle.update', vehicleId: before.id, vehicle: vehicleInputFromDraft(draft) } as never, ctx(i + 1000));
    const after = s.vehicles!.find(v => v.id === before.id)!;
    assert.equal(after.across, before.across, `caso ${i}: pedane affiancate conservate`);
    assert.equal(after.lift, before.lift, `caso ${i}: sponda conservata`);
    assert.doesNotMatch(s.audit.at(-1)!.detail, /affiancate|sponda/i, `caso ${i}: lo storico non parla dei campi non toccati`);
  }
});

const app = () => source('components/stabilimento-app.tsx');
test('caso 5: a spento /#cella non porta a /cella prima di leggere lo stato (niente salto immediato)', () => {
  assert.doesNotMatch(app(), /location\.hash === '#cella'\) \{ location\.replace/, 'salto prima della lettura dello stato');
  // L'unico salto a /cella è dopo la lettura dello stato e solo a pedane accese.
  assert.equal(app().match(/location\.replace\('\/cella'\)/g)?.length, 1, 'un solo salto a /cella');
  const line = app().split('\n').find(l => l.includes("location.replace('/cella')"))!;
  assert.match(line, /loaded && palletsOn\(state\)/, 'salto solo a stato letto e pedane accese');
});

test('caso 6: ad acceso /#cella porta a /cella (dopo la lettura dello stato)', () => {
  const line = app().split('\n').find(l => l.includes("location.replace('/cella')"))!;
  assert.match(line, /location\.hash === '#cella'/);
  assert.match(line, /\[loaded, palletsOn\(state\), cellaAsk\]/, 'si ricontrolla quando lo stato arriva o cambia');
});

test('caso 7: a spento cambiare l’indirizzo in #cella a pagina aperta fa come f585c06 (la pagina resta dov’è)', () => {
  const listener = app().split('\n').find(l => l.includes('const listener = () =>'))!;
  assert.doesNotMatch(listener, /replace\('\/cella'\)/, 'il cambio di indirizzo non salta da solo');
  assert.match(listener, /if \(id === 'cella'\) \{ setCellaAsk\(n => n \+ 1\); return; \}/, 'nessun cambio di pagina: come un indirizzo sconosciuto in f585c06');
});

test('caso 8: #pedane apre ancora il riquadro dell’interruttore (correzione finale 238a0d4)', () => {
  assert.match(app(), /if \(id === PALLET_SWITCH_HASH\) \{ setAskPallets\(true\); setView\('settings'\); return; \}/);
});
