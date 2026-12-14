/**
 * File BOLSEQ per TeamSystem Azienda Cloud (decisione di Teo dell'11/12/2026: «il DDT deve passare tutti i dati a
 * teamsystem… l'amministratore fa come revisore e la manda»). IMPASCII › Importazione «BOLSEQ – Documenti di vendita» ›
 * Tracciato «BOLSEQ-TUTTO – Tracciato standard con tutti i campi». Record di 975 caratteri, una riga per record con CRLF:
 * una TESTA per documento e un CORPO per ogni riga (lotto) del pronto.
 * Il numero lo dà TeamSystem (numerazione automatica, BS-NUMBOLLA 0), i prezzi li prende dal listino (ricalcolo se prezzo
 * a zero), il magazzino si scarica solo nel gestionale (BS-AGG-MOV 'N'). Con l'interruttore «Prezzo a TeamSystem» acceso
 * (PR H, G4; spento fino al Test con Teo) il file porta il prezzo del gestionale: vedi opzioni.prezzi. Il file non porta il riferimento del gestionale:
 * non sappiamo ancora quali campi di testo TeamSystem conserva; il numero torna a mano.
 * Calcolo puro: nessuna libreria, niente orologio, niente stato.
 */
import { vatNumberValid } from './domain.ts';
import type { BollaDraft, BollaRow } from './bolla.ts';
import { netUnit } from './order-price.ts';
import { PREZZO_VECCHIO_GIORNI, prezzoDubbio, type PrezzoParte } from './teamsystem-export.ts';

export type BolseqRecord = 'TESTA' | 'CORPO';
export type BolseqCampo = { rec: BolseqRecord; nome: string; da: number; a: number; tipo: 'A' | 'N' | 'D'; obbligo: 'O' | 'F' };
export const BOLSEQ_LUNGHEZZA = 975;

type Riga = [nome: string, da: number, a: number, tipo: 'A' | 'N' | 'D', obbligo: 'O' | 'F'];
/** Tracciato BOLSEQ-TUTTO, copiato dalla stampa STASCII di Teo dell'11/12/2026 (nomi uguali, compresi i «-3»). */
const TESTA: Riga[] = [
  ['TIPO RECORD', 1, 5, 'A', 'O'], ['BS-TIPO', 6, 7, 'N', 'O'], ['BS-DITTANUM', 8, 11, 'N', 'F'], ['BS-SERIEBOLLA', 12, 13, 'N', 'O'],
  ['BS-NUMBOLLA', 14, 19, 'N', 'O'], ['BS-CODCLI', 20, 24, 'N', 'O'], ['BS-RAGSOC', 25, 56, 'A', 'O'], ['BS-INDIRIZZO', 57, 88, 'A', 'O'],
  ['BS-CAP', 89, 93, 'N', 'F'], ['BS-LOCALITA', 94, 118, 'A', 'O'], ['BS-PROV', 119, 120, 'A', 'O'], ['BS-PARTIVA', 121, 131, 'N', 'F'],
  ['BS-CODFISC', 132, 147, 'A', 'F'], ['BS-RAGGRUP', 148, 149, 'N', 'O'], ['BS-CODPAGAM', 150, 153, 'N', 'O'], ['BS-AGE', 154, 156, 'N', 'F'],
  ['BS-DEP', 157, 158, 'N', 'O'], ['BS-BANCA', 159, 163, 'N', 'F'], ['BS-CODAGENZ', 164, 168, 'N', 'F'], ['FILLER', 169, 188, 'A', 'F'],
  ['BS-DATABOLLA', 189, 194, 'D', 'O'], ['BS-TIPOIVA', 195, 197, 'N', 'O'], ['BS-SCONTO-PIEDE', 198, 202, 'N', 'F'], ['BS-PORTO', 203, 204, 'N', 'F'],
  ['BS-TIPOSPED', 205, 206, 'N', 'F'], ['BS-IMBALLO', 207, 208, 'N', 'F'], ['BS-ASPETTO', 209, 210, 'N', 'F'], ['BS-CAUT', 211, 212, 'N', 'O'],
  ['BS-VETTORE', 213, 214, 'N', 'F'], ['BS-TOTCOLLI', 215, 224, 'N', 'F'], ['BS-TOTPESO', 225, 234, 'N', 'F'], ['BS-TOTPLORDO', 235, 244, 'N', 'F'],
  ['BS-NUMVSORD', 245, 252, 'A', 'F'], ['BS-DATAVSORD', 253, 258, 'D', 'F'], ['BS-RIFVSORD', 259, 295, 'A', 'F'], ['BS-SERCONF', 296, 297, 'N', 'F'],
  ['BS-NUMCONF', 298, 303, 'N', 'F'], ['BS-DATACONF', 304, 309, 'D', 'F'], ['BS-NOTE', 310, 346, 'A', 'F'], ['BS-SPESEINC', 347, 347, 'A', 'O'],
  ['BS-SPESEBOLLI', 348, 348, 'A', 'O'], ['BS-ABBUONI', 349, 358, 'N', 'F'], ['BS-ACCONTI', 359, 371, 'N', 'F'], ['BS-BLOCCOPAG', 379, 379, 'A', 'F'],
  ['BS-CAMBIO', 380, 389, 'N', 'F'], ['BS-CAPOZONA', 390, 393, 'N', 'F'], ['BS-CARICATORE', 394, 399, 'N', 'F'], ['BS-CIG', 400, 403, 'N', 'F'],
  ['BS-CLIFAT', 404, 408, 'N', 'F'], ['BS-CODDEST', 409, 413, 'N', 'F'], ['BS-COMMITTENTE', 414, 419, 'N', 'F'], ['BS-COMPILATORE', 420, 425, 'N', 'F'],
  ['BS-CONTR0', 426, 426, 'N', 'F'], ['BS-CONTRATTO-ART62', 427, 430, 'N', 'F'], ['BS-CUP', 431, 434, 'N', 'F'], ['BS-DAS-CUMULATIVO', 435, 455, 'A', 'F'],
  ['BS-DATA-CAMBIO', 456, 463, 'D', 'F'], ['BS-DATA-VAR', 464, 471, 'D', 'F'], ['BS-DATACV', 472, 479, 'D', 'F'], ['BS-DATAINPAG', 480, 487, 'D', 'F'],
  ['BS-DATAREG', 488, 495, 'D', 'F'], ['BS-DATATRA', 496, 503, 'D', 'F'], ['BS-DATAVALID', 504, 511, 'D', 'F'], ['BS-DATI-T', 512, 559, 'A', 'F'],
  ['BS-DEPCOL', 560, 562, 'N', 'F'], ['BS-DOCPREV', 563, 563, 'A', 'F'], ['BS-DOCTRAS', 564, 564, 'A', 'F'], ['BS-DTVAL-STRUTTURA', 565, 572, 'D', 'F'],
  ['BS-ESIGIBILITA-DIFFERITA', 573, 573, 'N', 'F'], ['BS-FLAGST-SOSZ', 576, 576, 'A', 'F'], ['BS-FLLETTINT', 577, 577, 'A', 'F'], ['BS-FPACK', 578, 578, 'A', 'F'],
  ['BS-IMPOMAG', 579, 591, 'N', 'F'], ['BS-IVAOMAG', 592, 603, 'N', 'F'], ['BS-LETTINT', 604, 608, 'A', 'F'], ['BS-LISTINO', 609, 609, 'N', 'F'],
  ['BS-MONETA-CONTO', 610, 610, 'N', 'F'], ['BS-MONETA-DOC', 611, 611, 'N', 'F'], ['BS-MONETA-STAMPA', 612, 612, 'N', 'F'], ['BS-NUMALL2', 613, 618, 'N', 'F'],
  ['BS-NUMBOL-SOSZ', 619, 624, 'N', 'F'], ['BS-NUMCV', 625, 630, 'N', 'F'], ['BS-NUMDOC-ORIG', 631, 636, 'N', 'F'], ['BS-OPERATORE-CRE', 637, 638, 'N', 'F'],
  ['BS-OPERATORE-VAR', 639, 640, 'N', 'F'], ['BS-ORAREG', 641, 644, 'N', 'F'], ['BS-ORATRA', 645, 649, 'N', 'F'], ['BS-PGM-EMISSIONE', 650, 650, 'A', 'F'],
  ['BS-PROPRIETARIO', 651, 656, 'N', 'F'], ['BS-PRORDAP', 657, 664, 'N', 'F'], ['BS-REGALL2', 665, 665, 'A', 'F'], ['BS-RICFIS-AGGMUL', 666, 666, 'A', 'F'],
  ['BS-RICFIS-INCASSATA', 667, 667, 'A', 'F'], ['BS-SCONTO-CASSA-1', 668, 673, 'N', 'F'], ['BS-SCONTO-CASSA-2', 674, 679, 'N', 'F'], ['BS-SCONTO-CASSA-3', 680, 685, 'N', 'F'],
  ['BS-SCONTO-CASSA-IMP', 686, 691, 'N', 'F'], ['BS-SCONTO-LIBERO', 692, 696, 'N', 'F'], ['BS-SCONTO-PIEDE-2', 697, 702, 'N', 'F'], ['BS-SCONTO-PIEDE-3', 703, 708, 'N', 'F'],
  ['BS-SCONTO-PIEDE-IMP', 709, 720, 'N', 'F'], ['BS-SERCV', 721, 723, 'N', 'F'], ['BS-SEZALL2', 724, 726, 'N', 'F'], ['BS-SEZBOL-SOSZ', 727, 729, 'N', 'F'],
  ['BS-SEZDOC-ORIG', 730, 732, 'N', 'F'], ['BS-SOGG-ART21', 733, 733, 'A', 'F'], ['BS-SPESE-FIX-1', 734, 736, 'N', 'F'], ['BS-SPESE-FIX-2', 737, 739, 'N', 'F'],
  ['BS-SWSTBOLLA', 740, 740, 'A', 'F'], ['BS-TARGA', 741, 750, 'A', 'F'], ['BS-TARGA-RIM', 751, 758, 'A', 'F'], ['BS-TIPO-CONTRATTO', 759, 760, 'N', 'F'],
  ['BS-TIPODOC', 761, 762, 'N', 'F'], ['BS-TIPODOC-ART62', 763, 763, 'A', 'F'], ['BS-TIPOGEST-T', 764, 764, 'N', 'F'], ['BS-TOTDOC', 765, 777, 'N', 'F'],
  ['BS-TOTLORDO', 778, 790, 'N', 'F'], ['BS-ULTPROG-EFF', 791, 795, 'N', 'F'], ['BS-UTENTE', 796, 799, 'A', 'F'], ['BS-VALUTA', 800, 802, 'N', 'F'],
  ['BS-VARIVA', 803, 803, 'A', 'F'], ['BS-VARSPESE', 804, 804, 'A', 'F'], ['BS-VETTORE2', 805, 807, 'N', 'F'], ['BS-PAESE', 827, 830, 'N', 'F'],
  ['BS-CONTROLLATO', 831, 831, 'A', 'F'], ['BS-PREF-ISO', 832, 835, 'A', 'F'], ['BS-TIPO-CLFO', 836, 836, 'N', 'F'], ['BS-CODFISC-DOC', 837, 852, 'A', 'F'],
  ['BS-CUP-X', 853, 867, 'A', 'F'], ['BS-CIG-X', 868, 882, 'A', 'F'], ['BS-SERIEBOLLA-3', 883, 885, 'N', 'O'], ['BS-DEP-3', 886, 888, 'N', 'O'],
  ['FILLER', 889, 975, 'A', 'O'],
];
const CORPO: Riga[] = [
  ['TIPO RECORD', 1, 5, 'A', 'O'], ['BS-TIPO', 6, 7, 'N', 'O'], ['BS-DITTANUM', 8, 11, 'N', 'F'], ['BS-SERIEBOLLA', 12, 13, 'N', 'O'],
  ['BS-NUMBOLLA', 14, 19, 'N', 'O'], ['BS-CODART', 20, 39, 'A', 'O'], ['BS-DESCRIZ', 40, 75, 'A', 'O'], ['BS-DESCAGG', 76, 111, 'A', 'F'],
  ['BS-UM', 112, 113, 'A', 'O'], ['BS-QUANTITA', 114, 125, 'N', 'O'], ['BS-QTA2', 126, 137, 'N', 'F'], ['BS-PREZZO', 138, 151, 'N', 'O'],
  ['BS-IMPORTO', 152, 166, 'N', 'O'], ['BS-SCONTO1', 167, 172, 'N', 'F'], ['BS-SCONTO2', 173, 178, 'N', 'F'], ['BS-SCONTO3', 179, 184, 'N', 'F'],
  ['BS-SCONTO4', 185, 190, 'N', 'F'], ['BS-SCONTO5', 191, 196, 'N', 'F'], ['BS-SCIMP', 197, 206, 'N', 'F'], ['BS-IVA', 207, 209, 'N', 'O'],
  ['BS-COSTO', 210, 223, 'N', 'F'], ['BS-COLLI', 224, 231, 'N', 'F'], ['BS-DEPDET', 232, 233, 'N', 'O'], ['BS-AGEDET', 234, 236, 'N', 'F'],
  ['BS-CONTOM', 237, 244, 'N', 'O'], ['BS-IMPONPRO', 245, 256, 'N', 'O'], ['BS-PERPROVV', 257, 262, 'N', 'O'], ['BS-IMPPROVV', 263, 274, 'N', 'O'],
  ['BS-NUMORD', 275, 280, 'N', 'F'], ['BS-SERORD', 281, 282, 'N', 'F'], ['BS-DATAORD', 283, 288, 'D', 'F'], ['BS-SERIEBOLLA-3', 289, 291, 'N', 'O'],
  ['BS-DEPDET-3', 292, 294, 'N', 'O'], ['FILLER', 295, 400, 'A', 'O'], ['BS-AGG-MOV', 401, 401, 'A', 'F'], ['BS-ALTEZZA', 402, 413, 'N', 'F'],
  ['BS-BAS-RAME', 414, 425, 'N', 'F'], ['BS-BASE', 426, 437, 'N', 'F'], ['BS-CAPACITA', 438, 449, 'N', 'F'], ['BS-CAPOZONADET', 450, 453, 'N', 'F'],
  ['BS-CASSE-ORTO-1', 454, 456, 'N', 'F'], ['BS-CASSE-ORTO-2', 457, 459, 'N', 'F'], ['BS-CASSE-ORTO-3', 460, 462, 'N', 'F'], ['BS-CASSE-ORTO-4', 463, 465, 'N', 'F'],
  ['BS-CASSE-ORTO-5', 466, 468, 'N', 'F'], ['BS-CASSE-ORTO-6', 469, 471, 'N', 'F'], ['BS-CASSE-ORTO-7', 472, 474, 'N', 'F'], ['BS-CASSE-ORTO-8', 475, 477, 'N', 'F'],
  ['BS-CDC-1', 478, 485, 'N', 'F'], ['BS-CDC-2', 486, 493, 'N', 'F'], ['BS-COD-REP', 494, 495, 'N', 'F'], ['BS-COMMESSA', 496, 502, 'N', 'F'],
  ['BS-CONTRASS-ALCOOL', 503, 512, 'N', 'F'], ['BS-DATI-C', 513, 560, 'A', 'F'], ['BS-DENSCALC-DAS', 561, 569, 'N', 'F'], ['BS-DENSDESC-DAS', 570, 578, 'N', 'F'],
  ['BS-FASE', 579, 582, 'N', 'F'], ['BS-FATCONV', 583, 592, 'N', 'F'], ['BS-FCAMP', 593, 593, 'A', 'F'], ['BS-FLAG-CARPF', 594, 594, 'A', 'F'],
  ['BS-FLAG-VARPROVV', 595, 595, 'A', 'F'], ['BS-FLAG1', 596, 596, 'N', 'F'], ['BS-FLAG2', 597, 597, 'N', 'F'], ['BS-FLAG3', 598, 598, 'N', 'F'],
  ['BS-FLDISMAG', 599, 599, 'N', 'F'], ['BS-FLMOV', 600, 600, 'N', 'F'], ['BS-FLOMAGG', 601, 601, 'N', 'F'], ['BS-FLQTA2', 602, 602, 'A', 'F'],
  ['BS-FLSCONTI-TOT', 603, 603, 'A', 'F'], ['BS-FORN-ORT', 604, 608, 'N', 'F'], ['BS-IMPIVA', 609, 622, 'N', 'F'], ['BS-IMPONPRO-2', 623, 635, 'N', 'F'],
  ['BS-IMPORTO-BLOCCATO', 636, 636, 'A', 'F'], ['BS-IMPPROVV-2', 637, 649, 'N', 'F'], ['BS-IVACOMP', 650, 654, 'N', 'F'], ['BS-IVARIDOT', 655, 655, 'A', 'F'],
  ['BS-MAGIMP', 656, 669, 'N', 'F'], ['BS-MAGPER', 670, 675, 'N', 'F'], ['BS-MOL-RAME', 676, 685, 'N', 'F'], ['BS-PARTITA', 686, 693, 'N', 'F'],
  ['BS-PERCONAI', 694, 699, 'N', 'F'], ['BS-PERPROVV-2', 700, 705, 'N', 'F'], ['BS-PREZZO2', 706, 719, 'N', 'F'], ['BS-PRIVA', 720, 733, 'N', 'F'],
  ['BS-PROFONDITA', 734, 745, 'N', 'F'], ['BS-PROG', 746, 749, 'N', 'F'], ['BS-PROG-EFF', 750, 754, 'N', 'F'], ['BS-PROGORD', 755, 758, 'N', 'F'],
  ['BS-PROVPREZZO', 759, 760, 'N', 'F'], ['BS-PZCONF', 761, 768, 'N', 'F'], ['BS-PESOL', 769, 780, 'N', 'F'], ['BS-QTARESIDUA', 781, 792, 'N', 'F'],
  ['BS-REGIME-IVA', 793, 796, 'N', 'F'], ['BS-RENDERE-PERDERE', 797, 797, 'A', 'F'], ['BS-REST', 798, 798, 'A', 'F'], ['BS-RIFDOC', 799, 818, 'A', 'F'],
  ['BS-RIGA-BLOCCATO', 819, 819, 'A', 'F'], ['BS-DATA-PREV', 820, 827, 'D', 'F'], ['BS-RIGAPADRE', 828, 831, 'N', 'F'], ['BS-SC1-RAME', 832, 837, 'N', 'F'],
  ['BS-SC2-RAME', 838, 843, 'N', 'F'], ['BS-SCOMMESSA', 844, 846, 'N', 'F'], ['BS-SEGNO', 847, 847, 'A', 'F'], ['BS-SOGGETTO-RITAC', 848, 849, 'N', 'F'],
  ['BS-SPECIE-DAS', 850, 852, 'A', 'F'], ['BS-STAMPA-DAS', 853, 853, 'A', 'F'], ['BS-STATO-CONAI', 854, 854, 'A', 'F'], ['BS-STIPO-RIGA', 855, 856, 'N', 'F'],
  ['BS-TA08-ACCISA', 857, 858, 'N', 'F'], ['BS-TIPOART-ART62', 859, 859, 'A', 'F'], ['BS-TARA', 860, 871, 'N', 'F'], ['BS-MAGFST', 872, 872, 'A', 'F'],
  ['BS-TASSA-ALCOOL', 873, 882, 'N', 'F'], ['BS-TIPOCOD', 883, 884, 'N', 'F'], ['BS-TIPOGEST-C', 885, 885, 'N', 'F'], ['BS-TOTALE-SPESE-1', 886, 887, 'N', 'F'],
  ['BS-TOTALE-SPESE-2', 888, 889, 'N', 'F'], ['BS-VAR-RAME', 890, 901, 'N', 'F'], ['BS-VDS-1', 902, 909, 'N', 'F'], ['BS-VDS-2', 910, 917, 'N', 'F'],
  ['BS-CODLOTTO', 918, 942, 'A', 'F'], ['BS-CODSN', 943, 967, 'A', 'F'], ['BS-DATASCAD', 968, 975, 'D', 'F'],
];
export const BOLSEQ_CAMPI: readonly BolseqCampo[] = [
  ...TESTA.map(([nome, da, a, tipo, obbligo]) => ({ rec: 'TESTA' as const, nome, da, a, tipo, obbligo })),
  ...CORPO.map(([nome, da, a, tipo, obbligo]) => ({ rec: 'CORPO' as const, nome, da, a, tipo, obbligo })),
];

export type FormatoData = 'AAMMGG' | 'GGMMAA' | 'AAAAMMGG' | 'GGMMAAAA';
/**
 * Tutto quello che il Test di TeamSystem («Test» = Sì) deve ancora confermare, in un punto solo.
 * Finché non è confermato l'interruttore «File per TeamSystem (BOLSEQ)» resta spento.
 */
export type BolseqFormato = {
  /** Decimali della quantità (BS-QUANTITA): da confermare con il Test di TS. */
  decimaliQuantita: number;
  /** Decimali dei pesi (BS-TOTPESO, BS-TOTPLORDO, BS-PESOL): da confermare con il Test di TS. */
  decimaliPeso: number;
  /** Formato delle date a 6 cifre: da confermare con il Test di TS. */
  data6: FormatoData;
  /** Formato delle date a 8 cifre: da confermare con il Test di TS. */
  data8: FormatoData;
  /** Formato di un campo preciso, se diverso dagli altri (per esempio { 'BS-DATASCAD': 'AAAAMMGG' }): da confermare con il Test di TS. */
  dataCampi: Record<string, FormatoData>;
  /** BS-TIPO del DDT: da confermare con il Test di TS. */
  tipoDdt: number;
  /** BS-TIPO della fattura accompagnatoria: sconosciuto. Finché vale 0 la fattura accompagnatoria non va nel file (solo «Copia»). Da confermare con il Test di TS. */
  tipoFatturaAccompagnatoria: number;
  /** BS-CAUT, causale del trasporto: da confermare con il Test di TS. */
  causaleTrasporto: number;
  /** BS-DEP / BS-DEP-3 / BS-DEPDET / BS-DEPDET-3, deposito: da confermare con il Test di TS. */
  deposito: number;
  /** BS-SERIEBOLLA / BS-SERIEBOLLA-3: da confermare con il Test di TS. */
  serie: number;
  /** BS-DITTANUM: da confermare con il Test di TS. */
  dittaNumero: number;
  /** Nome del file da scaricare: da confermare con il Test di TS. */
  nomeFile: string;
};
export const BOLSEQ_FORMATO: BolseqFormato = {
  decimaliQuantita: 0, // da confermare con il Test di TS
  decimaliPeso: 0, // da confermare con il Test di TS
  data6: 'AAMMGG', // da confermare con il Test di TS
  data8: 'GGMMAAAA', // da confermare con il Test di TS
  dataCampi: {}, // da confermare con il Test di TS
  tipoDdt: 1, // da confermare con il Test di TS
  tipoFatturaAccompagnatoria: 0, // da confermare con il Test di TS
  causaleTrasporto: 1, // da confermare con il Test di TS
  deposito: 0, // da confermare con il Test di TS
  serie: 0, // da confermare con il Test di TS
  dittaNumero: 0, // da confermare con il Test di TS
  nomeFile: 'BOLSEQ.TXT', // da confermare con il Test di TS
};

/** Nota del file (BS-NOTE) quando l'amministrazione non ne ha scritta una sua (BS-NOTE ha solo 37 caratteri). */
export const BOLSEQ_NOTA_BASE = 'Surgelato: conservare a -18 C';

/**
 * Testo solo ASCII stampabile: lettere accentate → lettera + apostrofo («à» → «a'», «È» → «E'»); «°» tolto; «−» e «–» →
 * «-»; apostrofi e virgolette tipografici → «'» e «"»; gli altri caratteri non ASCII e i caratteri di controllo tolti.
 */
export function bolseqAscii(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    if (/[\x20-\x7E]/.test(ch)) { out += ch; continue; }
    if (ch === '−' || ch === '–' || ch === '—') { out += '-'; continue; }
    if (ch === '’' || ch === '‘') { out += "'"; continue; }
    if (ch === '“' || ch === '”' || ch === '«' || ch === '»') { out += '"'; continue; }
    if (/\s/.test(ch)) { out += ' '; continue; }
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base !== ch && /^[A-Za-z]$/.test(base)) out += base + "'";
  }
  return out;
}

const dateText = (day: string, f: FormatoData) => {
  const [y, m, d] = day.split('-');
  return { AAMMGG: y.slice(2) + m + d, GGMMAA: d + m + y.slice(2), AAAAMMGG: y + m + d, GGMMAAAA: d + m + y }[f];
};
const pad = (c: BolseqCampo) => c.a - c.da + 1;

/** Un record di 975 caratteri: A con spazi a destra, N e D con zeri a sinistra; i campi non scritti sono zeri (N, D) o spazi (A). */
function record(rec: BolseqRecord, values: Record<string, string>): string {
  const buf = Array<string>(BOLSEQ_LUNGHEZZA).fill(' ');
  const fields = BOLSEQ_CAMPI.filter(c => c.rec === rec);
  for (const k of Object.keys(values)) if (!fields.some(c => c.nome === k)) throw new Error(`${rec}: campo sconosciuto ${k}`);
  for (const c of fields) {
    const len = pad(c); const v = values[c.nome] ?? '';
    let s: string;
    if (c.tipo === 'A') {
      if (/[^\x20-\x7E]/.test(v) || v.length > len) throw new Error(`${rec}: ${c.nome} non valido`);
      s = v.padEnd(len, ' ');
    } else {
      if (!/^\d*$/.test(v) || v.length > len) throw new Error(`${rec}: ${c.nome} vuole al massimo ${len} cifre`);
      s = v.padStart(len, '0');
    }
    for (let i = 0; i < len; i++) buf[c.da - 1 + i] = s[i];
  }
  return buf.join('');
}

export type BolseqOpzioni = {
  /** Interruttore «Codici dei clienti uguali a TeamSystem»: senza, BS-CODCLI = 0 e TeamSystem cerca il cliente per partita IVA. */
  codiciClienti?: boolean;
  /** Nota del file (BS-NOTE), da Configurazione › Carichi, «Note in fondo alla bolla»; assente = BOLSEQ_NOTA_BASE. */
  nota?: string;
  formato?: BolseqFormato;
  /**
   * Interruttore «Prezzo a TeamSystem» (carichi.tsPriceEnabled, PR H, G4): si passa SOLO acceso, con le parti di ogni
   * riga per bozza (draftPrices, lib/teamsystem-export.ts). Assente = come prima: BS-PREZZO a zero e TeamSystem ricalcola
   * dal suo listino (il file è uguale byte per byte, tests/ts-price.test.ts). Acceso: BS-PREZZO con 3 decimali virtuali
   * (prezzo netto degli sconti di listino), BS-LISTINO se tutti i prezzi sono dello stesso listino, una riga del file per
   * prezzo diverso; 0 (ricalcolo di TeamSystem) con l'avviso se il prezzo manca, il listino del cliente è da controllare o
   * il listino ha più di 30 giorni (correzioni v4.1, punto 9).
   */
  prezzi?: Record<string, PrezzoParte[][]>;
};

/** Oltre questi giorni il listino è vecchio: nel file va 0 e TeamSystem mette il suo (correzioni v4.1, punto 9). La regola è
 * prezzoDubbio (teamsystem-export.ts), la stessa che segna la cella «Prezzo» della scheda. */
export const BOLSEQ_PREZZO_GIORNI = PREZZO_VECCHIO_GIORNI;
const euroText = (milli: number) => `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(milli / 1000)} €`;
const numText = (v: number) => new Intl.NumberFormat('it-IT').format(v);
export type Tratto = { quantity: number; milli: number; list?: number };
/**
 * Parti della riga con il prezzo da mandare, raggruppate per prezzo nell'ordine in cui compaiono. Prezzo in millesimi di
 * euro, netto degli sconti di listino; 0 quando manca, quando il listino del cliente è da controllare o quando il listino
 * è più vecchio di 30 giorni rispetto al giorno del documento (il prezzo scritto a mano vale sempre). La usa anche ORDSEQ
 * (pezzo F12), con la stessa regola.
 */
export function tratti(parts: PrezzoParte[] | undefined, r: Pick<BollaRow, 'quantity' | 'unit'>, day: string, where: string, warn: string[]): Tratto[] {
  const total = (parts ?? []).reduce((t, x) => t + x.quantity, 0);
  if (!parts?.length || total !== r.quantity) {
    warn.push(`${where}: prezzo non calcolato. Nel file c’è 0: TeamSystem mette il prezzo del suo listino.`);
    return [{ quantity: r.quantity, milli: 0 }];
  }
  const out: Tratto[] = []; const said = new Set<string>();
  const say = (text: string) => { if (!said.has(text)) { said.add(text); warn.push(text); } };
  for (const x of parts) {
    const p = x.price; let milli = 0;
    if (!p) say(`${where}: manca il prezzo nel gestionale. Nel file c’è 0: TeamSystem mette il prezzo del suo listino.`);
    else if (prezzoDubbio(x, day) === 'listino-cliente') say(`${where}: il listino del cliente è da controllare. Nel file c’è 0: TeamSystem mette il prezzo del suo listino.`);
    else if (prezzoDubbio(x, day) === 'vecchio') {
      say(`${where}: prezzo del listino del ${dmy(x.listDate!).slice(0, 5)}, più vecchio di ${BOLSEQ_PREZZO_GIORNI} giorni. Nel file c’è 0: TeamSystem mette il prezzo del suo listino. Controllalo.`);
      if (x.riporto) say(`${where}: per i ${numText(x.quantity)} ${r.unit} arrivati da un ordine di prima vale il prezzo di allora, ${euroText(Math.round(netUnit(p) * 1000))}: se serve, correggilo in TeamSystem.`);
    } else milli = Math.round(netUnit(p) * 1000);
    const list = milli && typeof p?.list === 'number' ? p.list : undefined;
    const same = out.find(t => t.milli === milli);
    if (same) { same.quantity += x.quantity; if (same.list !== list) same.list = undefined; }
    else out.push({ quantity: x.quantity, milli, ...(list !== undefined ? { list } : {}) });
  }
  if (out.length > 1) warn.push(`${where}: prezzi diversi (${out.map(t => `${numText(t.quantity)} ${r.unit} a ${euroText(t.milli)}`).join(' + ')}): nel file sono ${out.length} righe.`);
  return out;
}
export type BolseqEsito = {
  /** Il file: righe di 975 caratteri con CRLF anche dopo l'ultima; vuoto se nessuna bozza entra. */
  testo: string;
  /** Bozze nel file (id della bozza). */
  inclusi: string[];
  /** Per bozza: cose da controllare in TeamSystem (testi tagliati, destinazione, ...). */
  avvisi: Record<string, string[]>;
  /** Per bozza: perché non entra nel file (si usa «Copia»). */
  rifiuti: Record<string, string[]>;
};

/** Campi di testo con il nome da mostrare quando si tagliano. */
const TAGLIO: Record<string, string> = {
  'BS-RAGSOC': 'Ragione sociale tagliata', 'BS-INDIRIZZO': 'Indirizzo della sede tagliato', 'BS-LOCALITA': 'Comune della sede tagliato',
  'BS-RIFVSORD': 'Rif. ordine del cliente tagliato', 'BS-NOTE': 'Nota del file (BS-NOTE) tagliata', 'BS-DESCRIZ': 'Descrizione tagliata', 'BS-TARGA': 'Targa tagliata',
};
const campo = (rec: BolseqRecord, nome: string) => BOLSEQ_CAMPI.find(c => c.rec === rec && c.nome === nome)!;
const dmy = (day: string) => day.split('-').reverse().join('/');

/**
 * File BOLSEQ delle bozze date. Solo i DDT (e le fatture accompagnatorie quando tipoFatturaAccompagnatoria non è 0) con la
 * partita IVA valida e tutte le righe in cartoni interi, con lotto e scadenza; le altre bozze restano fuori, con il motivo.
 */
export function bolseqFile(drafts: BollaDraft[], opzioni: BolseqOpzioni = {}): BolseqEsito {
  const f = opzioni.formato ?? BOLSEQ_FORMATO;
  const lines: string[] = []; const inclusi: string[] = []; const avvisi: Record<string, string[]> = {}; const rifiuti: Record<string, string[]> = {};
  const scale = (value: number, decimals: number) => { const v = Math.round(value * 10 ** decimals); return Math.abs(v - value * 10 ** decimals) < 1e-6 ? String(v) : null; };
  for (const d of drafts) {
    const warn: string[] = []; const refuse: string[] = [];
    // Testo: ASCII, tagliato alla misura del campo con l'avviso.
    const txt = (rec: BolseqRecord, nome: string, value: string | undefined, suffix = '', words = false) => {
      let v = bolseqAscii(value ?? '').trim(); const len = pad(campo(rec, nome));
      if (v.length > len) {
        let cut = v.slice(0, len);
        if (words && cut.includes(' ') && v[len] !== ' ') cut = cut.slice(0, cut.lastIndexOf(' '));
        v = cut.trimEnd(); warn.push(`${TAGLIO[nome] ?? nome} a ${len} caratteri${suffix}: «${v}».`);
      }
      return v;
    };
    const date = (rec: BolseqRecord, nome: string, day: string | undefined) => {
      if (!day) return '';
      const len = pad(campo(rec, nome)); const fmt = f.dataCampi[nome] ?? (len === 6 ? f.data6 : f.data8);
      const out = dateText(day, fmt); if (out.length !== len) throw new Error(`${nome}: il formato ${fmt} non sta in ${len} cifre`);
      return out;
    };
    const tipo = d.kind === 'DDT' ? f.tipoDdt : f.tipoFatturaAccompagnatoria;
    if (d.kind === 'FA' && !tipo) refuse.push('La fattura accompagnatoria nel file non è ancora provata: usa «Copia».');
    const vat = d.customer.vatNumber ?? '';
    if (!/^\d{11}$/.test(vat) || !vatNumberValid(vat)) refuse.push(`Manca la partita IVA di ${d.customer.name}: senza, TeamSystem creerebbe un cliente nuovo. Usa «Copia».`);
    const comune = { 'BS-TIPO': String(tipo), 'BS-DITTANUM': String(f.dittaNumero), 'BS-SERIEBOLLA': String(f.serie), 'BS-SERIEBOLLA-3': String(f.serie), 'BS-NUMBOLLA': '0' };
    const corpo: string[] = [];
    // Con il prezzo acceso: il listino dei prezzi mandati (BS-LISTINO solo se è uno solo) e il numero della riga del file.
    const liste = new Set<number | undefined>(); let prog = 0;
    d.rows.forEach((r, i) => {
      const where = `Riga ${i + 1} (${r.code}${r.lot ? ` lotto ${r.lot}` : ''})`;
      if (!r.lot) refuse.push(`${where}: manca il lotto. Usa «Copia».`);
      if (!r.expiry) refuse.push(`${where}: manca la scadenza. Usa «Copia».`);
      const code = bolseqAscii(r.code).trim();
      if (code !== r.code || code.length > pad(campo('CORPO', 'BS-CODART'))) refuse.push(`${where}: il codice articolo non entra nel file così com’è. Usa «Copia».`);
      if (r.lot && bolseqAscii(r.lot).length > pad(campo('CORPO', 'BS-CODLOTTO'))) refuse.push(`${where}: il lotto è più lungo di 25 caratteri. Usa «Copia».`);
      // Quantità in cartoni (BS-UM 'CT'): con un'altra unità i cartoni interi non sono sicuri.
      const cartons = r.unit === 'CRT' ? r.quantity : NaN;
      const qty = Number.isFinite(cartons) ? scale(cartons, f.decimaliQuantita) : null;
      if (qty === null) refuse.push(r.unit === 'CRT' ? `${where}: la quantità ${String(r.quantity).replace('.', ',')} ha decimali che il file non prevede. Usa «Copia».` : `${where}: l’unità è ${r.unit}, nel file vanno solo cartoni interi. Usa «Copia».`);
      if (refuse.length) return;
      // Spento (nessun prezzo passato): un record per riga con il prezzo a zero, come prima di G4.
      const parti = opzioni.prezzi ? tratti(opzioni.prezzi[d.id]?.[i], r, d.transportDay, where, warn) : [{ quantity: r.quantity, milli: 0 }];
      const descriz = txt('CORPO', 'BS-DESCRIZ', r.description, ` nella riga ${i + 1}`);
      for (const t of parti) {
        if (t.milli) liste.add(t.list);
        corpo.push(record('CORPO', {
          'TIPO RECORD': 'CORPO', ...comune,
          'BS-CODART': code, 'BS-DESCRIZ': descriz, 'BS-UM': 'CT',
          'BS-QUANTITA': parti.length === 1 ? qty! : scale(t.quantity, f.decimaliQuantita)!, 'BS-COLLI': String(parti.length === 1 ? r.cartons : t.quantity),
          ...(t.milli ? { 'BS-PREZZO': String(t.milli) } : {}),
          'BS-DEPDET': String(f.deposito), 'BS-DEPDET-3': String(f.deposito),
          'BS-AGG-MOV': 'N', 'BS-PROG': String(++prog),
          'BS-CODLOTTO': bolseqAscii(r.lot), 'BS-DATASCAD': date('CORPO', 'BS-DATASCAD', r.expiry),
        }));
      }
    });
    if (!d.rows.length) refuse.push('Il documento non ha righe.');
    if (refuse.length) { rifiuti[d.id] = refuse; if (warn.length) avvisi[d.id] = warn; continue; }
    const c = d.customer;
    const codice = opzioni.codiciClienti && c.code && /^\d{1,5}$/.test(c.code) ? String(Number(c.code)) : '0';
    if (opzioni.codiciClienti && codice === '0' && c.code) warn.push(`Il codice cliente ${c.code} non è di sole cifre (al massimo 5): nel file c’è 0 e TeamSystem cerca il cliente per partita IVA.`);
    if (d.destination) warn.push('La destinazione non va nel file: controllala nel documento aperto in TeamSystem.');
    const ref = d.customerRef;
    let num = '';
    if (ref) { num = bolseqAscii(ref.number).trim(); if (num.length > pad(campo('TESTA', 'BS-NUMVSORD'))) { warn.push('Numero dell’ordine del cliente oltre 8 caratteri: nel file è solo nel riferimento dell’ordine.'); num = ''; } }
    const cap = c.cap && /^\d{5}$/.test(c.cap) ? c.cap : '';
    const testa = record('TESTA', {
      'TIPO RECORD': 'TESTA', ...comune,
      'BS-CODCLI': codice, 'BS-PARTIVA': vat,
      'BS-RAGSOC': txt('TESTA', 'BS-RAGSOC', c.name), 'BS-INDIRIZZO': txt('TESTA', 'BS-INDIRIZZO', c.address), 'BS-CAP': cap,
      'BS-LOCALITA': txt('TESTA', 'BS-LOCALITA', c.city), 'BS-PROV': bolseqAscii(c.province ?? '').slice(0, 2).toUpperCase(),
      'BS-DATABOLLA': date('TESTA', 'BS-DATABOLLA', d.transportDay), 'BS-DATATRA': date('TESTA', 'BS-DATATRA', d.transportDay),
      'BS-CAUT': String(f.causaleTrasporto), 'BS-TOTCOLLI': String(d.pieces),
      ...(ref ? { 'BS-NUMVSORD': num, 'BS-DATAVSORD': date('TESTA', 'BS-DATAVSORD', ref.date), 'BS-RIFVSORD': txt('TESTA', 'BS-RIFVSORD', `${ref.number}${ref.date ? ` del ${dmy(ref.date)}` : ''}`) } : {}),
      'BS-NOTE': txt('TESTA', 'BS-NOTE', opzioni.nota ?? BOLSEQ_NOTA_BASE, '', true),
      'BS-SPESEINC': 'N', 'BS-SPESEBOLLI': 'N',
      'BS-TARGA': d.plate ? txt('TESTA', 'BS-TARGA', d.plate) : '',
      'BS-DEP': String(f.deposito), 'BS-DEP-3': String(f.deposito),
      ...(liste.size === 1 && [...liste][0] ? { 'BS-LISTINO': String([...liste][0]) } : {}),
    });
    if (opzioni.prezzi && liste.size) warn.push('Nel file c’è il prezzo del gestionale, con gli sconti di listino. Gli sconti del cliente li mette TeamSystem: controllali nel documento.');
    lines.push(testa, ...corpo); inclusi.push(d.id);
    if (warn.length) avvisi[d.id] = warn;
  }
  return { testo: lines.length ? lines.join('\r\n') + '\r\n' : '', inclusi, avvisi, rifiuti };
}

/** I byte del file in latin1 (in pratica solo ASCII): un byte per carattere, nessun BOM. */
export function bolseqBytes(testo: string): Uint8Array {
  const out = new Uint8Array(testo.length);
  for (let i = 0; i < testo.length; i++) { const code = testo.charCodeAt(i); if (code > 0xff) throw new Error('Carattere fuori da latin1 nel file BOLSEQ.'); out[i] = code; }
  return out;
}

export type BolseqLetto = { rec: BolseqRecord; campi: Record<string, string> };
/**
 * Rilegge i record con la stessa tabella: testi senza gli spazi a destra, numeri e date come cifre. Serve alle prove e,
 * in futuro, al ritorno dei numeri da ESTASCII. I FILLER non si riportano.
 */
export function parseBolseq(testo: string): BolseqLetto[] {
  const rows = testo.split('\r\n');
  if (rows.at(-1) === '') rows.pop();
  return rows.map((row, i) => {
    if (row.length !== BOLSEQ_LUNGHEZZA) throw new Error(`Riga ${i + 1}: ${row.length} caratteri invece di ${BOLSEQ_LUNGHEZZA}.`);
    const rec = row.slice(0, 5);
    if (rec !== 'TESTA' && rec !== 'CORPO') throw new Error(`Riga ${i + 1}: record «${rec}» sconosciuto.`);
    const campi: Record<string, string> = {};
    for (const c of BOLSEQ_CAMPI) if (c.rec === rec && c.nome !== 'FILLER') { const v = row.slice(c.da - 1, c.a); campi[c.nome] = c.tipo === 'A' ? v.trimEnd() : v; }
    return { rec, campi };
  });
}
