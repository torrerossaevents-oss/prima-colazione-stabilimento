/**
 * File ORDSEQ per TeamSystem Azienda Cloud (decisione di Teo del 14/12/2026, ore 10:25: il gestionale passa gli ordini,
 * TeamSystem fa DDT e fatture accompagnatorie in un colpo con «Evasione ordini clienti»). IMPASCII › Importazione
 * «ORDSEQ – Ordini clienti e fornitori» › Tracciato «ORDSEQ-TUTTO». Record di 1013 caratteri, una riga per record con CRLF:
 * una TESTA per ordine e uscita, seguita dai suoi CORPO, uno per lotto confermato (le righe non hanno chiave).
 * Flusso di Teo (fascicolo del 14/12, passi 5-6): nel file vanno solo lotti e quantità CONFERMATI dal magazzino, mai i
 * proposti. Il numero dell'ordine lo dà TeamSystem (ORS-NUMORD 0). Nessuna nota sull'origine delle righe: il file porta
 * solo quello che parte (mai «riport» né «Rif. ns», tests/ordseq-server.test.ts).
 * Pezzo F11 del flusso completo: motore e generatore. Pezzo F12: interruttore «File ORDSEQ» (carichi.ordseqEnabled, spento
 * fino al Test in TeamSystem con Teo; spento = nessun file), pulsante nella finestra TeamSystem (ts.send con via 'ordseq',
 * solo con il carico confermato) e prezzo: ORS-PREZZO e ORS-LISTINO solo con «Prezzo a TeamSystem» acceso, con la stessa
 * regola del BOLSEQ (tratti); spento = zeri alle posizioni 148-161 e file uguale byte per byte a F11.
 * Calcolo puro: nessuna libreria, niente orologio (oggi da fuori), niente stato modificato.
 */
import { vatNumberValid, type CustomerRef, type DocKind, type Order, type State } from './domain.ts';
import { BOLSEQ_NOTA_BASE, bolseqAscii, bolseqBytes, tratti, type Tratto } from './teamsystem-bolseq.ts';
import { draftPrices, type PrezzoParte } from './teamsystem-export.ts';
import type { BollaDraft } from './bolla.ts';
import { componiRecord, dataFissa, leggiFile, lunghezzaCampo, numeroFisso, type Campo, type ModoSegno, type RecordLetto } from './tracciato-fisso.ts';
import { cartonsOf } from './pallet-plan.ts';
import { orderLoadDay } from './day-loads.ts';
import { shortOrderId } from './pick-list.ts';
import { defaultKind, tsRef } from './ts-flow.ts';

export type OrdseqRecord = 'TESTA' | 'CORPO';
export const ORDSEQ_LUNGHEZZA = 1013;

type Riga = [nome: string, da: number, a: number, tipo: 'A' | 'N' | 'D', obbligo: 'O' | 'F', all?: '' | 'S' | 'D' | 'A' | 'G', segno?: '' | 'N' | 'P' | 'D', dec?: number, virgola?: '' | 'V'];
/**
 * Tracciato ORDSEQ-TUTTO, copiato dalla stampa STASCII di Teo del 14/12/2026 (Squadra/lavori/gestionale-carichi/teamsystem/
 * ordseq-tutto-campi.txt): 105 campi in TESTA, 125 in CORPO, nomi uguali. Colonne: nome, da, a, tipo, obbligo, allineamento
 * (per le date: A = anno prima), segno (N no, D dopo), decimali (per le date: 6 o 8 cifre), virgola (V = virtuale).
 */
const TESTA: Riga[] = [
  ['TIPO RECORD', 1, 5, 'A', 'O'], ['ORS-DITTA', 6, 9, 'N', 'F', '', 'N', 0], ['ORS-TIPO', 10, 11, 'N', 'O', '', 'N', 0], ['ORS-SERIEORD', 12, 13, 'N', 'O', '', 'N', 0],
  ['ORS-NUMORD', 14, 19, 'N', 'O', '', 'N', 0], ['ORS-CODICE', 20, 24, 'N', 'O', '', 'N', 0], ['ORS-RAGSOC', 25, 56, 'A', 'O', 'S'], ['ORS-INDIRIZZO', 57, 88, 'A', 'F', 'S'],
  ['ORS-CAP', 89, 93, 'N', 'F', '', 'N', 0], ['ORS-LOCALITA', 94, 118, 'A', 'F', 'S'], ['ORS-PROV', 119, 120, 'A', 'F', 'S'], ['ORS-PARTIVA', 121, 131, 'N', 'O', '', 'N', 0],
  ['ORS-CODFISC', 132, 147, 'A', 'F', 'S'], ['ORS-DEP', 148, 149, 'N', 'O', '', 'N', 0], ['ORS-BANCA', 150, 154, 'N', 'F', '', 'N', 0], ['ORS-CODAGENZ', 155, 159, 'N', 'F', '', 'N', 0],
  ['ORS-DATAORD', 160, 165, 'D', 'O', 'A', '', 6], ['ORS-TIPOIVA', 166, 168, 'N', 'F', '', 'N', 0], ['ORS-SCONTO-PIEDE', 169, 173, 'N', 'F', '', 'N', 2, 'V'], ['ORS-PORTO', 174, 175, 'N', 'F', '', 'N', 0],
  ['ORS-TIPOSPED', 176, 177, 'N', 'F', '', 'N', 0], ['ORS-IMBALLO', 178, 179, 'N', 'F', '', 'N', 0], ['ORS-ASPETTO', 180, 181, 'N', 'F', '', 'N', 0], ['ORS-CAUT', 182, 183, 'N', 'F', '', 'N', 0],
  ['ORS-TOTCOLLI', 184, 193, 'N', 'F', '', 'D', 2, 'V'], ['ORS-TOTPESO', 194, 203, 'N', 'F', '', 'D', 2, 'V'], ['ORS-TOTPLORDO', 204, 213, 'N', 'F', '', 'D', 2, 'V'], ['ORS-VALUTA', 214, 216, 'N', 'F', '', 'N', 0],
  ['ORS-CAMBIO', 217, 226, 'N', 'F', '', 'D', 3, 'V'], ['ORS-CODPAGAM', 227, 229, 'N', 'O', '', 'N', 0], ['ORS-SERCONF', 230, 231, 'N', 'F', '', 'N', 0], ['ORS-NUMCONF', 232, 237, 'N', 'F', '', 'N', 0],
  ['ORS-DATACONF', 238, 243, 'D', 'F', 'A', '', 6], ['ORS-NUMVSORD', 244, 251, 'A', 'F', 'S'], ['ORS-DATAVSORD', 252, 257, 'D', 'F', 'A', '', 6], ['ORS-RIFVSORD', 258, 294, 'A', 'F', 'S'],
  ['ORS-SPESEINC', 295, 295, 'A', 'O', 'S'], ['ORS-SPESEBOLLI', 296, 296, 'A', 'O', 'S'], ['ORS-VETTORE', 297, 299, 'N', 'F', '', 'N', 0], ['ORS-VETTORE2', 300, 302, 'N', 'F', '', 'N', 0],
  ['ORS-CODDEST', 303, 307, 'N', 'F', '', 'N', 0], ['ORS-SPESE-FIX-1', 308, 310, 'N', 'F', '', 'N', 0], ['ORS-SPESE-FIX-2', 311, 313, 'N', 'F', '', 'N', 0], ['ORS-MONETA-DOC', 314, 314, 'N', 'F', '', 'N', 0],
  ['ORS-MONETA-CONTO', 315, 315, 'N', 'F', '', 'N', 0], ['ORS-MONETA-STAMPA', 316, 316, 'N', 'F', '', 'N', 0], ['ORS-NOTE', 317, 353, 'A', 'F', 'S'], ['ORS-SWSPESE', 354, 354, 'A', 'F', 'S'],
  ['ORS-ORAREG', 355, 358, 'N', 'F', '', 'N', 0], ['ORS-TIPO-ORDINE', 359, 359, 'N', 'F', '', 'N', 0], ['ORS-RAGGRUP', 360, 361, 'N', 'F', '', 'N', 0], ['ORS-EVASTOT', 362, 362, 'A', 'F', 'S'],
  ['ORS-CONFERMATO', 363, 363, 'N', 'F', '', 'N', 0], ['ORS-FSTAMPA', 364, 364, 'A', 'F', 'S'], ['ORS-CONTR0', 365, 365, 'N', 'F', '', 'N', 0], ['ORS-ORDCP', 366, 366, 'A', 'F', 'S'],
  ['ORS-TIPRIF', 367, 367, 'N', 'F', '', 'N', 0], ['ORS-TIPPRO', 368, 368, 'A', 'F', 'S'], ['ORS-TATTR', 369, 369, 'A', 'F', 'S'], ['ORS-ARIGE', 370, 370, 'A', 'F', 'S'],
  ['ORS-FLAGASS', 371, 371, 'A', 'F', 'S'], ['ORS-TIPODOC-ART62', 372, 372, 'A', 'F', 'S'], ['ORS-CONTRATTO-ART62', 373, 376, 'N', 'F', '', 'N', 0], ['ORS-DATAINPAG', 377, 384, 'N', 'F', '', 'N', 0],
  ['ORS-DATAVALID', 385, 392, 'N', 'F', '', 'N', 0], ['ORS-OPERATORE-CRE', 393, 394, 'N', 'F', '', 'N', 0], ['ORS-OPERATORE-VAR', 395, 396, 'N', 'F', '', 'N', 0], ['ORS-DATA-CAMBIO', 397, 404, 'N', 'F', '', 'N', 0],
  ['ORS-BLOCCOPAG', 405, 405, 'A', 'F', 'S'], ['ORS-CUP', 406, 409, 'N', 'F', '', 'N', 0], ['ORS-CIG', 410, 413, 'N', 'F', '', 'N', 0], ['ORS-FL-COMPETENZA', 414, 414, 'A', 'F', 'S'],
  ['ORST-DATAINI', 415, 422, 'D', 'F', 'A', '', 8], ['ORST-DATAFINE', 423, 430, 'D', 'F', 'A', '', 8], ['ORS-VARIVA', 431, 431, 'A', 'F', 'S'], ['ORS-VARSPESE', 432, 432, 'A', 'F', 'S'],
  ['ORS-TIPO-CONTRATTO', 433, 433, 'N', 'F', '', 'N', 0], ['ORS-DATA-VAR', 434, 441, 'D', 'F', 'A', '', 8], ['ORS-ORDINE-PREL', 442, 442, 'A', 'F', 'S'], ['ORS-ACCONTI', 443, 455, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-ABBUONI', 456, 467, 'N', 'F', '', 'D', 2, 'V'], ['ORS-IVAOMAG', 468, 479, 'N', 'F', '', 'D', 2, 'V'], ['ORS-IMPOMAG', 480, 492, 'N', 'F', '', 'D', 2, 'V'], ['ORS-TOTDOC', 493, 505, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-CAPOZONA', 506, 509, 'N', 'F', '', 'N', 0], ['ORS-AGE', 510, 513, 'N', 'F', '', 'N', 0], ['ORS-TIPOGEST-T', 514, 514, 'N', 'F', '', 'N', 0], ['ORS-DATI-C', 515, 562, 'A', 'F', 'S'],
  ['ORS-TOTLORDO', 563, 575, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO-PIEDE-2', 576, 581, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO-PIEDE-3', 582, 587, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO-PIEDE-IMP', 588, 602, 'N', 'F', '', 'D', 6, 'V'],
  ['ORS-SCONTO-CASSA-1', 603, 608, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO-CASSA-2', 609, 614, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO-CASSA-3', 615, 620, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO-CASSA-IMP', 621, 635, 'N', 'F', '', 'D', 6, 'V'],
  ['ORS-UTENTE', 636, 639, 'A', 'F', 'S'], ['ORS-FILLCP', 640, 643, 'A', 'F', 'S'], ['ORS-LISTINO', 644, 644, 'N', 'F', '', 'N', 0], ['ORS-FLAGLAVT', 645, 645, 'A', 'F', 'S'],
  ['ORS-CUP-X', 646, 660, 'A', 'F', 'S'], ['ORS-CIG-X', 661, 675, 'A', 'F', 'S'], ['ORS-SERIEORD', 676, 678, 'N', 'O', '', 'N', 0], ['ORS-DEP', 679, 681, 'N', 'O', '', 'N', 0],
  ['FILLER', 682, 1013, 'A', 'O', 'S'],
];
const CORPO: Riga[] = [
  ['TIPO RECORD', 1, 5, 'A', 'O'], ['ORS-CODART', 6, 25, 'A', 'O', 'S'], ['ORS-DESCRIZ', 26, 61, 'A', 'O', 'S'], ['ORS-DESCAGG', 62, 97, 'A', 'F', 'S'],
  ['ORS-UM', 98, 99, 'A', 'F', 'S'], ['ORS-QTAORD', 100, 111, 'N', 'O', '', 'D', 3, 'V'], ['ORS-QTAORD2', 112, 123, 'N', 'F', '', 'D', 3, 'V'], ['ORS-QTACONS', 124, 135, 'N', 'F', '', 'D', 3, 'V'],
  ['ORS-QTACONS2', 136, 147, 'N', 'F', '', 'D', 3, 'V'], ['ORS-PREZZO', 148, 161, 'N', 'O', '', 'D', 3, 'V'], ['ORS-PREZZO2', 162, 175, 'N', 'F', '', 'D', 3, 'V'], ['ORS-SCONTO1', 176, 181, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-SCONTO2', 182, 187, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO3', 188, 193, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO4', 194, 199, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCONTO5', 200, 205, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-IMPORTO', 206, 220, 'N', 'O', '', 'D', 2, 'V'], ['ORS-IVA', 221, 223, 'N', 'F', '', 'N', 0], ['ORS-DATACONS', 224, 229, 'D', 'O', 'A', '', 6], ['ORS-COSTO', 230, 243, 'N', 'F', '', 'D', 3, 'V'],
  ['ORS-COLLI', 244, 251, 'N', 'F', '', 'D', 2, 'V'], ['ORS-COLCON', 252, 259, 'N', 'F', '', 'D', 2, 'V'], ['ORS-IMPONPRO', 260, 271, 'N', 'F', '', 'D', 0], ['ORS-PERPROVV', 272, 277, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-IMPPROVV', 278, 289, 'N', 'F', '', 'D', 0], ['ORS-FLAG-VARPROVV', 290, 290, 'A', 'F', 'D'], ['ORS-IMPONPRO-2', 291, 303, 'N', 'F', '', 'D', 2, 'V'], ['ORS-PERPROVV-2', 310, 315, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-IMPPROVV-2', 316, 328, 'N', 'F', '', 'D', 2, 'V'], ['ORS-PZCONF', 329, 336, 'N', 'F', '', 'N', 3, 'V'], ['ORS-PESOL', 337, 348, 'N', 'F', '', 'D', 3, 'V'], ['ORS-TARA', 349, 360, 'N', 'F', '', 'D', 3, 'V'],
  ['ORS-CAPACITA', 361, 372, 'N', 'F', '', 'D', 3, 'V'], ['ORS-BASE', 373, 384, 'N', 'F', '', 'D', 3, 'V'], ['ORS-ALTEZZA', 385, 396, 'N', 'F', '', 'D', 3, 'V'], ['ORS-PROFONDITA', 397, 408, 'N', 'F', '', 'D', 3, 'V'],
  ['ORS-FATCONV', 409, 418, 'N', 'F', '', 'D', 5, 'V'], ['ORS-BAS-RAME', 419, 430, 'N', 'F', '', 'D', 6, 'V'], ['ORS-SC1-RAME', 431, 436, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SC2-RAME', 437, 442, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-VAR-RAME', 443, 454, 'N', 'F', '', 'D', 6, 'V'], ['ORS-MOL-RAME', 455, 464, 'N', 'F', '', 'D', 6, 'V'], ['ORS-QTASPED', 465, 476, 'N', 'F', '', 'D', 3, 'V'], ['ORS-NUMSPED', 477, 486, 'N', 'F', '', 'N', 0],
  ['ORS-PRIVA', 487, 503, 'N', 'F', '', 'D', 6, 'V'], ['ORS-IMPIVA', 504, 517, 'N', 'F', '', 'D', 2, 'V'], ['ORS-SCIMP', 518, 534, 'N', 'F', '', 'D', 6, 'V'], ['ORS-MAGPER', 535, 540, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-MAGIMP', 541, 554, 'N', 'F', '', 'D', 6, 'V'], ['ORS-COMMESSA', 555, 561, 'N', 'F', '', 'N', 0], ['ORS-SCOMMESSA', 562, 564, 'N', 'F', '', 'N', 0], ['ORS-FASE', 565, 568, 'N', 'F', '', 'N', 0],
  ['ORS-SEGNO', 569, 569, 'A', 'F', 'S'], ['ORS-CDC-1', 570, 577, 'N', 'F', '', 'N', 0], ['ORS-CDC-2', 578, 585, 'N', 'F', '', 'N', 0], ['ORS-VDS-1', 586, 593, 'N', 'F', '', 'N', 0],
  ['ORS-VDS-2', 594, 601, 'N', 'F', '', 'N', 0], ['ORS-TASSA-ALCOOL', 602, 611, 'N', 'F', '', 'N', 6, 'V'], ['ORS-CONTRASS-ALCOOL', 612, 621, 'N', 'F', '', 'N', 0], ['ORS-FLAGLAV', 622, 622, 'A', 'F', 'S'],
  ['ORS-QTAINLAV', 623, 634, 'N', 'F', '', 'D', 3, 'V'], ['ORS-CODLAV-1', 635, 638, 'N', 'F', '', 'N', 0], ['ORS-CODLAV-2', 639, 642, 'N', 'F', '', 'N', 0], ['ORS-CODLAV-3', 643, 646, 'N', 'F', '', 'N', 0],
  ['ORS-CODLAV-4', 647, 650, 'N', 'F', '', 'N', 0], ['ORS-CODLAV-5', 651, 654, 'N', 'F', '', 'N', 0], ['ORS-CODLAV-6', 655, 658, 'N', 'F', '', 'N', 0], ['ORS-COSLAV-1', 659, 674, 'N', 'F', '', 'D', 6, 'V'],
  ['ORS-COSLAV-2', 675, 690, 'N', 'F', '', 'D', 6, 'V'], ['ORS-COSLAV-3', 691, 706, 'N', 'F', '', 'D', 6, 'V'], ['ORS-COSLAV-4', 707, 722, 'N', 'F', '', 'D', 6, 'V'], ['ORS-COSLAV-5', 723, 738, 'N', 'F', '', 'D', 6, 'V'],
  ['ORS-COSLAV-6', 739, 754, 'N', 'F', '', 'D', 6, 'V'], ['ORS-FLAGASS', 755, 755, 'A', 'F', 'S'], ['ORS-FLAGLAVT', 756, 756, 'A', 'F', 'S'], ['ORS-FLAGPROD', 757, 757, 'N', 'F', '', 'N', 0],
  ['ORS-FLAG3', 758, 758, 'N', 'F', '', 'N', 0], ['ORS-TIPOSCAPAC', 759, 759, 'A', 'F', 'S'], ['ORS-TIPOART-ART62', 760, 760, 'A', 'F', 'S'], ['ORS-MAGFST', 761, 761, 'A', 'F', 'S'],
  ['ORS-FCAMP', 762, 762, 'A', 'F', 'S'], ['ORS-FLMOV', 763, 763, 'N', 'F', '', 'N', 0], ['ORS-COD-REP', 764, 765, 'N', 'F', '', 'N', 0], ['ORS-PERCONAI', 766, 771, 'N', 'F', '', 'D', 2, 'V'],
  ['ORS-SPEDIZIONI', 772, 772, 'N', 'F', '', 'N', 0], ['ORS-RIGAPADRE', 773, 776, 'N', 'F', '', 'N', 0], ['ORS-TA08-ACCISA', 777, 780, 'N', 'F', '', 'N', 0], ['ORS-GRADO-PLATO', 781, 784, 'N', 'F', '', 'N', 0],
  ['ORS-FLAG-RIGADES', 785, 785, 'A', 'F', 'S'], ['ORS-IMPORTO-BLOCCATO', 786, 786, 'A', 'F', 'S'], ['ORS-RIGA-BLOCCATA', 787, 787, 'A', 'F', 'S'], ['ORS-FLAG-LAV-IMP', 788, 788, 'A', 'F', 'S'],
  ['ORS-TOTALE-SPESE-1', 789, 790, 'N', 'F', '', 'N', 0], ['ORS-TOTALE-SPESE-2', 791, 792, 'N', 'F', '', 'N', 0], ['ORS-AGG-IMP-CLAV', 793, 793, 'A', 'F', 'S'], ['ORS-STATO-RIGA', 794, 795, 'N', 'F', '', 'N', 0],
  ['ORS-FLSCONTI-TOT', 796, 796, 'A', 'F', 'S'], ['ORS-STIPO-RIGA', 797, 798, 'N', 'F', '', 'N', 0], ['ORS-TIPOGEST-C', 799, 799, 'N', 'F', '', 'N', 0], ['ORS-DATI-C', 800, 847, 'A', 'F', 'S'],
  ['ORS-IVARIDOT', 848, 848, 'A', 'F', 'S'], ['ORS-IVACOMP', 849, 853, 'N', 'F', '', 'D', 2, 'V'], ['ORS-TIPOCOD', 854, 855, 'N', 'F', '', 'N', 0], ['ORS-PROVPREZZO', 856, 857, 'N', 'F', '', 'D', 0],
  ['ORS-REGIME-IVA', 858, 861, 'N', 'F', '', 'D', 0], ['ORS-FLOMAGG', 862, 862, 'N', 'F', '', 'N', 0], ['ORS-FLAG1', 863, 863, 'N', 'F', '', 'N', 0], ['ORS-FLAG2', 864, 864, 'N', 'F', '', 'N', 0],
  ['ORS-DEPDET', 865, 867, 'N', 'F', '', 'N', 0], ['ORS-CONTOM', 868, 874, 'N', 'F', '', 'N', 0], ['ORS-COD-LOTTO', 875, 894, 'A', 'F', 'S'], ['ORS-STATO-CONAI', 895, 895, 'A', 'F', 'S'],
  ['ORS-PROG-EFF', 896, 900, 'N', 'F', '', 'N', 0], ['ORS-QTA-BLOCCATA', 901, 912, 'N', 'F', '', 'D', 3, 'V'], ['ORS-RIGA-FLAG-EV', 913, 913, 'A', 'F', 'S'], ['ORS-FLC-COMPETENZA', 914, 914, 'A', 'F', 'S'],
  ['ORS-DATAINI', 915, 920, 'D', 'F', 'A', '', 6], ['ORS-DATAFINE', 921, 926, 'D', 'F', 'A', '', 6], ['ORS-QTA-NOEVA', 927, 942, 'N', 'F', '', 'N', 3, 'V'], ['ORS-FLQTA2', 943, 943, 'A', 'F', 'S'],
  ['ORS-NUMERO-LISAPP', 944, 949, 'N', 'F', '', 'N', 0], ['ORS-DATA-LISAPP', 950, 955, 'D', 'F', 'A', '', 6], ['ORS-COD-LOTTO', 956, 980, 'A', 'F', 'S'], ['ORS-CODSN', 981, 1005, 'A', 'F', 'S'],
  ['ORS-DATASCAD', 1006, 1013, 'D', 'F', 'A', '', 8],
];
/** Le chiavi doppie (ORS-SERIEORD, ORS-DEP in TESTA; ORS-COD-LOTTO in CORPO) diventano «-2» alla seconda volta; il nome resta. */
function campi(rec: OrdseqRecord, righe: Riga[]): Campo[] {
  const visti = new Set<string>();
  return righe.map(([nome, da, a, tipo, obbligo, all, segno, dec, virgola]) => {
    const chiave = visti.has(nome) && nome !== 'FILLER' ? `${nome}-2` : nome; visti.add(nome);
    return { rec, chiave, nome, da, a, tipo, obbligo, ...(all ? { all } : {}), ...(segno ? { segno } : {}), ...(dec !== undefined ? { dec } : {}), ...(virgola ? { virgola } : {}) };
  });
}
export const ORDSEQ_CAMPI: readonly Campo[] = [...campi('TESTA', TESTA), ...campi('CORPO', CORPO)];

/**
 * Tutto quello che il Test di TeamSystem («Test» = Sì in IMPASCII) deve ancora confermare, in un punto solo.
 * Finché non è confermato ORDSEQ resta spento (F12).
 */
export type OrdseqFormato = {
  /** ORS-DITTA: da confermare con il Test di TS. */
  ditta: number;
  /** ORS-SERIEORD / ORS-SERIEORD-2 degli ordini che diventano DDT: da confermare con il Test di TS (domanda a Teo: quale sezionale). */
  serieDdt: number;
  /** ORS-SERIEORD / ORS-SERIEORD-2 degli ordini che diventano fattura accompagnatoria: da confermare con il Test di TS. */
  serieFa: number;
  /** ORS-NUMORD: 0 = lo dà TeamSystem. Da confermare con il Test di TS. */
  numeroOrdine: number;
  /** ORS-DEP / ORS-DEP-2 / ORS-DEPDET: da confermare con il Test di TS. */
  deposito: number;
  /** ORS-CAUT, causale del trasporto: da confermare con il Test di TS. */
  causale: number;
  /** ORS-CODPAGAM (obbligatorio): 0 = quello del cliente? Da confermare con il Test di TS. */
  codPagamento: number;
  /** ORS-SPESEINC (S/N): da confermare con il Test di TS. */
  speseIncasso: 'S' | 'N';
  /** ORS-SPESEBOLLI (S/N): da confermare con il Test di TS. */
  speseBolli: 'S' | 'N';
  /** ORS-UM delle righe (quantità in cartoni): da confermare con il Test di TS. */
  um: string;
  /** Segno dei numeri con «Seg = D» (colli, quantità, prezzi): solo cifre o con «+». Da confermare con il Test di TS. */
  segnoDopo: ModoSegno;
  /** In quale ORS-COD-LOTTO scrivere il lotto (875-894 da 20, 956-980 da 25): da confermare con il Test di TS. */
  lotto: 'primo' | 'secondo' | 'entrambi';
  /** Nome del file da scaricare: da confermare con il Test di TS. */
  nomeFile: string;
};
export const ORDSEQ_FORMATO: OrdseqFormato = {
  ditta: 0, // da confermare con il Test di TS
  serieDdt: 0, // da confermare con il Test di TS
  serieFa: 0, // da confermare con il Test di TS
  numeroOrdine: 0, // da confermare con il Test di TS
  deposito: 0, // da confermare con il Test di TS
  causale: 1, // da confermare con il Test di TS
  codPagamento: 0, // da confermare con il Test di TS
  speseIncasso: 'N', // da confermare con il Test di TS
  speseBolli: 'N', // da confermare con il Test di TS
  um: 'CT', // da confermare con il Test di TS
  segnoDopo: 'cifre', // da confermare con il Test di TS
  lotto: 'entrambi', // da confermare con il Test di TS
  nomeFile: 'ORDSEQ.TXT', // da confermare con il Test di TS
};

/**
 * Codici di TeamSystem dati da fuori (per id del gestionale). Senza, il cliente prende il suo codice solo con l'interruttore
 * «Codici dei clienti uguali a TeamSystem» e 1-5 cifre; l'articolo il suo codice; la destinazione nessuno.
 */
export type OrdseqCodici = { clienti?: Record<string, string>; articoli?: Record<string, string>; destinazioni?: Record<string, string> };
export type OrdseqRiga = { productId: string; code: string; description: string; unit: string; quantity: number; cartons: number; loose: number; lotId: string; lot: string; expiry: string };
/** Un ordine del gestionale per la sua uscita in corso: una TESTA nel file. */
export type OrdseqBozza = {
  /** Stabile: id dell'ordine e «-U» con l'uscita. */
  id: string;
  orderId: string; n: number;
  /** Riferimento del gestionale (ORS-RIFVSORD), per riconoscere il numero quando torna. */
  ref: string;
  kind: DocKind;
  customer: { name: string; code?: string; vatNumber?: string; taxCode?: string; address?: string; cap?: string; city?: string; province?: string };
  delivery: 'noi' | 'ritira'; destination?: string; destinationCode?: string;
  /** Giorno del trasporto (ORS-DATACONS): piano di carico, data dell'ordine o oggi. */
  deliveryDay: string;
  customerRef?: CustomerRef;
  rows: OrdseqRiga[];
  /** Perché l'ordine non può andare nel file per il flusso (non pronto, carico non confermato, da chiarire). */
  blocchi: string[];
  /**
   * Righe confermate che non vanno nel file perché il lotto o l'articolo non c'è più (revisione del reparto, 17/12): un
   * avviso per riga. Il campo c'è solo se qualcosa è saltato (tests/ordseq-avvisi.test.ts).
   */
  saltate?: string[];
};

/**
 * Campi che nascono con F1 (conferma del carico e «da chiarire»). DA COLLEGARE DOPO F1: quando lib/domain.ts ha
 * `OrderPrepared.confirm` e `Order.unclear`, togliere questo tipo e leggere i campi direttamente.
 */
type CampiF1 = { prepared?: { confirm?: { at: string } }; unclear?: { at: string; note: string; row?: string } };

/** Documento di un ordine nella finestra TeamSystem: riferimento e tipo come li scriverà ts.send (pezzo F12). */
export type OrdseqDocumento = { ref: string; kind: DocKind };
/**
 * Bozze ORDSEQ: una per ordine, per l'uscita in corso (un ordine per uscita). Righe solo dal pronto CONFERMATO
 * (prepared.lines con quantità, una per lotto), in ordine di codice, scadenza e lotto come il foglio.
 * documenti (per id dell'ordine): riferimento e tipo del documento scelti nella finestra; senza, quelli dell'ordine.
 */
export function ordseqBozze(state: State, orderIds: string[], oggi: string, codici: OrdseqCodici = {}, documenti: Record<string, OrdseqDocumento> = {}): OrdseqBozza[] {
  const products = new Map(state.products.map(p => [p.id, p])); const lots = new Map(state.lots.map(l => [l.id, l]));
  const customers = new Map((state.customers ?? []).map(c => [c.id, c])); const byId = new Map(state.orders.map(o => [o.id, o]));
  const bozze: OrdseqBozza[] = [];
  for (const orderId of orderIds) {
    const o = byId.get(orderId) as (Order & CampiF1) | undefined; if (!o) continue;
    const blocchi: string[] = [];
    const pronto = o.status === 'prepared' && o.prepared ? o.prepared : undefined;
    if (!pronto) blocchi.push('L’ordine non è pronto: nel file vanno solo i carichi confermati dal magazzino.');
    else if (!pronto.confirm) blocchi.push('Manca la conferma del carico: nel file vanno solo lotti e quantità confermati dal magazzino.');
    if (o.unclear) blocchi.push(`Da chiarire: ${o.unclear.note}. Prima si chiarisce, poi si passa a TeamSystem.`);
    const n = pronto?.n ?? 1;
    const sums = new Map<string, number>();
    for (const l of pronto?.lines ?? []) if (l.quantity > 0) sums.set(l.lotId, (sums.get(l.lotId) ?? 0) + l.quantity);
    const rows: OrdseqRiga[] = []; const saltate: string[] = [];
    // Righe saltate: un avviso per riga, con l'ordine (numero breve come nella scheda) e il lotto se c'è ancora; più righe
    // senza lotto nello stesso ordine si numerano, così due avvisi non sono mai uguali (revisione del reparto, 17/12, B2).
    const aMano = 'Aggiungila a mano nell’ordine in TeamSystem.'; const ordine = `Ordine ${shortOrderId(o.id)}`;
    const senzaLotto = [...sums.keys()].filter(lotId => !lots.has(lotId)).length; let k = 0;
    for (const [lotId, quantity] of sums) {
      const lot = lots.get(lotId); const p = lot && products.get(lot.productId); const q = String(quantity).replace('.', ',');
      if (!lot) { k++; saltate.push(senzaLotto > 1 ? `${ordine}: riga confermata ${k} di ${senzaLotto} (quantità ${q}) con un lotto che non c’è più nel magazzino: non va nel file. ${aMano}` : `${ordine}: una riga confermata (quantità ${q}) ha un lotto che non c’è più nel magazzino: non va nel file. ${aMano}`); continue; }
      if (!p) { saltate.push(`${ordine}, lotto ${lot.code}: l’articolo non c’è più nell’anagrafica, la riga (${q}) non va nel file. ${aMano}`); continue; }
      const { cartons, loose } = cartonsOf(p, quantity);
      rows.push({ productId: p.id, code: codici.articoli?.[p.id] ?? p.code, description: p.name, unit: p.unit, quantity, cartons, loose, lotId, lot: lot.code, expiry: lot.expiry });
    }
    rows.sort((a, b) => a.code.localeCompare(b.code) || (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.lot.localeCompare(b.lot));
    const c = o.customerId ? customers.get(o.customerId) : undefined;
    const doc = documenti[o.id];
    const codiceCliente = c ? codici.clienti?.[c.id] ?? (state.carichi?.tsCustomerCode && /^\d{1,5}$/.test(c.code) ? c.code : undefined) : undefined;
    const delivery = o.delivery === 'ritira' ? 'ritira' : 'noi';
    const destinationCode = delivery === 'noi' && o.deliveryAddressId ? codici.destinazioni?.[o.deliveryAddressId] : undefined;
    const destination = delivery === 'noi' ? o.deliveryAddress ?? o.destination : undefined;
    bozze.push({
      id: `${o.id}-U${n}`, orderId: o.id, n, ref: doc?.ref ?? (o.ts && o.ts.n === n ? o.ts.ref : tsRef([o.id], n)), kind: doc?.kind ?? o.ts?.kind ?? defaultKind(state, o),
      customer: c
        ? { name: c.name, ...(codiceCliente ? { code: codiceCliente } : {}), ...(c.vatNumber ? { vatNumber: c.vatNumber } : {}), ...(c.taxCode ? { taxCode: c.taxCode } : {}), ...(c.legalAddress ? { address: c.legalAddress } : {}), ...(c.legalCap ? { cap: c.legalCap } : {}), ...(c.legalCity ? { city: c.legalCity } : {}), ...(c.legalProvince ? { province: c.legalProvince } : {}) }
        : { name: o.customer },
      delivery, ...(destination ? { destination } : {}), ...(destinationCode ? { destinationCode } : {}),
      deliveryDay: orderLoadDay(o) ?? oggi, ...(o.customerRef ? { customerRef: o.customerRef } : {}), rows, blocchi,
      ...(saltate.length ? { saltate } : {}),
    });
  }
  return bozze;
}

export type OrdseqOpzioni = {
  /** Giorno dell'ordine (ORS-DATAORD), AAAA-MM-GG. */
  oggi: string;
  /** Nota del file (ORS-NOTE), da Configurazione › Carichi; assente = la stessa nota di BOLSEQ. */
  nota?: string;
  formato?: OrdseqFormato;
  /**
   * Interruttore «Prezzo a TeamSystem» (carichi.tsPriceEnabled, pezzo F12): si passa SOLO acceso, con le parti di ogni riga
   * per bozza (ordseqPrezzi). Assente = ORS-PREZZO a zero, come F11 (byte per byte, tests/ordseq-server.test.ts). Acceso:
   * ORS-PREZZO con 3 decimali virtuali (netto degli sconti di listino), ORS-LISTINO se tutti i prezzi mandati sono dello
   * stesso listino, una riga del file per prezzo diverso; 0 con l'avviso se il prezzo manca, il listino del cliente è da
   * controllare, il listino ha più di 30 giorni (correzioni v4.1, punto 9) o la riga non è in cartoni. ORS-IMPORTO resta 0.
   */
  prezzi?: Record<string, PrezzoParte[][]>;
};
export type OrdseqEsito = {
  /** Il file: righe di 1013 caratteri con CRLF anche dopo l'ultima; vuoto se nessuna bozza entra. */
  testo: string;
  /** Bozze nel file (id della bozza). */
  inclusi: string[];
  /** Per bozza: cose da controllare in TeamSystem (testi tagliati, destinazione...). */
  avvisi: Record<string, string[]>;
  /** Per bozza: perché non entra nel file. */
  rifiuti: Record<string, string[]>;
};

const TAGLIO: Record<string, string> = {
  'ORS-RAGSOC': 'Ragione sociale tagliata', 'ORS-INDIRIZZO': 'Indirizzo della sede tagliato', 'ORS-LOCALITA': 'Comune della sede tagliato',
  'ORS-RIFVSORD': 'Riferimento dell’ordine tagliato', 'ORS-NOTE': 'Nota del file (ORS-NOTE) tagliata', 'ORS-DESCRIZ': 'Descrizione tagliata',
};
const campo = (rec: OrdseqRecord, chiave: string) => ORDSEQ_CAMPI.find(c => c.rec === rec && c.chiave === chiave)!;

/**
 * File ORDSEQ delle bozze date, nell'ordine dato. Entra una bozza senza blocchi del flusso, con codice del cliente, partita
 * IVA valida e righe in cartoni interi con codice articolo, lotto e scadenza; le altre restano fuori, con il motivo.
 */
export function ordseqFile(bozze: OrdseqBozza[], opzioni: OrdseqOpzioni): OrdseqEsito {
  const f = opzioni.formato ?? ORDSEQ_FORMATO;
  const lines: string[] = []; const inclusi: string[] = []; const avvisi: Record<string, string[]> = {}; const rifiuti: Record<string, string[]> = {};
  const num = (rec: OrdseqRecord, chiave: string, v: number) => {
    const s = numeroFisso(v, campo(rec, chiave), f.segnoDopo);
    if (s === null) throw new Error(`${chiave}: il valore ${v} non entra nel campo`);
    return s;
  };
  const oggi = dataFissa(opzioni.oggi, campo('TESTA', 'ORS-DATAORD'));
  /** Collaudo fase 1 (F11): un valore che non entra o una data non valida diventano un rifiuto con il motivo, mai un'eccezione. */
  const entra = (fn: () => unknown) => { try { fn(); return true; } catch { return false; } };
  for (const d of bozze) {
    const warn: string[] = [...(d.saltate ?? [])]; const refuse: string[] = [...d.blocchi];
    const txt = (rec: OrdseqRecord, chiave: string, value: string | undefined, suffix = '', words = false) => {
      let v = bolseqAscii(value ?? '').trim(); const len = lunghezzaCampo(campo(rec, chiave));
      if (v.length > len) {
        let cut = v.slice(0, len);
        if (words && cut.includes(' ') && v[len] !== ' ') cut = cut.slice(0, cut.lastIndexOf(' '));
        v = cut.trimEnd(); warn.push(`${TAGLIO[chiave] ?? chiave} a ${len} caratteri${suffix}: «${v}».`);
      }
      return v;
    };
    const cust = d.customer;
    // Collaudo fase 1 (F11): la ragione sociale è obbligatoria e non deve sparire con le lettere non latine.
    if (!cust.name.trim()) refuse.push('Manca la ragione sociale del cliente: nell’ordine di TeamSystem è obbligatoria.');
    else if (!bolseqAscii(cust.name).trim()) refuse.push(`La ragione sociale «${cust.name}» non si scrive in lettere latine: correggila nell’anagrafica.`);
    // Il codice 0 (anche «000») non è un cliente di TeamSystem.
    const codice = cust.code && /^\d{1,5}$/.test(cust.code) && Number(cust.code) > 0 ? String(Number(cust.code)) : '';
    if (!codice) refuse.push(`Manca il codice TeamSystem di ${cust.name} (da 1 a 5 cifre): nell’ordine di TeamSystem è obbligatorio.`);
    const vat = cust.vatNumber ?? '';
    if (!vatNumberValid(vat)) refuse.push(`Manca la partita IVA di ${cust.name}: nell’ordine di TeamSystem è obbligatoria.`);
    if (!entra(() => dataFissa(d.deliveryDay, campo('CORPO', 'ORS-DATACONS')))) refuse.push(`Giorno del trasporto non valido (${d.deliveryDay}): controlla il piano di carico o la data dell’ordine.`);
    if (d.customerRef?.date && !entra(() => dataFissa(d.customerRef!.date!, campo('TESTA', 'ORS-DATAVSORD')))) refuse.push(`Data dell’ordine del cliente non valida (${d.customerRef.date}): correggila nell’ordine.`);
    const corpo: string[] = [];
    // Con il prezzo acceso: i listini dei prezzi mandati (ORS-LISTINO solo se è uno solo).
    const liste = new Set<number | undefined>();
    const lottoMax = f.lotto === 'secondo' ? lunghezzaCampo(campo('CORPO', 'ORS-COD-LOTTO-2')) : lunghezzaCampo(campo('CORPO', 'ORS-COD-LOTTO'));
    d.rows.forEach((r, i) => {
      const where = `Riga ${i + 1} (${r.code}${r.lot ? ` lotto ${r.lot}` : ''})`;
      if (!r.lot) refuse.push(`${where}: manca il lotto.`);
      else if (bolseqAscii(r.lot) !== r.lot || r.lot.length > lottoMax) refuse.push(`${where}: il lotto non entra nel file così com’è (al massimo ${lottoMax} caratteri).`);
      if (!r.expiry) refuse.push(`${where}: manca la scadenza.`);
      else if (!entra(() => dataFissa(r.expiry, campo('CORPO', 'ORS-DATASCAD')))) refuse.push(`${where}: scadenza non valida (${r.expiry}).`);
      const code = bolseqAscii(r.code).trim();
      if (!code || code !== r.code || code.length > lunghezzaCampo(campo('CORPO', 'ORS-CODART'))) refuse.push(`${where}: il codice articolo non entra nel file così com’è.`);
      if (r.loose || !Number.isInteger(r.cartons) || r.cartons <= 0) refuse.push(`${where}: ${String(r.quantity).replace('.', ',')} ${r.unit} non sono cartoni interi.`);
      else if (!entra(() => { num('CORPO', 'ORS-QTAORD', r.cartons); num('CORPO', 'ORS-COLLI', r.cartons); })) refuse.push(`${where}: ${r.cartons} cartoni non entrano nel file.`);
      if (refuse.length) return;
      const lot = bolseqAscii(r.lot);
      const descriz = txt('CORPO', 'ORS-DESCRIZ', r.description, ` nella riga ${i + 1}`);
      // Spento (nessun prezzo passato): un record per riga con il prezzo a zero, come F11. Acceso: un record per prezzo.
      let parti: Tratto[] = [{ quantity: r.cartons, milli: 0 }];
      if (opzioni.prezzi) {
        if (r.quantity !== r.cartons) warn.push(`${where}: quantità in ${r.unit}, nel file in cartoni. Nel file c’è 0: TeamSystem mette il prezzo del suo listino.`);
        else parti = tratti(opzioni.prezzi[d.id]?.[i], r, d.deliveryDay, where, warn);
      }
      for (const t of parti) {
        if (t.milli) liste.add(t.list);
        const q = parti.length === 1 ? r.cartons : t.quantity;
        corpo.push(componiRecord(ORDSEQ_CAMPI, ORDSEQ_LUNGHEZZA, 'CORPO', {
          'ORS-CODART': code, 'ORS-DESCRIZ': descriz, 'ORS-UM': f.um,
          'ORS-QTAORD': num('CORPO', 'ORS-QTAORD', q), 'ORS-PREZZO': num('CORPO', 'ORS-PREZZO', t.milli / 1000), 'ORS-IMPORTO': num('CORPO', 'ORS-IMPORTO', 0),
          'ORS-DATACONS': dataFissa(d.deliveryDay, campo('CORPO', 'ORS-DATACONS')), 'ORS-COLLI': num('CORPO', 'ORS-COLLI', q),
          'ORS-DEPDET': String(f.deposito),
          ...(f.lotto !== 'secondo' ? { 'ORS-COD-LOTTO': lot } : {}), ...(f.lotto !== 'primo' ? { 'ORS-COD-LOTTO-2': lot } : {}),
          'ORS-DATASCAD': dataFissa(r.expiry, campo('CORPO', 'ORS-DATASCAD')),
        }));
      }
    });
    if (!d.rows.length) refuse.push('L’ordine non ha righe da passare.');
    const totale = d.rows.reduce((t, r) => t + r.cartons, 0);
    if (!refuse.length && !entra(() => num('TESTA', 'ORS-TOTCOLLI', totale))) refuse.push(`In tutto ${totale} cartoni: il totale non entra nel file.`);
    if (refuse.length) { rifiuti[d.id] = refuse; if (warn.length) avvisi[d.id] = warn; continue; }
    // Collaudo fase 1 (F11): un codice della destinazione non valido non sparisce in silenzio.
    const destOk = !!d.destinationCode && /^\d{1,5}$/.test(d.destinationCode) && Number(d.destinationCode) > 0;
    if (d.delivery === 'noi' && !d.destinationCode) warn.push('Destinazione senza codice di TeamSystem: controllala nell’ordine in TeamSystem.');
    else if (d.delivery === 'noi' && !destOk) warn.push(`Codice della destinazione «${d.destinationCode}» non valido (da 1 a 5 cifre): destinazione senza codice, controllala nell’ordine in TeamSystem.`);
    const ref = d.customerRef; let numVs = ''; let rif = d.ref;
    if (ref) {
      numVs = bolseqAscii(ref.number).trim();
      if (numVs.length > lunghezzaCampo(campo('TESTA', 'ORS-NUMVSORD'))) { rif = `${d.ref} - ${numVs}`; numVs = ''; }
    }
    const serie = String(d.kind === 'FA' ? f.serieFa : f.serieDdt);
    const cap = cust.cap && /^\d{5}$/.test(cust.cap) ? cust.cap : '';
    // Codice fiscale in maiuscolo (come lo scrive TeamSystem); se non è valido resta vuoto, con l'avviso.
    const cfIn = (cust.taxCode ?? '').trim().toUpperCase(); const cf = /^[A-Z0-9]{11,16}$/.test(cfIn) ? cfIn : '';
    if (cfIn && !cf) warn.push(`Codice fiscale «${cust.taxCode}» di ${cust.name} non valido: lasciato vuoto, controllalo in TeamSystem.`);
    const testa = componiRecord(ORDSEQ_CAMPI, ORDSEQ_LUNGHEZZA, 'TESTA', {
      'ORS-DITTA': String(f.ditta), 'ORS-TIPO': '1', 'ORS-SERIEORD': serie, 'ORS-SERIEORD-2': serie, 'ORS-NUMORD': String(f.numeroOrdine),
      'ORS-CODICE': codice, 'ORS-RAGSOC': txt('TESTA', 'ORS-RAGSOC', cust.name), 'ORS-INDIRIZZO': txt('TESTA', 'ORS-INDIRIZZO', cust.address), 'ORS-CAP': cap,
      'ORS-LOCALITA': txt('TESTA', 'ORS-LOCALITA', cust.city), 'ORS-PROV': bolseqAscii(cust.province ?? '').slice(0, 2).toUpperCase(),
      'ORS-PARTIVA': vat, 'ORS-CODFISC': cf, 'ORS-DEP': String(f.deposito), 'ORS-DEP-2': String(f.deposito), 'ORS-DATAORD': oggi,
      'ORS-CAUT': String(f.causale), 'ORS-TOTCOLLI': num('TESTA', 'ORS-TOTCOLLI', totale),
      'ORS-CODPAGAM': String(f.codPagamento),
      ...(ref ? { 'ORS-NUMVSORD': numVs, 'ORS-DATAVSORD': ref.date ? dataFissa(ref.date, campo('TESTA', 'ORS-DATAVSORD')) : '' } : {}),
      'ORS-RIFVSORD': txt('TESTA', 'ORS-RIFVSORD', rif),
      'ORS-NOTE': txt('TESTA', 'ORS-NOTE', opzioni.nota ?? BOLSEQ_NOTA_BASE, '', true),
      'ORS-SPESEINC': f.speseIncasso, 'ORS-SPESEBOLLI': f.speseBolli,
      ...(destOk ? { 'ORS-CODDEST': String(Number(d.destinationCode)) } : {}),
      ...(liste.size === 1 && [...liste][0] ? { 'ORS-LISTINO': String([...liste][0]) } : {}),
    });
    if (opzioni.prezzi && liste.size) warn.push('Nel file c’è il prezzo del gestionale, con gli sconti di listino. Gli sconti del cliente li mette TeamSystem: controllali nell’ordine.');
    lines.push(testa, ...corpo); inclusi.push(d.id);
    if (warn.length) avvisi[d.id] = warn;
  }
  return { testo: lines.length ? lines.join('\r\n') + '\r\n' : '', inclusi, avvisi, rifiuti };
}

/** I byte del file: un byte per carattere (solo ASCII), nessun BOM. */
export const ordseqBytes = (testo: string): Uint8Array => bolseqBytes(testo);

/** Rilegge un file ORDSEQ con la stessa tabella (per le prove e per il controllo prima del Test). */
export const leggiOrdseq = (testo: string): RecordLetto[] => leggiFile(ORDSEQ_CAMPI, ORDSEQ_LUNGHEZZA, testo);

/**
 * Prezzi delle righe delle bozze (pezzo F12): per ogni bozza le parti di ogni riga, con la stessa regola della scheda e del
 * BOLSEQ (draftPrices: la merce dell'uscita copre per prima i riporti, al prezzo dell'ordine di origine). Calcolo puro.
 */
export function ordseqPrezzi(state: Pick<State, 'orders' | 'lots'>, bozze: OrdseqBozza[]): Record<string, PrezzoParte[][]> {
  return Object.fromEntries(bozze.map(b => [b.id, draftPrices(state, { orderIds: [b.orderId], rows: b.rows })]));
}

/**
 * Ditta e serie sono ancora segnaposto a 0 (revisione del reparto, 17/12): finché il Test in TeamSystem non le conferma,
 * chi accende l'interruttore e chi scarica il file vede questo avviso. '' quando ditta e serie hanno un valore.
 * Prova: tests/ordseq-avvisi.test.ts («segnaposto ditta e serie a 0»).
 */
export function ordseqSegnaposto(f: OrdseqFormato = ORDSEQ_FORMATO): string {
  return f.ditta === 0 || f.serieDdt === 0 || f.serieFa === 0
    ? 'Ditta e serie del file sono ancora a 0, da confermare con il Test in TeamSystem: importa il file solo con «Test» = Sì finché non sono confermate.'
    : '';
}

export const ORDSEQ_SPENTO_TEXT = 'Il file ORDSEQ è spento: si accende in Configurazione solo dopo il Test in TeamSystem con Teo (IMPASCII con «Test» = Sì).';
export const ORDSEQ_PROVA_TEXT = 'In prova il file ORDSEQ non si scarica: importato per errore, in TeamSystem creerebbe ordini veri.';
/** Promemoria per l'importazione, come quello del BOLSEQ. Da confermare con il Test di TS. */
export const ORDSEQ_IMPASCII_PROMEMORIA = 'In TeamSystem: IMPASCII › Importazione ORDSEQ (ordini clienti) › Tracciato ORDSEQ-TUTTO. La prima volta Test = Sì. Ricalcolo se prezzo a zero. Anagrafiche e articoli: non aggiornare. Poi «Evasione ordini clienti» fa DDT e fatture accompagnatorie.';
export const ORDSEQ_LAST_KEY = 'prima-colazione-ordseq-ultimo';

export type OrdseqDocumenti = {
  /** Il file dei documenti che entrano per intero; vuoto se spento, in prova o se nessuno entra. */
  testo: string;
  /** Documenti (id della bozza del documento) nel file. */
  inclusi: string[];
  /** Per documento: perché non entra (basta un ordine rifiutato per tenerlo fuori tutto). */
  rifiuti: Record<string, string[]>;
  avvisi: Record<string, string[]>;
  /** Perché non si scarica nessun file: spento o in prova; '' se si può. */
  blocco: string;
};
/**
 * File ORDSEQ dei documenti della finestra TeamSystem (pezzo F12). Interruttore spento = nessun file (testo vuoto e il
 * motivo); in prova nessun file. Un documento entra solo se tutti i suoi ordini entrano. Il prezzo va solo se chi guarda
 * può vedere i prezzi (prezzi: true, l'amministrazione) E l'interruttore «Prezzo a TeamSystem» è acceso.
 */
export function ordseqDocumenti(state: State, drafts: Pick<BollaDraft, 'id' | 'orderIds' | 'ref' | 'kind'>[], oggi: string, opzioni: { trial: boolean; prezzi?: boolean }): OrdseqDocumenti {
  const vuoto = (blocco: string): OrdseqDocumenti => ({ testo: '', inclusi: [], rifiuti: {}, avvisi: {}, blocco });
  if (state.carichi?.ordseqEnabled !== true) return vuoto(ORDSEQ_SPENTO_TEXT);
  if (opzioni.trial) return vuoto(ORDSEQ_PROVA_TEXT);
  const documenti: Record<string, OrdseqDocumento> = {};
  for (const d of drafts) for (const id of d.orderIds) documenti[id] = { ref: d.ref, kind: d.kind };
  const perDoc = drafts.map(d => ({ d, bozze: ordseqBozze(state, d.orderIds, oggi, {}, documenti) }));
  const tutte = perDoc.flatMap(x => x.bozze);
  const prezzi = opzioni.prezzi === true && state.carichi?.tsPriceEnabled === true ? ordseqPrezzi(state, tutte) : undefined;
  const base = { oggi, ...(state.carichi?.footNotes ? { nota: state.carichi.footNotes } : {}), ...(prezzi ? { prezzi } : {}) };
  const prima = ordseqFile(tutte, base);
  const rifiuti: Record<string, string[]> = {}; const avvisi: Record<string, string[]> = {}; const dentro: OrdseqBozza[] = []; const inclusi: string[] = [];
  for (const { d, bozze } of perDoc) {
    const motivi = bozze.flatMap(b => prima.rifiuti[b.id] ?? []); const note = bozze.flatMap(b => prima.avvisi[b.id] ?? []);
    if (!bozze.length) motivi.push('Nessun ordine da passare.');
    if (note.length) avvisi[d.id] = note;
    if (motivi.length) { rifiuti[d.id] = motivi; continue; }
    dentro.push(...bozze); inclusi.push(d.id);
  }
  return { testo: dentro.length ? ordseqFile(dentro, base).testo : '', inclusi, rifiuti, avvisi, blocco: '' };
}

/**
 * Avvisi ORDSEQ da mostrare nella scheda del documento, prima di scaricare il file (revisione del reparto, 17/12): solo per
 * i documenti nel file (per quelli fuori c'è già «Fuori dal file degli ordini»), una volta sola, senza ripetere quelli
 * che la scheda dice già per il BOLSEQ. Spento (null) = nessun avviso. Prova: tests/ordseq-avvisi.test.ts.
 */
export function ordseqAvvisiScheda(ordseq: Pick<OrdseqDocumenti, 'inclusi' | 'avvisi'> | null, id: string, giaDetti: readonly string[] = []): string[] {
  if (!ordseq || !ordseq.inclusi.includes(id)) return [];
  return [...new Set(ordseq.avvisi[id] ?? [])].filter(a => !giaDetti.includes(a));
}
