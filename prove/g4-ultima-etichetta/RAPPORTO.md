# «Ultima etichetta»: prova in simulazione (G4-4)

1. **Prove automatiche: 76 su 76 passate, 1 da fare.** Tabella delle varianti: 2 combinazioni riuscite su 24, più 5 righe in più riuscite su 13; 37 righe su 37 hanno l'esito che ci aspettavamo, anche quando l'esito è un fallimento. Attenzione: il numero delle combinazioni dipende da un'ipotesi scelta per la prova, non da un dato vero: nella tabella i cartoni vuoti continuano ad arrivare all'applicatore ogni 2 s dopo il tocco (il caso peggiore), quindi conta quanto tarda la pausa. Con i cartoni vuoti che arrivano dopo la pausa, come nello scenario del brief, la prova riesce anche con 5 e 14 s (righe P12 e P13).
2. **Cosa vuol dire:** il programma fa quello che abbiamo deciso, ma il risultato dipende dalla Zebra, dall'applicatore e da quando si preme. Le righe riuscite (V01, V10, P3-P5, P12-P13) hanno in comune la Zebra che in pausa non ristampa e non tiene a memoria le ristampe, e nessun cartone all'applicatore fra il tocco e la spia PAUSE gialla. In più si preme dopo che l'ultimo cartone di A ha la sua etichetta (regola della conferma): premendo mentre arriva, l'etichetta manca sull'ultimo cartone di PROVA-A anche con la pausa in tempo (V04); V10 riesce lo stesso solo perché l'applicatore aveva già la copia pronta. Non è una garanzia: anche così la Zebra può restare ferma o un cartone avere l'etichetta sbagliata per altri motivi (coda di Windows, Zebra spenta, IDENT. cambiato prima del tocco: righe in più). Righe che non riescono: etichetta sbagliata V02-V03, V05-V09, V11-V24, P8-P11; etichetta mancante V04; fallisce P1-P2, P6-P7; fra le righe in più l'etichetta sbagliata arriva con E1 ignorato dopo un riavvio a metà del comando di pausa (P8), con l'IDENT. di A cambiato subito prima del tocco (P9), con B più corta del suo invio e C avviata subito (P10), con le ristampe chieste in pausa tenute in memoria dalla Zebra (P11).
3. **Da provare sulla Zebra vera (G4-1, con Teo, a linea ferma, etichette PROVA):** se in pausa la ristampa è bloccata (N1, passo 3) e se resta in memoria (N2, passo 5), se l'applicatore prepara la copia in anticipo (N3, passo 1), quanto passa fra il tocco e la spia PAUSE gialla (N10, passo 8), se Windows lascia passare l'etichetta verso la Zebra in pausa (N6 e N13, passo 4) e il comando di pausa vero (N12, passo 8).

> Rapporto generato da `npm run sim:ultima-etichetta` con la Zebra finta e l'applicatore finto: nessuna stampante, nessuna porta 9100, nessuna coda di Windows, nessun PowerShell. Ore e date sono quelle simulate (il giorno simulato è il 13/11/2026), non quelle dell'esecuzione: due esecuzioni danno lo stesso file. Solo dati PROVA.

Guardia (C11): nessun avvio di powershell.exe e nessun collegamento alla porta 9100 in tutte le prove (stessa guardia del file di prova, la sua prova finale è passata).

## Come è fatta la prova

- Un gestionale vero su questo computer (le stesse regole e lo stesso archivio di prova), il ponte vero con la chiave `printer.lastLabelStop` accesa e la stampa automatica, un LOGO! simulato che fa passare i cartoni davanti alle fotocellule.
- Al posto della Zebra c'è una Zebra finta: riceve i byte che il ponte manderebbe, stampa in modo Strappo, tiene le etichette ricevute in pausa e segna ogni comando. Qualunque comando diverso da `~PP` e `~PS` (e ^PP, ^JUS, ^JJ, setvar, do, ~JA, ^PR, ^LT, ^LH dentro un'etichetta) sarebbe «comando vietato ricevuto».
- Un applicatore finto mette su ogni cartone l'etichetta che la Zebra finta gli dà, oppure niente.
- Quello che non sappiamo della Zebra vera è un interruttore della Zebra finta (N1-N13): il rapporto mostra cosa succede con ogni valore.

## Scenario completo (variante di base)

Stampa automatica accesa, pulsante acceso, ponte nuovo. Avvio di PROVA-A (IDENT. 1/A), 10 cartoni, «Ultima etichetta» dopo il cartone 10, 3 cartoni vuoti, CHIUDI, avvio di PROVA-B (IDENT. 2/B), 5 cartoni. Latenza fra il tocco e il `~PP`: 1 s; applicatore subito dopo le fotocellule; i cartoni vuoti passano dopo la pausa. Le righe «Pagina Linea» sono gli avvisi calcolati come li mostra la Linea, con le ore sostituite da hh:mm.

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:00 | Ponte nuovo acceso: stampa automatica, chiave printer.lastLabelStop accesa, pulsante acceso in Configurazione; ritardo fotocellule → applicatore 0 s, tocco «dopo», latenza 1 s |  | no |  |
| 08:00:02 | Pagina Linea (nessuna lavorazione aperta): nessun avviso |  | no |  |
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.9 |  |  | no | 4 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.2 |  |  | no | 5 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.4 |  |  | no | 6 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 |  |  | no | 7 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.9 |  |  | no | 8 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.1 |  |  | no | 9 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.4 |  |  | no | 10 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:07.4 | Pagina Linea (lavorazione di PROVA-A, ultimo cartone etichettato): nessun avviso, pulsante «Ultima etichetta» visibile |  | no |  |
| 08:00:07.4 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:07.4 | Pagina Linea (subito dopo il tocco): S1 «Ultima etichetta richiesta: aspetto il PC del reparto… Non premere ancora CHIUDI.» |  | no |  |
| 08:00:08.4 |  | `~PP` | sì |  |
| 08:00:08.4 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:08.4 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:09.4 | Pagina Linea (lavorazione di PROVA-A dopo la lettura del ponte): S2 «Comando di pausa mandato alla Zebra alle hh:mm. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.» |  | sì |  |
| 08:00:09.6 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:09.6 |  |  | sì | 11 (vuoto) → nessuna |
| 08:00:09.9 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:09.9 |  |  | sì | 12 (vuoto) → nessuna |
| 08:00:10.1 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:10.1 |  |  | sì | 13 (vuoto) → nessuna |
| 08:00:11.1 | Pagina Linea (dopo i cartoni vuoti): S2 «Comando di pausa mandato alla Zebra alle hh:mm. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.» |  | sì |  |
| 08:00:11.1 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:12.8 | Lavorazione di PROVA-A chiusa dal ponte: 13 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:13.8 | Pagina Linea (schermata di avvio): S3 «Zebra in pausa da "Ultima etichetta" di PROVA-A del gg/mm alle hh:mm. Riparte da sola con l'etichetta del prossimo prodotto con la stampa automatica.» |  | sì |  |
| 08:00:13.8 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:14.8 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:14.8 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:14.8 |  | `~PS` | no |  |
| 08:00:14.8 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:14.8 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:14.8 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:15.8 | Pagina Linea (lavorazione di PROVA-B): S4 «Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta.», pulsante «Ultima etichetta» visibile |  | no |  |
| 08:00:16 |  |  | no | 14 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:16.3 |  |  | no | 15 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:16.5 |  |  | no | 16 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:16.8 |  |  | no | 17 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:17 |  |  | no | 18 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:18 | Pagina Linea (lavorazione di PROVA-B dopo i suoi cartoni): S4 «Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta.», pulsante «Ultima etichetta» visibile |  | no |  |

### Totali per prodotto

cartoni di A: 10, con l'etichetta di A: 10; cartoni dopo l'ultima etichetta: 3, con l'etichetta di A: 0; cartoni di B: 5, con l'etichetta di B: 5.

### Criteri di riuscita

| Criterio | Esito nella simulazione |
|---|---|
| C1 | cartoni dopo l'ultimo di A con l'etichetta di A: 0 |
| C2 | ultimo cartone di A: PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| C3 | primo cartone di B: PROVA-B lotto 261214 IDENT. 2/B; `~PS` dopo l'etichetta di B «inviata»: sì |
| C4 | la Zebra finta ha ricevuto: etichetta PROVA-A, `~PP`, etichetta PROVA-B, `~PS`; comandi vietati: 0 |
| C5 | pulsante premuto due volte: prova passata |
| C6 | ponte riavviato durante la pausa: prova passata |
| C7 | CHIUDI prima della lettura del ponte, anche con «Avvia» di B: 3 prove su 3 passate |
| C8 | lavorazione dopo senza stampa automatica o manuale: prova passata |
| C9 | ponte senza la funzione (chiave spenta; il ponte 1.4.6 vero è in tests/bridge-e2e.test.ts): prova passata |
| C10 | rete che cade (prima della lettura, durante la pausa, rete della pagina): 3 prove su 3 passate |
| C11 | nessun powershell.exe, nessuna porta 9100, nessuna coda di Windows |
| C12 | conteggio identico con e senza la funzione: prova passata; counter.mjs e il calcolo dei cartoni non sono toccati |

## Tabella delle varianti

Lo scenario completo, con ogni combinazione di: ristampa in pausa (N1), applicatore (N3), momento del tocco e latenza fra il tocco e il `~PP` (N10: 1, 5 o 14 s). Ipotesi uguali per tutte le righe, perché i valori veri non si conoscono: l'applicatore è 1,5 s dopo le fotocellule (N11) e, dopo l'ultimo cartone di A, passano 3 cartoni vuoti, uno ogni 2 s dal tocco (la linea non si è ancora fermata: è il caso peggiore). Arrivano all'applicatore 3,7, 5,7 e 7,7 s dopo il tocco. Le righe P12 e P13 usano invece l'orario dello scenario del brief (cartoni vuoti dopo la pausa). «Mentre arriva» vuol dire che l'ultimo cartone di A è passato dalle fotocellule ma non è ancora all'applicatore quando si preme.

| Riga | Ristampa in pausa (N1) | Applicatore (N3) | Tocco | Latenza tocco → `~PP` (misurata alla Zebra finta) | Ultimo cartone di A | Cartoni vuoti con l'etichetta di A | Cartoni di B con l'etichetta di A | Cartoni di A o B senza etichetta | Esito | Perché |
|---|---|---|---|---|---|---|---|---|---|---|
| V01 | bloccata | su-richiesta | dopo l'ultimo cartone | 1 s | PROVA-A 1/A | 0 | 0 | 0 | RIUSCITA | i cartoni vuoti arrivano all'applicatore dopo la pausa: la ristampa è bloccata |
| V02 | bloccata | su-richiesta | dopo l'ultimo cartone | 5 s | PROVA-A 1/A | 1 | 0 | 0 | ETICHETTA SBAGLIATA su 1 cartone vuoto dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | il primo cartone vuoto arriva (3,7 s) prima della pausa (5 s) |
| V03 | bloccata | su-richiesta | dopo l'ultimo cartone | 14 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | tutti e 3 i cartoni vuoti arrivano prima della pausa (14 s) |
| V04 | bloccata | su-richiesta | mentre l'ultimo cartone arriva | 1 s | nessuna | 0 | 0 | 1 | ETICHETTA MANCANTE sull'ultimo cartone di PROVA-A | l'ultimo cartone di A arriva (1,5 s) quando la Zebra è già in pausa (1 s): niente ristampa |
| V05 | bloccata | su-richiesta | mentre l'ultimo cartone arriva | 5 s | PROVA-A 1/A | 1 | 0 | 0 | ETICHETTA SBAGLIATA su 1 cartone vuoto dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | l'ultimo di A arriva prima della pausa; il primo vuoto (3,7 s) anche |
| V06 | bloccata | su-richiesta | mentre l'ultimo cartone arriva | 14 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | tutto arriva prima della pausa (14 s) |
| V07 | bloccata | pre-stampa | dopo l'ultimo cartone | 1 s | PROVA-A 1/A | 1 | 0 | 0 | ETICHETTA SBAGLIATA su 1 cartone vuoto dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | la copia di A già pronta sul tampone (pre-stampa) va al primo cartone vuoto |
| V08 | bloccata | pre-stampa | dopo l'ultimo cartone | 5 s | PROVA-A 1/A | 2 | 0 | 0 | ETICHETTA SBAGLIATA su 2 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | la copia pronta più una ristampa fatta prima della pausa (5 s) |
| V09 | bloccata | pre-stampa | dopo l'ultimo cartone | 14 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | 3 copie prima della pausa; l'ultima resta sul tampone e va al primo cartone di B |
| V10 | bloccata | pre-stampa | mentre l'ultimo cartone arriva | 1 s | PROVA-A 1/A | 0 | 0 | 0 | RIUSCITA | l'ultimo di A prende la copia pronta; la sua ristampa arriva con la Zebra già in pausa |
| V11 | bloccata | pre-stampa | mentre l'ultimo cartone arriva | 5 s | PROVA-A 1/A | 2 | 0 | 0 | ETICHETTA SBAGLIATA su 2 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | la copia pronta più una ristampa prima della pausa |
| V12 | bloccata | pre-stampa | mentre l'ultimo cartone arriva | 14 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | come V09 |
| V13 | eseguita | su-richiesta | dopo l'ultimo cartone | 1 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza |
| V14 | eseguita | su-richiesta | dopo l'ultimo cartone | 5 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza |
| V15 | eseguita | su-richiesta | dopo l'ultimo cartone | 14 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza |
| V16 | eseguita | su-richiesta | mentre l'ultimo cartone arriva | 1 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza |
| V17 | eseguita | su-richiesta | mentre l'ultimo cartone arriva | 5 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza |
| V18 | eseguita | su-richiesta | mentre l'ultimo cartone arriva | 14 s | PROVA-A 1/A | 3 | 0 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza |
| V19 | eseguita | pre-stampa | dopo l'ultimo cartone | 1 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B |
| V20 | eseguita | pre-stampa | dopo l'ultimo cartone | 5 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B |
| V21 | eseguita | pre-stampa | dopo l'ultimo cartone | 14 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B |
| V22 | eseguita | pre-stampa | mentre l'ultimo cartone arriva | 1 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B |
| V23 | eseguita | pre-stampa | mentre l'ultimo cartone arriva | 5 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B |
| V24 | eseguita | pre-stampa | mentre l'ultimo cartone arriva | 14 s | PROVA-A 1/A | 3 | 1 | 0 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A) e sul primo cartone di PROVA-B (etichetta di PROVA-A) | ristampa eseguita anche in pausa (N1): ogni cartone vuoto riceve l'etichetta di A, con qualunque latenza; con pre-stampa l'ultima ristampa resta sul tampone e va al primo cartone di B |

Conteggio delle 24 combinazioni: RIUSCITA: 2 · ETICHETTA SBAGLIATA: 21 · ETICHETTA MANCANTE: 1 · FALLISCE: 0.

### Righe in più (sulla variante di base: ristampa bloccata, su richiesta, tocco dopo l'ultimo cartone, latenza 1 s, salvo dove è scritto)

| Riga | Cosa cambia | Cartoni vuoti con l'etichetta di A | Cartoni di B con l'etichetta di A | Cartoni senza etichetta (A, B, C) | Esito misurato | Esito atteso (brief o fonte) | Uguale all'atteso scritto nella prova |
|---|---|---|---|---|---|---|---|
| P1 | codaVersoZebraInPausa = resta (N6): la coda di Windows non lascia uscire niente verso la Zebra in pausa | 0 | 0 | 5 | FALLISCE: Zebra ferma, E2 (etichetta-non-partita) 16 s dopo l'avvio di PROVA-B (ETICHETTA MANCANTE su tutti i 5 cartoni di PROVA-B) | brief: «FALLISCE: Zebra ferma, E2 a ogni cambio prodotto» (anche Annulla finisce in E2: caso difficile «Annulla con codaVersoZebraInPausa = resta») | sì |
| P2 | statoWindowsInPausa = non-Normal (N13): stampa-raw.ps1 rifiuta ogni invio verso la Zebra in pausa | 0 | 0 | 5 | FALLISCE: Zebra ferma, E2 (etichetta-non-partita) 61 s dopo l'avvio di PROVA-B (ETICHETTA MANCANTE su tutti i 5 cartoni di PROVA-B) | brief: «FALLISCE: Zebra ferma, E2 dopo 60 s» | sì |
| P3 | psSenzaPausa = nessun-effetto (N7), Zebra non spenta | 0 | 0 | 0 | RIUSCITA | come la variante di base | sì |
| P4 | psSenzaPausa = commuta (N7), Zebra non spenta | 0 | 0 | 0 | RIUSCITA | come la variante di base (il `~PS` arriva a una Zebra in pausa) | sì |
| P5 | psSenzaPausa = nessun-effetto (N7), Zebra spenta e riaccesa durante la pausa (N8) | 0 | 0 | 0 | RIUSCITA | nessun cartone sbagliato (caso difficile «Zebra spenta e riaccesa») | sì |
| P6 | psSenzaPausa = commuta (N7), Zebra spenta e riaccesa durante la pausa (N8) | 0 | 0 | 4 | FALLISCE: Zebra ferma dopo il comando di ripresa, con S4 sulla Linea (ETICHETTA MANCANTE sui 4 cartoni di PROVA-B dopo il primo) | brief: «FALLISCE: Zebra ferma dopo il comando di ripresa (ETICHETTA MANCANTE sui cartoni di B dopo il primo)»; la Linea mostra S4 («controlla che la spia PAUSE sia spenta») e non dice mai «ripartita» | sì |
| P7 | psSenzaPausa = commuta, stop «incerta» (ponte riavviato a metà del `~PP`, `~PP` in realtà non arrivato) e nessuno che agisce su E1; nessun cartone vuoto | 0 | 0 | 4 | FALLISCE: Zebra ferma dopo il comando di ripresa, con S4 sulla Linea (ETICHETTA MANCANTE sui 4 cartoni di PROVA-B dopo il primo) | brief: ETICHETTA MANCANTE sui cartoni di B, mai ETICHETTA SBAGLIATA | sì |
| P8 | come P7, ma con i 3 cartoni vuoti dopo l'ultimo di A | 3 | 0 | 4 | ETICHETTA SBAGLIATA su 3 cartoni vuoti dopo l'ultimo di PROVA-A (etichetta di PROVA-A); ETICHETTA MANCANTE sui 4 cartoni di PROVA-B dopo il primo | non nel brief: con E1 ignorato la Zebra non è ferma, quindi i cartoni vuoti ricevono l'etichetta di A (è il motivo di E1) | sì |
| P9 | IDENT. di A cambiato subito prima del tocco: l'etichetta nuova di A è stampata e aspetta sul tampone; nessun cartone vuoto | 0 | 1 | 0 | ETICHETTA SBAGLIATA sul primo cartone di PROVA-B (etichetta di PROVA-A) | osservazione del passo 2 (prova «OSSERVAZIONE: etichetta di A stampata e non ancora presa…»): finisce sul primo cartone di B | sì |
| P10 | B più corta del suo invio: l'etichetta di B è ancora in invio quando B si chiude (0 cartoni) e parte PROVA-C (IDENT. 3/C); poi 5 cartoni di C | 0 | 0 | 0 | ETICHETTA SBAGLIATA sul primo cartone di PROVA-C (etichetta di PROVA-B) | limite scritto in #71 (regola 5 alla lettera): `~PS` al primo «inviata» di B anche con C già attiva; l'etichetta di B può finire sul primo cartone di C, come succederebbe anche senza pausa | sì |
| P11 | ristampaRicordataInPausa = sì (N2): le ristampe chieste in pausa restano in memoria ed escono alla ripresa, prima dell'etichetta di B | 0 | 3 | 0 | ETICHETTA SBAGLIATA sui primi 3 cartoni di PROVA-B (etichetta di PROVA-A) | non nel brief (interruttore N2): le 3 ristampe chieste dai cartoni vuoti escono al `~PS` prima dell'etichetta di B | sì |
| P12 | cartoni vuoti dopo la pausa (orario dello scenario del brief), latenza 5 s | 0 | 0 | 0 | RIUSCITA | scenario del brief: nessun cartone arriva fra il tocco e la pausa | sì |
| P13 | cartoni vuoti dopo la pausa (orario dello scenario del brief), latenza 14 s | 0 | 0 | 0 | RIUSCITA | scenario del brief: nessun cartone arriva fra il tocco e la pausa | sì |

Conteggio delle 13 righe in più: RIUSCITA: 5 · ETICHETTA SBAGLIATA: 4 · ETICHETTA MANCANTE: 0 · FALLISCE: 4. Le righe che falliscono restano nella tabella: la prova controlla che l'esito sia quello scritto, non che riesca.

Riga P6: la Linea dopo l'avvio di B mostra S4 «Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta.»; nessun testo della pagina dice «ripartita»: sì.

## Casi difficili

Ogni caso è una prova a sé sulla catena intera (tests/ultima-etichetta-sim.test.ts). La tabella di ogni caso (ore simulate) è in [CASI-DIFFICILI.md](CASI-DIFFICILI.md), per stare nel limite di lunghezza della descrizione di una PR.

- **guardia (C11): powershellSender del ponte e un collegamento alla porta 9100 vengono fermati e segnati**: passata
- **i file della simulazione (Zebra finta, applicatore finto, guardia, registro, catena) NON sono nel pacchetto del ponte**: passata
- **catena con ritardo fotocellule → applicatore di 1,5 s (N11), tocco dopo l'ultimo cartone: stesso esito, registro in ordine di ora**: passata
- **C5: doppio tocco veloce (stessa richiesta due volte) e pulsante premuto due volte: una sola richiesta, un solo `~PP`**: passata
- **C6: ponte riavviato durante la pausa (sim.restart()): pausa ricordata, ALLARME all'avvio, B la toglie, nessun secondo `~PP`**: passata
- **riavvio a metà del comando di pausa: incerta (segno messo), E1 su A, sulla schermata di avvio e su B finché B non è inviata**: passata (2 su 2 parti passate)
- **C7: CHIUDI prima della lettura del ponte (lettura ogni 10 s): (a) lettura entro notAfter = `~PP`; (b) dopo notAfter = niente, non-eseguita, E1 sull'avvio**: passata (2 su 2 parti passate)
- **C7: CHIUDI e «Avvia» di B entro 10 s, prima della lettura: la GET porta lo stop di A e B attiva; `~PP`, etichetta di B, `~PS`**: passata
- **C7: CHIUDI e «Avvia» di B entro 10 s con lo stop già scaduto: niente comando, E1 su B finché l'etichetta di B non è inviata, poi E3 (secondo testo)**: passata
- **B parte con il `~PP` ancora in coda (il ponte sta mandando un'etichetta di A): al suo turno il ricontrollo vede B; `~PP`, etichetta di B, `~PS` (OSSERVAZIONE: l'etichetta di A in invio finisce sul primo cartone di B)**: passata
- **OSSERVAZIONE: etichetta di A stampata e non ancora presa da un cartone al tocco (IDENT. cambiato subito prima) = sul primo cartone di B**: passata
- **C8: lavorazione dopo senza stampa automatica, e lavorazione dopo manuale: nessun `~PS`, ferma-a-mano, E3; «Fatto» toglie l'avviso; nessun `~PS` più tardi**: passata (2 su 2 parti passate)
- **E3 ignorato: nessuno tocca «Fatto», CHIUDI, «Avvia» di C con stampa automatica: E3 ancora su C (rosso dal giorno dopo), nessun `~PS`, «Ultima etichetta» su C rifiutata fino a «Fatto»**: passata
- **C9: ponte senza la funzione (chiave printer.lastLabelStop spenta, heartbeat senza capability come la 1.4.6): niente pulsante, azione rifiutata, invii come oggi**: passata
- **C10 (a): rete del ponte giù prima della lettura, oltre notAfter: E1 su A, sulla schermata di avvio e su B; nessun comando**: passata
- **C10 (b): rete del ponte giù durante la pausa, «Avvia» di B con la rete giù: la Zebra resta ferma; la rete torna e tutto riparte da solo**: passata
- **C10 (c): rete della pagina giù (dato non aggiornato): niente pulsante, niente S2/S3, riga «Ultimo stato noto»**: passata
- **IDENT. cambiato dopo lo stop, poi Annulla: invio 'ident', la Zebra riceve l'etichetta col nuovo IDENT. e solo dopo `~PS`; variante con l'invio non riuscito = E2**: passata (2 su 2 parti passate)
- **notte, mattino, primo «Avvia»: stop e CHIUDI alle 17:00, ponte riavviato alle 6:00 con ALLARME, alle 7:00 «Zebra in pausa da …» rosso con il giorno prima; poi etichetta, `~PS`, S4**: passata
- **ripresa dopo dei RIFIUTATA: due RIFIUTATA e poi «inviata» = un solo `~PS`, dopo la terza; un secondo invio di B non manda un altro `~PS`**: passata
- **ripresa: oltre 60 s di RIFIUTATA (statoWindowsInPausa = non-Normal, N13) = ripresa-mancata, E2, nessun `~PS` più tardi**: passata
- **«Annulla: non era l'ultima» prima e dopo il `~PP`**: passata (2 su 2 parti passate)
- **codaVersoZebraInPausa = resta (N6): etichetta di B non inviata = nessun `~PS`, E2; secondo «Ultima etichetta» rifiutato finché lo stop di prima è aperto**: passata
- **Annulla con codaVersoZebraInPausa = resta (N6): il `~PS` di Annulla resta nella coda = ripresa-mancata, E2**: passata
- **Zebra spenta e riaccesa durante la pausa (N8): niente pausa né memoria; B esce subito, `~PS` senza effetto; nessun cartone sbagliato**: passata
- **C12: conteggio identico con e senza la funzione (stessi cartoni simulati, stessi numeri nel gestionale)**: passata
- **«Rimanda etichetta» rifiutata durante lo stop («Prima annulla «Ultima etichetta»»): G3-3 non è su questo ramo (decisione 10), si aggiunge al ribasamento**: da fare (non provata)
- **guardia (C11): nessun powershell.exe e nessuna porta 9100 in tutto il file**: passata

## Cosa questa prova NON dimostra

La simulazione mostra che il programma fa quello che abbiamo deciso, con la Zebra che si comporta come gli interruttori dicono. Non dice come si comporta la Zebra vera. Ogni punto ha il passo della prova vera G4-1 che risponde (solo con l'OK di Teo, Teo presente, linea ferma, cartoni vuoti ed etichette PROVA).

| Punto | Cosa non sappiamo | Passo della prova vera G4-1 |
|---|---|---|
| N1 | Se la Zebra in pausa esegue lo stesso la ristampa chiesta dall'applicatore. Se la esegue, il fermo non funziona (righe V13-V24) e nessuna strada software dentro le regole di oggi lo copre: si torna da Teo. | passo 3 |
| N2 | Se una ristampa chiesta durante la pausa resta in memoria ed esce alla ripresa, prima dell'etichetta nuova. Se succede, i primi cartoni di B ricevono l'etichetta di A (riga P11). | passo 5 |
| N3 | Se l'applicatore prepara in anticipo la copia per il cartone dopo (copia già sul tampone: righe con «pre-stampa»). | passo 1 |
| N4 | Cosa fa l'applicatore con SERVICE REQUIRED, che la Zebra accende in pausa (allarme, nastro fermo, niente). La Zebra finta lo segna soltanto. | passo 2 |
| N5 | Se `~PP` e `~PS` tengono o cancellano l'ultima etichetta tenuta per la ristampa. | passo 5 |
| N6 | Se la coda di Windows lascia uscire un lavoro (etichetta di B, `~PS`) verso una Zebra in pausa. Se NON lo lascia uscire («resta», riga P1) si blocca anche il `~PS` di Annulla, e il fermo automatico finisce in E2 a ogni cambio prodotto: con questa ipotesi la funzione non serve. L'attesa nella coda è simulata con i 15 s del ponte (queueWaitMs): E2 arriva 16 s dopo l'avvio di B; quella vera dipende anche dall'avvio di PowerShell (N10). | passo 4 |
| N7 | Se `~PS` su una Zebra non in pausa non fa niente (il tasto PAUSE invece commuta: righe P4, P6, P7). | passo 10 |
| N8 | Se spegnere la Zebra toglie la pausa e la memoria della ristampa (oggi è solo una deduzione: righe P5, P6). | passo 7 |
| N9 | Se ^PQ1,1,0,N in modo Strappo mette in pausa dopo l'unica etichetta. Vale solo per la riserva (UE-B), che qui non c'è. | solo se si passa alla riserva |
| N10 | I tempi veri fra il tocco e la pausa: lettura del ponte ogni 10 s, avvio di PowerShell, attesa nella coda di Windows. Qui sono 1, 5 e 14 s per ipotesi: con un cartone che arriva all'applicatore prima della pausa il cartone riceve l'etichetta di A (righe V02, V03…), senza cartoni in quel tempo anche 14 s vanno bene (righe P12, P13). | passo 8, con l'ora segnata al tocco e all'accensione della spia PAUSE |
| N11 | La posizione vera dell'applicatore e quanti cartoni ci sono fra le fotocellule e l'applicatore. Qui 0 s nello scenario completo e 1,5 s nelle varianti, per ipotesi. | passo 0 |
| N12 | L'azione Comando di stampa-raw.ps1: la simulazione usa un sender finto e non la esegue mai. | passo 8, primo uso vero, solo con l'OK di Teo |
| N13 | Lo stato che Windows dà alla stampante quando la Zebra è in pausa. Se non è «Normal», stampa-raw.ps1 rifiuta l'etichetta di B a ogni cambio prodotto (riga P2). | passo 4 |

### Limiti già noti (revisioni di G4-2 e G4-3, PR #70 e #71)

- Nessuna riga di storico nel gestionale per `superata` né per i rifiuti di «Ultima etichetta» (#70): da decidere con Teo.
- Un'etichetta di A ancora in attesa quando arriva lo stop non parte più, come dice il brief (#70).
- Dopo «Annulla», se il ponte risponde ma non manda mai `annullata`, la Linea non mostra nessun avviso dello stop; con il ponte muto resta «Ultimo stato noto» (#70).
- Il controllo di «Ultima etichetta» legge l'ultimo ponte registrato, non quello della linea: va bene solo per il pilota a una linea (#70).
- «Fatto» su una lavorazione già archiviata (oltre 30 giorni) non è gestito; E2 ed E3 finiscono comunque dopo 7 giorni (#70).
- La casella in Configurazione e il heartbeat più vecchio di 75 s sono provati dal dominio e dalla route, non cliccati nel browser (#70).
- Testi nuovi da confermare: la riga dell'etichetta dopo lo stop, la conferma di Annulla, il testo `LAST_LABEL_STOP_NO_MANUAL`; la regola della conferma può cambiare con la domanda 2 a Teo (#70).
- Media, blocca l'accensione della chiave: dopo Annulla con l'etichetta di A già inviata ad A chiusa (o con esito incerto) un'etichetta di A può essere nella Zebra in pausa, ed E2 non dice che la prima etichetta che esce è di A e va tolta; lo dice solo ponte.log (#71).
- Regola 5 alla lettera: se B dura meno del suo invio e parte subito C, il `~PS` parte al primo «inviata» di B anche con C attiva, e l'etichetta di B può finire sul primo cartone di C (#71; riga P10).
- Dopo CHIUDI dal pulsante della linea, fino alla lettura seguente (10 s), il ponte vede ancora A: è la latenza di lettura di sempre (#71).
- L'etichetta di A RIFIUTATA dopo Annulla, con una lettura che mostra B, finisce in `ripresa-mancata` invece che `superata`: sicuro (c'è E2) ma incoerente (#71).
- `stampa-raw.ps1 -Azione Comando` non è mai stato eseguito e `bridge/tests/stampa-raw-coda.tests.ps1` non è aggiornato: da controllare sul PC del reparto, senza la Zebra vera (#71).
- `^PP` scritto dentro un file etichetta oggi non è filtrato da stampa-raw.ps1 (il ponte non lo manda mai; la Zebra finta lo segnerebbe come vietato) (#71).
- Le route del gestionale usano l'orologio vero: «scaduto» è provato scrivendo nei dati PROVA una scadenza già passata; i tempi esatti (2 minuti, 31/45/76 s, 60 s) sono provati nel dominio (tests/label-last.test.ts) e nel ponte (npm run test:bridge).
- `superata` non può succedere nella catena intera: è provata solo in npm run test:bridge, costruendo lo stato del ponte.
- La Zebra finta non ha il tasto PAUSE a mano: nei casi E1, E2 ed E3 la prova guarda i comandi e la pagina, non quello che farebbe una persona.
- «Rimanda etichetta» rifiutata durante lo stop: non provata, perché «Rimanda» (G3-3) non è su questo ramo; si aggiunge al ribasamento.

## Schermate della Linea

Cartella `prove/g4-ultima-etichetta/schermate/`. Le produce `tests/ui/linea-ultima.mjs` sul gestionale locale con i dati PROVA (gli stati sono quelli di questa simulazione), non questo script. Ogni schermata c’è in tre misure: 1180×820 (iPad orizzontale, il link qui sotto), 820×1180 (iPad verticale) e 1600×900 (PC del reparto), con lo stesso nome e la misura in fondo; la pagina con il ponte 1.4.6 solo a 1180×820. Elenco:

- [pulsante «Ultima etichetta»](schermate/ultima-pulsante-1180x820.png)
- [conferma](schermate/ultima-conferma-1180x820.png)
- [S1](schermate/ultima-s1-1180x820.png)
- [S2 con «Ora puoi premere CHIUDI»](schermate/ultima-s2-1180x820.png)
- [E1 sulla lavorazione di A](schermate/ultima-e1-lavorazione-a-1180x820.png)
- [E1 sulla schermata di avvio](schermate/ultima-e1-avvio-1180x820.png)
- [E1 sulla lavorazione di B](schermate/ultima-e1-lavorazione-b-1180x820.png)
- [S3 «Zebra in pausa da …» in ambra, sulla schermata di avvio](schermate/ultima-s3-ambra-1180x820.png)
- [S3 «Zebra in pausa da …» in rosso](schermate/ultima-s3-rossa-1180x820.png)
- [S4](schermate/ultima-s4-1180x820.png)
- [conferma di Annulla](schermate/ultima-annulla-conferma-1180x820.png)
- [testo dopo Annulla, con comando](schermate/ultima-annulla-con-comando-1180x820.png)
- [testo dopo Annulla, senza comando](schermate/ultima-annulla-senza-comando-1180x820.png)
- [E2 «etichetta non partita» con «Fatto»](schermate/ultima-e2-etichetta-non-partita-1180x820.png)
- [E2 «ripresa non riuscita» con «Fatto»](schermate/ultima-e2-ripresa-non-riuscita-1180x820.png)
- [E3 «senza invio» con «Fatto»](schermate/ultima-e3-senza-invio-1180x820.png)
- [E3 «etichetta partita» con «Fatto»](schermate/ultima-e3-etichetta-partita-1180x820.png)
- [E3 sulla lavorazione dopo (dopo CHIUDI)](schermate/ultima-e3-dopo-chiudi-1180x820.png)
- [E3 in rosso, il giorno dopo](schermate/ultima-e3-rossa-1180x820.png)
- [dato non aggiornato con «Ultimo stato noto»](schermate/ultima-ultimo-noto-1180x820.png)
- [pagina con il ponte 1.4.6, senza pulsante](schermate/ultima-ponte-146-1180x820.png)

## Come rifare la prova

`npm run sim:ultima-etichetta` (rigenera questo file) oppure `node --experimental-strip-types --test tests/ultima-etichetta-sim.test.ts` (le stesse prove, senza rapporto). Le prove girano anche in `npm test`.
