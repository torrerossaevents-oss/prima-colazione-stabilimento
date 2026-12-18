/**
 * Motore generico per i tracciati a lunghezza fissa di TeamSystem (stampa STASCII): un record per riga, campi a posizione
 * fissa. Serve a ORDSEQ (lib/teamsystem-ordseq.ts, pezzo F11 del flusso completo); lib/teamsystem-bolseq.ts resta com'è.
 * Regole della stampa STASCII («SPECIFICHE CAMPI»):
 * - tipo A alfanumerico, N numerico, D data;
 * - allineamento S a sinistra, D a destra; per le date A = anno prima, G = giorno prima;
 * - segno N non presente, P prima, D dopo;
 * - decimali 0..n; per le date 6 = senza secolo, 8 = con il secolo;
 * - virgola V = virtuale (i decimali sono le ultime cifre, senza separatore).
 * Testi a sinistra con spazi, numeri e date a destra con zeri; i buchi fra i campi restano spazi.
 * Calcolo puro: nessuna libreria, niente orologio, niente stato.
 */

export type TipoCampo = 'A' | 'N' | 'D';
export type Campo = {
  /** Record a cui appartiene (per ORDSEQ: TESTA o CORPO). */
  rec: string;
  /** Chiave unica nel record: uguale al nome, con «-2» quando il nome compare due volte. */
  chiave: string;
  /** Nome come nella stampa STASCII. */
  nome: string;
  da: number; a: number; tipo: TipoCampo; obbligo: 'O' | 'F';
  all?: 'S' | 'D' | 'A' | 'G'; segno?: 'N' | 'P' | 'D'; dec?: number; virgola?: 'V' | ',' | '.';
};
/** Come si scrive il segno dei numeri che lo prevedono: 'cifre' = solo le cifre, 'piu' = con «+». Da confermare con il Test di TS. */
export type ModoSegno = 'cifre' | 'piu';

export const lunghezzaCampo = (c: Pick<Campo, 'da' | 'a'>) => c.a - c.da + 1;
const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Errori di forma della tabella: campi fuori dal record, chiavi doppie, sovrapposizioni, date di misura sbagliata. Vuoto = tabella buona. */
export function controllaTracciato(campi: readonly Campo[], lunghezza: number): string[] {
  const errori: string[] = [];
  const usati = new Map<string, (string | undefined)[]>(); const chiavi = new Set<string>();
  for (const c of campi) {
    if (c.da < 1 || c.a > lunghezza || c.a < c.da) errori.push(`${c.rec} ${c.chiave}: fuori dal record (${c.da}-${c.a} su ${lunghezza})`);
    if (chiavi.has(`${c.rec}|${c.chiave}`)) errori.push(`${c.rec} ${c.chiave}: chiave doppia`);
    chiavi.add(`${c.rec}|${c.chiave}`);
    if (c.tipo === 'D' && c.dec !== undefined && c.dec !== lunghezzaCampo(c)) errori.push(`${c.rec} ${c.chiave}: data a ${c.dec} cifre in ${lunghezzaCampo(c)} caratteri`);
    const posti = usati.get(c.rec) ?? []; usati.set(c.rec, posti);
    for (let p = Math.max(1, c.da); p <= Math.min(c.a, lunghezza); p++) {
      if (posti[p]) { errori.push(`${c.rec}: ${posti[p]} e ${c.chiave} si sovrappongono in ${p}`); break; }
    }
    for (let p = Math.max(1, c.da); p <= Math.min(c.a, lunghezza); p++) posti[p] ??= c.chiave;
  }
  return errori;
}

/** Il campo in forma scritta: A allineato con spazi, N e D a destra con zeri (il segno, se c'è, dalla sua parte). */
function scrivi(c: Campo, v: string): string {
  const len = lunghezzaCampo(c);
  if (c.tipo === 'A') {
    if (/[^\x20-\x7E]/.test(v)) throw new Error(`${c.rec}: ${c.chiave} ha caratteri non ASCII`);
    if (v.length > len) throw new Error(`${c.rec}: ${c.chiave} vuole al massimo ${len} caratteri`);
    return c.all === 'D' ? v.padStart(len, ' ') : v.padEnd(len, ' ');
  }
  if (c.tipo === 'D') {
    if (v !== '' && !(/^\d+$/.test(v) && v.length === len)) throw new Error(`${c.rec}: ${c.chiave} vuole una data di ${len} cifre`);
    return v.padStart(len, '0');
  }
  const troppo = new Error(`${c.rec}: ${c.chiave} vuole al massimo ${len} cifre`);
  if (/^\d*$/.test(v)) { if (v.length > len) throw troppo; return v.padStart(len, '0'); }
  if (c.segno === 'D' && /^\d*[+-]$/.test(v) && v.length <= len) return v.slice(0, -1).padStart(len - 1, '0') + v.slice(-1);
  if (c.segno === 'P' && /^[+-]\d*$/.test(v) && v.length <= len) return v[0] + v.slice(1).padStart(len - 1, '0');
  throw troppo;
}

/**
 * Un record della lunghezza data. valori: chiave → testo già pronto (numeri da numeroFisso, date da dataFissa).
 * I campi non scritti sono zeri (N, D) o spazi (A); «TIPO RECORD», se la tabella lo ha, si scrive da solo.
 * Errore su chiave sconosciuta, testo non ASCII o troppo lungo, numero o data non validi.
 */
export function componiRecord(campi: readonly Campo[], lunghezza: number, rec: string, valori: Record<string, string>): string {
  const fields = campi.filter(c => c.rec === rec);
  if (!fields.length) throw new Error(`record ${rec} sconosciuto`);
  for (const k of Object.keys(valori)) if (!fields.some(c => c.chiave === k)) throw new Error(`${rec}: campo sconosciuto ${k}`);
  const buf = Array<string>(lunghezza).fill(' ');
  for (const c of fields) {
    const v = valori[c.chiave] ?? (c.chiave === 'TIPO RECORD' ? rec : '');
    const s = scrivi(c, v);
    for (let i = 0; i < s.length; i++) buf[c.da - 1 + i] = s[i];
  }
  return buf.join('');
}

/**
 * Numero nel campo: valore × 10^decimali, intero, a destra con zeri. Con segno 'D' o 'P' e modo 'piu' si scrive anche «+».
 * Negativo, non finito, con più decimali di quanti ne ha il campo o troppo lungo: null (chi chiama spiega il rifiuto).
 */
export function numeroFisso(valore: number, campo: Campo, modo: ModoSegno = 'cifre'): string | null {
  if (campo.tipo !== 'N') throw new Error(`${campo.chiave} non è un numero`);
  if (campo.virgola === ',' || campo.virgola === '.') throw new Error(`${campo.chiave}: virgola scritta non gestita`);
  if (!Number.isFinite(valore) || valore < 0) return null;
  const scala = 10 ** (campo.dec ?? 0); const intero = Math.round(valore * scala);
  if (Math.abs(intero - valore * scala) > 1e-6) return null;
  const len = lunghezzaCampo(campo);
  const conSegno = modo === 'piu' && (campo.segno === 'D' || campo.segno === 'P');
  const cifre = String(intero);
  if (cifre.length > len - (conSegno ? 1 : 0)) return null;
  if (!conSegno) return cifre.padStart(len, '0');
  return campo.segno === 'D' ? cifre.padStart(len - 1, '0') + '+' : '+' + cifre.padStart(len - 1, '0');
}

/** Il numero scritto in un campo, riletto (con o senza segno). */
export function leggiNumero(testo: string, campo: Campo): number {
  const neg = testo.includes('-'); const cifre = testo.replace(/[+-]/g, '');
  if (!/^\d+$/.test(cifre)) throw new Error(`${campo.chiave}: «${testo}» non è un numero`);
  const v = Number(cifre) / 10 ** (campo.dec ?? 0);
  return neg ? -v : v;
}

/** Data AAAA-MM-GG nel formato del campo: all A = anno prima, G = giorno prima; 6 cifre senza secolo, 8 con il secolo. */
export function dataFissa(giorno: string, campo: Campo): string {
  if (campo.tipo !== 'D') throw new Error(`${campo.chiave} non è una data`);
  const m = isoDay.exec(giorno);
  const d = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (!m || !d || d.toISOString().slice(0, 10) !== giorno) throw new Error(`${campo.chiave}: data non valida «${giorno}»`);
  const [, y, mm, dd] = m; const cifre = campo.dec ?? lunghezzaCampo(campo);
  const anno = cifre === 8 ? y : y.slice(2);
  return campo.all === 'G' ? dd + mm + anno : anno + mm + dd;
}

/** La data scritta in un campo, riletta come AAAA-MM-GG (anni a 2 cifre: 20xx); tutti zeri = undefined. */
export function leggiData(testo: string, campo: Campo): string | undefined {
  if (/^0*$/.test(testo)) return undefined;
  const cifre = campo.dec ?? lunghezzaCampo(campo); const ya = cifre === 8 ? 4 : 2;
  const [y, m, d] = campo.all === 'G' ? [testo.slice(4), testo.slice(2, 4), testo.slice(0, 2)] : [testo.slice(0, ya), testo.slice(ya, ya + 2), testo.slice(ya + 2)];
  return `${y.length === 2 ? '20' + y : y}-${m}-${d}`;
}

export type RecordLetto = { rec: string; valori: Record<string, string> };

/**
 * Rilegge un file: righe separate da CRLF (l'ultima può essere vuota), ognuna della lunghezza data, record riconosciuto dal
 * campo «TIPO RECORD». Testi senza gli spazi dalla parte dell'allineamento, numeri e date come cifre; i FILLER non si riportano.
 */
export function leggiFile(campi: readonly Campo[], lunghezza: number, testo: string): RecordLetto[] {
  const tipi = campi.filter(c => c.chiave === 'TIPO RECORD');
  const righe = testo.split('\r\n');
  if (righe.at(-1) === '') righe.pop();
  return righe.map((riga, i) => {
    if (riga.length !== lunghezza) throw new Error(`Riga ${i + 1}: ${riga.length} caratteri invece di ${lunghezza}.`);
    const tipo = tipi.find(c => riga.slice(c.da - 1, c.a).trimEnd() === c.rec);
    if (!tipo) throw new Error(`Riga ${i + 1}: record «${riga.slice(0, 5)}» sconosciuto.`);
    const valori: Record<string, string> = {};
    for (const c of campi) {
      if (c.rec !== tipo.rec || c.nome === 'FILLER') continue;
      const v = riga.slice(c.da - 1, c.a);
      valori[c.chiave] = c.tipo !== 'A' ? v : c.all === 'D' ? v.trimStart() : v.trimEnd();
    }
    return { rec: tipo.rec, valori };
  });
}
