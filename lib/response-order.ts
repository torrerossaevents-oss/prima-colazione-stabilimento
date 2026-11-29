/**
 * Ordine delle risposte del server nella pagina del gestionale (components/stabilimento-app.tsx).
 * Prima di ogni richiesta che riporta lo stato si annota la risposta mostrata in quel momento (`seen`). All'arrivo la
 * risposta si scarta solo se nel frattempo la pagina ha applicato un'altra risposta con una versione più alta: una
 * lettura partita prima di uno spegnimento della stampa automatica e arrivata dopo non riaccende la casella. Se invece
 * nel frattempo non è arrivato niente, la risposta si applica anche con una versione più bassa: l'archivio è stato
 * davvero riportato indietro (ripristino, pulizia) e la pagina lo mostra senza dover essere ricaricata.
 */
export type ShownResponse = { version: number } | null;

/** true se la risposta con questa versione va scartata. */
export function staleResponse(current: ShownResponse, seen: ShownResponse, version: number): boolean {
  return Boolean(current && current !== seen && version < current.version);
}
