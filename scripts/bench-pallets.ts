/**
 * Peso delle pedane nello stato (P1, criterio C7 di architetto.md v3.1): 60 pedane al giorno (il doppio del picco di Teo,
 * r.30), 3 righe medie per pedana (da 1 a 5), 30 giorni, 400 pedane in cella alla fine. Le partite e le chiuse restano
 * 7 giorni e poi vanno in archivio (palletsToArchive, come partition in lib/archive.ts). Limite: parte pedane ≤ 300 kB (C7 deciso il 17/12/2026).
 * Poi 600 letture in un giorno con l'azione vera (applyAction 'pallet.read'): lo stato senza storico non deve crescere,
 * perché le letture vanno nello storico e nello stato cambia solo `u` della pedana.
 * minBytes = le stesse pedane con solo codice, stato e righe [lotId, cartoni]: il peso sotto cui il modello v3.1 non può
 * scendere accorciando gli altri campi (era la misura per la decisione sul limite, presa il 17/12/2026: 300 kB).
 * Solo dati inventati (tests/fixtures/pallets-demo.ts).
 * Uso: node --experimental-strip-types scripts/bench-pallets.ts [--seme 20261215]
 */
import { pathToFileURL } from 'node:url';
import { addDays, applyAction, initialState, type State } from '../lib/domain.ts';
import { palletsToArchive, type CellPallet } from '../lib/pallets.ts';
import { demoLotId, demoPallet, demoPlace, seeded } from '../tests/fixtures/pallets-demo.ts';

export const PALLET_LIMIT = 300_000;
const DAYS = 30; const PER_DAY = 60; const IN_CELL = 400; const READS = 600; const START = '2026-11-16';
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');

export type PalletBench = { days: number; perDay: number; inCell: number; hot: number; archived: number; avgRows: number; palletBytes: number; minBytes: number; reads: number; readGrowthBytes: number };

export function benchPallets(seed = 20261215): PalletBench {
  const r = seeded(seed);
  let pallets: CellPallet[] = []; let archived = 0; let rowsTotal = 0; let born = 0; let day = START;
  for (let d = 0; d < DAYS; d++, day = addDays(day, 1)) {
    for (let k = 1; k <= PER_DAY; k++) {
      const count = 1 + Math.floor(r() * 5);
      const rows: [string, number][] = Array.from({ length: count }, () => [demoLotId(Math.floor(r() * 400)), 1 + Math.floor(r() * 54)]);
      rowsTotal += count; born++;
      pallets.push(demoPallet({ day, n: k, rows, place: demoPlace(born) }));
    }
    // Oltre le 400 in cella partono le più vecchie (una su 20 invece si chiude).
    const cell = pallets.filter(p => p.s === 'c');
    for (const p of cell.slice(0, Math.max(0, cell.length - IN_CELL))) {
      if (r() < 0.05) { p.s = 'z'; p.why = 'Chiusa in prova'; } else { p.s = 'x'; p.o = demoLotId(500_000 + born); }
      delete p.l; p.d = day;
    }
    const out = new Set(palletsToArchive({ pallets }, day).map(p => p.c));
    archived += out.size; pallets = pallets.filter(p => !out.has(p.c));
  }
  const today = addDays(day, -1);
  let state: State = { ...initialState(), pallets, palletCfg: { on: true, seq: PER_DAY, blank: 20 } };
  const palletBytes = bytes({ pallets: state.pallets, palletCfg: state.palletCfg });
  const minBytes = bytes(pallets.map(p => ({ c: p.c, s: p.s, r: p.r })));
  const inCell = pallets.filter(p => p.s === 'c');
  const before = bytes({ ...state, audit: [] });
  let n = 0;
  for (let i = 0; i < READS; i++) {
    const p = inCell[Math.floor(r() * inCell.length)];
    const at = new Date(Date.parse(`${today}T06:00:00.000Z`) + i * 40_000).toISOString();
    state = applyAction(state, { type: 'pallet.read', read: { at, code: p.c, l: p.l, n: p.r[0][1], esito: r() < 0.9 ? 'ok' : 'att' } }, { now: at, id: () => `b-${++n}`, actor: 'lab-prova' });
  }
  const readGrowthBytes = bytes({ ...state, audit: [] }) - before;
  return { days: DAYS, perDay: PER_DAY, inCell: inCell.length, hot: pallets.length, archived, avgRows: rowsTotal / born, palletBytes, minBytes, reads: READS, readGrowthBytes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const i = process.argv.indexOf('--seme');
  const b = benchPallets(i > 0 ? Number(process.argv[i + 1]) : undefined);
  console.log(JSON.stringify(b, null, 1));
  console.log(b.palletBytes <= PALLET_LIMIT && b.readGrowthBytes <= 0 ? 'OK: parte pedane dentro il limite, le letture non fanno crescere lo stato.' : 'NON OK: oltre il limite.');
  if (b.palletBytes > PALLET_LIMIT) console.log(`Con solo codice, stato e righe le ${b.hot} pedane pesano ${b.minBytes} byte (limite ${PALLET_LIMIT}): ${b.minBytes > PALLET_LIMIT * 0.9 ? 'accorciare gli altri campi non basta, serve una decisione (giorni nello stato, forma delle righe o limite).' : 'si può rientrare accorciando gli altri campi.'}`);
  if (b.palletBytes > PALLET_LIMIT || b.readGrowthBytes > 0) process.exitCode = 1;
}
