/**
 * Versione del programma, fissata alla compilazione (vite.config.ts, define __APP_VERSION__): commit pubblicato se
 * c'è, altrimenti la versione del pacchetto. Il server la manda con ogni risposta di /api/workspace; una pagina aperta
 * prima di una pubblicazione (PC dell'ufficio, iPad della linea) la confronta con la sua e, se è diversa, chiede di
 * ricaricare e non salva più. Fuori dalla compilazione (prove con Node) vale «sviluppo».
 */
declare const __APP_VERSION__: string | undefined;
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : 'sviluppo';
export const PAGE_OUTDATED_TEXT = 'Pagina non aggiornata: è uscita una versione nuova del gestionale. Ricarica la pagina (F5) prima di continuare; finché non la ricarichi non si salva niente.';
/** true se il server ha un'altra versione del programma (un server che non la manda, di prima, non conta). */
export function pageOutdated(serverVersion: unknown, pageVersion: string = APP_VERSION): boolean {
  return typeof serverVersion === 'string' && serverVersion !== '' && serverVersion !== pageVersion;
}
