// Tabella entrata → uscita di linePollMs (Teo, 18/12: «aggiornare ogni secondo»). «prima» = main 17344a4, «dopo» = oggi:
// cambia solo 2_000 → 1_000 con il ponte agganciato e il segnale fresco; tutti gli altri casi restano uguali.
// Il confronto con main (questa tabella e 400 casi a caso con seme fisso) è nella descrizione della PR.
export const LINE_POLL_TABLE_START = Date.parse('2026-12-18T06:00:00.000Z');
const S = LINE_POLL_TABLE_START;
const iso = (ms: number) => new Date(S + ms).toISOString();
const RUN = { id: 'S1', startedAt: iso(0) };
type Row = { caso: string; prima: number; dopo: number; input: import('../../lib/live.ts').LinePollInput };
const H = 3_600_000;
export const LINE_POLL_TABLE: Row[] = [
  { caso: 'agganciato, segnale di 2 s fa, cartone appena passato', prima: 2_000, dopo: 1_000, input: { run: RUN, alertsFast: false, serverNow: S + 2 * H, live: { sessionId: 'S1', cartonsChangedAt: iso(2 * H - 1_000), lastSeenAt: iso(2 * H - 2_000) } } },
  { caso: 'agganciato, 5 minuti senza cambi', prima: 2_000, dopo: 1_000, input: { run: RUN, alertsFast: false, serverNow: S + 70_000 + 300_000, live: { sessionId: 'S1', cartonsChangedAt: iso(70_000), lastSeenAt: iso(70_000 + 300_000 - 3_000) } } },
  { caso: 'agganciato, 4 ore senza cambi con «numero fermo» acceso', prima: 2_000, dopo: 1_000, input: { run: RUN, alertsFast: true, serverNow: S + 4 * H, live: { sessionId: 'S1', cartonsChangedAt: iso(0), lastSeenAt: iso(4 * H - 5_000) } } },
  { caso: 'agganciato, segnale di esattamente 30 s fa', prima: 2_000, dopo: 1_000, input: { run: RUN, alertsFast: false, serverNow: S + 120_000, live: { sessionId: 'S1', cartonsChangedAt: iso(0), lastSeenAt: iso(90_000) } } },
  { caso: 'agganciato, ritorno sulla pagina', prima: 2_000, dopo: 1_000, input: { run: RUN, alertsFast: false, serverNow: S + H, live: { sessionId: 'S1', cartonsChangedAt: iso(0), lastSeenAt: iso(H - 2_000) }, returning: true } },
  { caso: 'stessa lavorazione, segnale di 30,001 s fa («Ponte non risponde»)', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: false, serverNow: S + 120_000, live: { sessionId: 'S1', cartonsChangedAt: iso(0), lastSeenAt: iso(89_999) } } },
  { caso: 'stessa lavorazione, ponte muto da 4 ore', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: false, serverNow: S + 4 * H, live: { sessionId: 'S1', cartonsChangedAt: iso(0), lastSeenAt: iso(60_000) } } },
  { caso: 'stessa lavorazione, ora del segnale non valida', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: false, serverNow: S + 120_000, live: { sessionId: 'S1', cartonsChangedAt: iso(0), lastSeenAt: 'non è un’ora' } } },
  { caso: 'ponte su un’altra lavorazione, segnale fresco, dopo 60 s', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: false, serverNow: S + 90_000, live: { sessionId: 'S9', cartonsChangedAt: iso(80_000), lastSeenAt: iso(88_000) } } },
  { caso: 'ponte su un’altra lavorazione, segnale fresco, 5 minuti fermi', prima: 10_000, dopo: 10_000, input: { run: RUN, alertsFast: false, serverNow: S + 400_000, live: { sessionId: 'S9', cartonsChangedAt: iso(0), lastSeenAt: iso(398_000) } } },
  { caso: 'ponte su nessuna lavorazione, con un avviso acceso', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: true, serverNow: S + 400_000, live: { sessionId: null, cartonsChangedAt: iso(0), lastSeenAt: iso(398_000) } } },
  { caso: 'finestra d’aggancio: 10 s dopo «Avvia», ponte non ancora agganciato', prima: 1_000, dopo: 1_000, input: { run: RUN, alertsFast: true, serverNow: S + 10_000, live: { sessionId: null, cartonsChangedAt: iso(-H), lastSeenAt: iso(8_000) } } },
  { caso: 'nessun dato del ponte, dopo 60 s', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: false, serverNow: S + 4 * H, live: null } },
  { caso: 'nessun dato del ponte, nei primi 60 s', prima: 1_000, dopo: 1_000, input: { run: RUN, alertsFast: false, serverNow: S + 20_000, live: null } },
  { caso: 'nessuna lavorazione, ponte fresco', prima: 10_000, dopo: 10_000, input: { run: null, alertsFast: false, serverNow: S + H, live: { sessionId: null, lastSeenAt: iso(H - 2_000) } } },
  { caso: 'nessuna lavorazione, avviso acceso', prima: 3_000, dopo: 3_000, input: { run: null, alertsFast: true, serverNow: S + H, live: null } },
  { caso: 'nessuna lavorazione, ritorno sulla pagina', prima: 3_000, dopo: 3_000, input: { run: null, alertsFast: false, serverNow: null, live: null, returning: true } },
  { caso: 'ritorno, non agganciato, dopo 5 minuti fermi', prima: 3_000, dopo: 3_000, input: { run: RUN, alertsFast: false, serverNow: S + 600_000, live: null, seenChangeAt: S, returning: true } },
];
