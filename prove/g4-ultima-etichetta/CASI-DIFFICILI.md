# «Ultima etichetta»: tabelle dei casi difficili (G4-4)

Compagno di [RAPPORTO.md](RAPPORTO.md), generato da `npm run sim:ultima-etichetta` nella stessa esecuzione. Ore simulate; solo dati PROVA. Aprire un caso per vedere la sua tabella.

<details>
<summary>catena con ritardo fotocellule → applicatore di 1,5 s (N11), tocco dopo l'ultimo cartone: stesso esito, registro in ordine di ora: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:00 | Ponte nuovo acceso: stampa automatica, chiave printer.lastLabelStop accesa, pulsante acceso in Configurazione; ritardo fotocellule → applicatore 1,5 s, tocco «dopo», latenza 1 s |  | no |  |
| 08:00:02 | Pagina Linea (nessuna lavorazione aperta): nessun avviso |  | no |  |
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:05.7 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:06 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.2 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.4 |  |  | no | 4 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.7 |  |  | no | 5 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.9 |  |  | no | 6 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:07.2 |  |  | no | 7 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:07.4 |  |  | no | 8 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:07.6 |  |  | no | 9 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:07.9 |  |  | no | 10 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:08.9 | Pagina Linea (lavorazione di PROVA-A, ultimo cartone etichettato): nessun avviso, pulsante «Ultima etichetta» visibile |  | no |  |
| 08:00:08.9 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:08.9 | Pagina Linea (subito dopo il tocco): S1 «Ultima etichetta richiesta: aspetto il PC del reparto… Non premere ancora CHIUDI.» |  | no |  |
| 08:00:09.9 |  | `~PP` | sì |  |
| 08:00:09.9 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:09.9 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:10.9 | Pagina Linea (lavorazione di PROVA-A dopo la lettura del ponte): S2 «Comando di pausa mandato alla Zebra alle hh:mm. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.» |  | sì |  |
| 08:00:12.6 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:12.6 |  |  | sì | 11 (vuoto) → nessuna |
| 08:00:12.9 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:12.9 |  |  | sì | 12 (vuoto) → nessuna |
| 08:00:13.1 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:13.1 |  |  | sì | 13 (vuoto) → nessuna |
| 08:00:14.1 | Pagina Linea (dopo i cartoni vuoti): S2 «Comando di pausa mandato alla Zebra alle hh:mm. La spia PAUSE della Zebra deve essere gialla. Ora puoi premere CHIUDI.» |  | sì |  |
| 08:00:14.1 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:15.8 | Lavorazione di PROVA-A chiusa dal ponte: 13 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:16.8 | Pagina Linea (schermata di avvio): S3 «Zebra in pausa da "Ultima etichetta" di PROVA-A del gg/mm alle hh:mm. Riparte da sola con l'etichetta del prossimo prodotto con la stampa automatica.» |  | sì |  |
| 08:00:16.8 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:17.8 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:17.8 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:17.8 |  | `~PS` | no |  |
| 08:00:17.8 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:17.8 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:17.8 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:18.8 | Pagina Linea (lavorazione di PROVA-B): S4 «Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta.», pulsante «Ultima etichetta» visibile |  | no |  |
| 08:00:20.5 |  |  | no | 14 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:20.8 |  |  | no | 15 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:21 |  |  | no | 16 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:21.3 |  |  | no | 17 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:21.5 |  |  | no | 18 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:22.5 | Pagina Linea (lavorazione di PROVA-B dopo i suoi cartoni): S4 «Comando di ripresa mandato alla Zebra alle hh:mm, dopo l'etichetta di PROVA-B: controlla che la spia PAUSE sia spenta.», pulsante «Ultima etichetta» visibile |  | no |  |

</details>

<details>
<summary>C5: doppio tocco veloce (stessa richiesta due volte) e pulsante premuto due volte: una sola richiesta, un solo <code>~PP</code>: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |

</details>

<details>
<summary>C6: ponte riavviato durante la pausa (sim.restart()): pausa ricordata, ALLARME all'avvio, B la toglie, nessun secondo <code>~PP</code>: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.9 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:07.9 |  |  | sì | 4 (vuoto) → nessuna |
| 08:00:08.2 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:08.2 |  |  | sì | 5 (vuoto) → nessuna |
| 08:00:09.2 | Ponte riavviato durante la pausa (PC del reparto) |  | sì |  |
| 08:00:12.2 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:13.9 | Lavorazione di PROVA-A chiusa dal ponte: 5 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:14.9 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:15.9 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:15.9 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:15.9 |  | `~PS` | no |  |
| 08:00:15.9 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:15.9 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:15.9 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:17.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:17.4 |  |  | no | 7 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:17.6 |  |  | no | 8 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>riavvio a metà del comando di pausa: incerta (segno messo), E1 su A, sulla schermata di avvio e su B finché B non è inviata: passata</summary>

**`~PP` arrivato alla Zebra prima dello spegnimento**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-corso |  | no |  |
| 08:00:06.7 | Ponte riavviato con il comando di pausa in invio |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:07.7 | Ponte: «Ultima etichetta» incerta |  | sì |  |
| 08:00:08.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:10.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:11.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:13.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:13.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:14.4 |  | `~PS` | no |  |
| 08:00:14.4 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:14.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:14.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |

**`~PP` mai arrivato alla Zebra**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-corso |  | no |  |
| 08:00:06.7 | Ponte riavviato con il comando di pausa in invio |  | no |  |
| 08:00:06.7 |  | (non arrivato: invio trattenuto e non consegnato) `~PP` | no |  |
| 08:00:07.7 | Ponte: «Ultima etichetta» incerta |  | no |  |
| 08:00:08.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:10.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:11.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:13.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | no |  |
| 08:00:13.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:14.4 |  | `~PS` | no |  |
| 08:00:14.4 | Zebra finta: `~PS` con la Zebra non in pausa: nessun effetto |  | no |  |
| 08:00:14.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |

</details>

<details>
<summary>C7: CHIUDI prima della lettura del ponte (lettura ogni 10 s): (a) lettura entro notAfter = <code>~PP</code>; (b) dopo notAfter = niente, non-eseguita, E1 sull'avvio: passata</summary>

**(a) lettura entro notAfter**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:10 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:20 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:20 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:20.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:20.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:20.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:21.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:21.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:23.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:33.4 |  | `~PP` | sì |  |
| 08:00:33.4 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:33.4 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |

**(b) lettura dopo notAfter**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:10 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:20 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:20 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:20.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:20.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:20.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:21.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:21.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:23.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:23.4 | Richiesta di PROVA-A scaduta (notAfter già passato nei dati PROVA) |  | no |  |
| 08:00:33.4 | Ponte: «Ultima etichetta» non-eseguita |  | no |  |

</details>

<details>
<summary>C7: CHIUDI e «Avvia» di B entro 10 s, prima della lettura: la GET porta lo stop di A e B attiva; <code>~PP</code>, etichetta di B, <code>~PS</code>: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:10 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:20 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:20 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:20.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:20.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:20.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:21.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:21.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:23.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:23.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:33.4 |  | `~PP` | sì |  |
| 08:00:33.4 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:33.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:33.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:33.4 |  | `~PS` | no |  |
| 08:00:33.4 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:33.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:33.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:34.6 |  |  | no | 4 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:34.9 |  |  | no | 5 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:35.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>C7: CHIUDI e «Avvia» di B entro 10 s con lo stop già scaduto: niente comando, E1 su B finché l'etichetta di B non è inviata, poi E3 (secondo testo): passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:10 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:20 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:20 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:20.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:20.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:20.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:21.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:21.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:23.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:23.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:23.4 | Richiesta di PROVA-A scaduta (notAfter già passato nei dati PROVA) |  | no |  |
| 08:00:33.4 | Ponte: «Ultima etichetta» non-eseguita |  | no |  |
| 08:00:34.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | no |  |
| 08:00:34.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:35.4 | Ponte: «Ultima etichetta» ferma-a-mano (etichetta-partita) |  | no |  |

</details>

<details>
<summary>B parte con il <code>~PP</code> ancora in coda (il ponte sta mandando un'etichetta di A): al suo turno il ricontrollo vede B; <code>~PP</code>, etichetta di B, <code>~PS</code> (OSSERVAZIONE: l'etichetta di A in invio finisce sul primo cartone di B): passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:07.7 | Ponte: «Ultima etichetta» in-corso |  | no |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:09.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:10.4 |  | etichetta PROVA-A lotto 261214 IDENT. 3/A | no |  |
| 08:00:10.4 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 3/A |  | no |  |
| 08:00:11.4 |  | `~PP` | sì |  |
| 08:00:11.4 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:11.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:11.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:11.4 |  | `~PS` | no |  |
| 08:00:11.4 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:11.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:11.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:12.6 |  |  | no | 4 (PROVA-B) → PROVA-A lotto 261214 IDENT. 3/A |
| 08:00:12.9 |  |  | no | 5 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:13.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>OSSERVAZIONE: etichetta di A stampata e non ancora presa da un cartone al tocco (IDENT. cambiato subito prima) = sul primo cartone di B: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:06.7 |  | etichetta PROVA-A lotto 261214 IDENT. 3/A | no |  |
| 08:00:06.7 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 3/A |  | no |  |
| 08:00:07.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:08.7 |  | `~PP` | sì |  |
| 08:00:08.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:08.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:09.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:11.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:11.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:12.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:12.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:12.4 |  | `~PS` | no |  |
| 08:00:12.4 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:12.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:12.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:13.6 |  |  | no | 4 (PROVA-B) → PROVA-A lotto 261214 IDENT. 3/A |
| 08:00:13.9 |  |  | no | 5 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:14.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>C8: lavorazione dopo senza stampa automatica, e lavorazione dopo manuale: nessun <code>~PS</code>, ferma-a-mano, E3; «Fatto» toglie l'avviso; nessun <code>~PS</code> più tardi: passata</summary>

**senza stampa automatica**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:09.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:10.4 | Ponte: «Ultima etichetta» ferma-a-mano (senza-invio) |  | sì |  |
| 08:00:11.4 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:13.1 | Lavorazione di PROVA-B chiusa dal ponte: 0 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:13.1 | Avvio di PROVA-C (IDENT. 3/C, stampa automatica) |  | sì |  |
| 08:00:14.1 |  | etichetta PROVA-C lotto 261214 IDENT. 3/C | sì |  |
| 08:00:14.1 | Zebra finta: etichetta PROVA-C tenuta (in pausa, spia DATA) |  | sì |  |

**manuale**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:10.4 | Ponte: «Ultima etichetta» ferma-a-mano (senza-invio) |  | sì |  |
| 08:00:11.4 | Avvio di PROVA-C (IDENT. 3/C, stampa automatica) |  | sì |  |
| 08:00:12.4 |  | etichetta PROVA-C lotto 261214 IDENT. 3/C | sì |  |
| 08:00:12.4 | Zebra finta: etichetta PROVA-C tenuta (in pausa, spia DATA) |  | sì |  |

</details>

<details>
<summary>E3 ignorato: nessuno tocca «Fatto», CHIUDI, «Avvia» di C con stampa automatica: E3 ancora su C (rosso dal giorno dopo), nessun <code>~PS</code>, «Ultima etichetta» su C rifiutata fino a «Fatto»: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:09.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:10.4 | Ponte: «Ultima etichetta» ferma-a-mano (senza-invio) |  | sì |  |
| 08:00:11.4 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:13.1 | Lavorazione di PROVA-B chiusa dal ponte: 0 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:13.1 | Avvio di PROVA-C (IDENT. 3/C, stampa automatica) |  | sì |  |
| 08:00:14.1 |  | etichetta PROVA-C lotto 261214 IDENT. 3/C | sì |  |
| 08:00:14.1 | Zebra finta: etichetta PROVA-C tenuta (in pausa, spia DATA) |  | sì |  |

</details>

<details>
<summary>C9: ponte senza la funzione (chiave printer.lastLabelStop spenta, heartbeat senza capability come la 1.4.6): niente pulsante, azione rifiutata, invii come oggi: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:07.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | no |  |
| 08:00:07.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:08.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | no |  |
| 08:00:08.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:09.6 |  |  | no | 4 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:09.9 |  |  | no | 5 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:10.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>C10 (a): rete del ponte giù prima della lettura, oltre notAfter: E1 su A, sulla schermata di avvio e su B; nessun comando: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | Rete del ponte giù |  | no |  |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:05.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:07.4 | CHIUDI: nessuna lavorazione chiusa |  | no |  |
| 08:00:07.4 | Richiesta di PROVA-A scaduta (notAfter già passato nei dati PROVA) |  | no |  |
| 08:00:07.4 | Rete del ponte di nuovo su |  | no |  |
| 08:00:09.4 | Ponte: «Ultima etichetta» non-eseguita |  | no |  |
| 08:00:13.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:15.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | no |  |
| 08:00:15.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:16.4 | Ponte: «Ultima etichetta» ferma-a-mano (etichetta-partita) |  | no |  |

</details>

<details>
<summary>C10 (b): rete del ponte giù durante la pausa, «Avvia» di B con la rete giù: la Zebra resta ferma; la rete torna e tutto riparte da solo: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:10.4 | Rete del ponte giù |  | sì |  |
| 08:00:10.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:10.6 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:10.6 |  |  | sì | 4 (PROVA-B) → nessuna |
| 08:00:10.9 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:10.9 |  |  | sì | 5 (PROVA-B) → nessuna |
| 08:00:20.9 | Rete del ponte di nuovo su |  | sì |  |
| 08:00:21.9 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:21.9 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:21.9 |  | `~PS` | no |  |
| 08:00:21.9 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:21.9 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:21.9 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:24.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:24.4 |  |  | no | 7 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:24.6 |  |  | no | 8 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>C10 (c): rete della pagina giù (dato non aggiornato): niente pulsante, niente S2/S3, riga «Ultimo stato noto»: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |

</details>

<details>
<summary>IDENT. cambiato dopo lo stop, poi Annulla: invio 'ident', la Zebra riceve l'etichetta col nuovo IDENT. e solo dopo <code>~PS</code>; variante con l'invio non riuscito = E2: passata</summary>

**invio riuscito**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:10.7 |  | etichetta PROVA-A lotto 261214 IDENT. 3/A | sì |  |
| 08:00:10.7 | Zebra finta: etichetta PROVA-A tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:10.7 |  | `~PS` | no |  |
| 08:00:10.7 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:10.7 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 3/A |  | no |  |
| 08:00:10.7 | Ponte: «Ultima etichetta» annullata (ripresa-inviata) |  | no |  |
| 08:00:11.9 |  |  | no | 4 (PROVA-A) → PROVA-A lotto 261214 IDENT. 3/A |
| 08:00:12.2 |  |  | no | 5 (PROVA-A) → PROVA-A lotto 261214 IDENT. 3/A (ristampa) |
| 08:00:12.4 |  |  | no | 6 (PROVA-A) → PROVA-A lotto 261214 IDENT. 3/A (ristampa) |

**invio non riuscito (ESITO INCERTO)**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:10.7 |  | (non arrivato: risposta preparata: ERRORE: ESITO INCERTO: etichetta uscita ) etichetta PROVA-A lotto 261214 IDENT. 3/A | sì |  |
| 08:00:10.7 | Ponte: «Ultima etichetta» ripresa-mancata (etichetta-non-partita) |  | sì |  |

</details>

<details>
<summary>notte, mattino, primo «Avvia»: stop e CHIUDI alle 17:00, ponte riavviato alle 6:00 con ALLARME, alle 7:00 «Zebra in pausa da …» rosso con il giorno prima; poi etichetta, <code>~PS</code>, S4: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 16:59:57 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 16:59:58 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 16:59:58 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 16:59:59.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 16:59:59.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 16:59:59.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 17:00:00.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 17:00:01.7 |  | `~PP` | sì |  |
| 17:00:01.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 17:00:01.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 17:00:02.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 17:00:04.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 14/11/2026 06:00:05.4 | 06:00 del giorno dopo: PC del reparto acceso, ponte riavviato |  | sì |  |
| 07:00:06.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 07:00:07.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 07:00:07.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 07:00:07.4 |  | `~PS` | no |  |
| 07:00:07.4 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 07:00:07.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 07:00:07.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |

</details>

<details>
<summary>ripresa dopo dei RIFIUTATA: due RIFIUTATA e poi «inviata» = un solo <code>~PS</code>, dopo la terza; un secondo invio di B non manda un altro <code>~PS</code>: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:09.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:10.4 |  | (non arrivato: risposta preparata: RIFIUTATA: Stampante non pronta (stato P) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:11.4 |  | (non arrivato: risposta preparata: RIFIUTATA: Stampante non pronta (stato P) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:12.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:12.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |
| 08:00:12.4 |  | `~PS` | no |  |
| 08:00:12.4 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:12.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:12.4 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:14.4 |  | etichetta PROVA-B lotto 261214 IDENT. 4/B | no |  |
| 08:00:14.4 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 4/B |  | no |  |

</details>

<details>
<summary>ripresa: oltre 60 s di RIFIUTATA (statoWindowsInPausa = non-Normal, N13) = ripresa-mancata, E2, nessun <code>~PS</code> più tardi: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:09.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:10.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:20.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:30.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:40.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:50.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:01:00.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:01:10.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:01:10.4 | Ponte: «Ultima etichetta» ripresa-mancata (etichetta-non-partita) |  | sì |  |
| 08:01:20.4 |  | (non arrivato: RIFIUTATA, stato di Windows non Normal (N13)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:01:20.4 | Zebra finta: interruttore statoWindowsInPausa = Normal |  | sì |  |
| 08:01:21.4 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:01:21.4 | Zebra finta: etichetta PROVA-B tenuta (in pausa, spia DATA) |  | sì |  |

</details>

<details>
<summary>«Annulla: non era l'ultima» prima e dopo il <code>~PP</code>: passata</summary>

**prima del `~PP` (prima della lettura del ponte): annullata senza comando**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» annullata (senza-comando) |  | no |  |
| 08:00:07.9 |  |  | no | 4 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:08.2 |  |  | no | 5 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |

**dopo il `~PP`: `~PS` senza etichetta nuova, annullata (ripresa-inviata)**

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.9 | Zebra finta: ristampa chiesta in pausa: bloccata |  | sì |  |
| 08:00:07.9 |  |  | sì | 4 (PROVA-A) → nessuna |
| 08:00:09.9 |  | `~PS` | no |  |
| 08:00:09.9 | Zebra finta: fuori dalla pausa (`~PS`) |  | no |  |
| 08:00:09.9 | Ponte: «Ultima etichetta» annullata (ripresa-inviata) |  | no |  |
| 08:00:11.2 |  |  | no | 5 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:11.4 |  |  | no | 6 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |

</details>

<details>
<summary>codaVersoZebraInPausa = resta (N6): etichetta di B non inviata = nessun <code>~PS</code>, E2; secondo «Ultima etichetta» rifiutato finché lo stop di prima è aperto: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | CHIUDI premuto (pulsante del LOGO! simulato) |  | sì |  |
| 08:00:09.4 | Lavorazione di PROVA-A chiusa dal ponte: 3 cartoni contati dalle fotocellule |  | sì |  |
| 08:00:09.4 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | sì |  |
| 08:00:25.4 |  | (non arrivato: rimasto nella coda di Windows e tolto (N6)) etichetta PROVA-B lotto 261214 IDENT. 2/B | sì |  |
| 08:00:25.4 | Ponte: «Ultima etichetta» ripresa-mancata (etichetta-non-partita) |  | sì |  |

</details>

<details>
<summary>Annulla con codaVersoZebraInPausa = resta (N6): il <code>~PS</code> di Annulla resta nella coda = ripresa-mancata, E2: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:23.7 |  | (non arrivato: rimasto nella coda di Windows e tolto (N6)) `~PS` | sì |  |
| 08:00:23.7 | Ponte: «Ultima etichetta» ripresa-mancata (ripresa-non-riuscita) |  | sì |  |

</details>

<details>
<summary>Zebra spenta e riaccesa durante la pausa (N8): niente pausa né memoria; B esce subito, <code>~PS</code> senza effetto; nessun cartone sbagliato: passata</summary>

Giorno simulato: 13/11/2026.

| Ora simulata | Cosa è successo | Cosa ha ricevuto la Zebra finta | In pausa | Cartone n. → etichetta messa |
|---|---|---|---|---|
| 08:00:02 | Avvio di PROVA-A (IDENT. 1/A, stampa automatica) |  | no |  |
| 08:00:03 |  | etichetta PROVA-A lotto 261214 IDENT. 1/A | no |  |
| 08:00:03 | Zebra finta: stampa PROVA-A lotto 261214 IDENT. 1/A |  | no |  |
| 08:00:04.2 |  |  | no | 1 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A |
| 08:00:04.5 |  |  | no | 2 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:04.7 |  |  | no | 3 (PROVA-A) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:05.7 | «Ultima etichetta» toccata e confermata: richiesta registrata |  | no |  |
| 08:00:06.7 |  | `~PP` | sì |  |
| 08:00:06.7 | Zebra finta: in pausa (`~PP`); SERVICE REQUIRED attivo, solo registrato (N4) |  | sì |  |
| 08:00:06.7 | Ponte: «Ultima etichetta» in-pausa |  | sì |  |
| 08:00:07.7 | Zebra finta: spenta e riaccesa: niente pausa, niente formati tenuti, niente memoria della ristampa (N8) |  | no |  |
| 08:00:07.9 |  |  | no | 4 (vuoto) → nessuna |
| 08:00:08.2 |  |  | no | 5 (vuoto) → nessuna |
| 08:00:09.2 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:10.9 | Lavorazione di PROVA-A chiusa dal ponte: 5 cartoni contati dalle fotocellule |  | no |  |
| 08:00:10.9 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:11.9 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | no |  |
| 08:00:11.9 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:11.9 |  | `~PS` | no |  |
| 08:00:11.9 | Zebra finta: `~PS` con la Zebra non in pausa: nessun effetto |  | no |  |
| 08:00:11.9 | Ponte: «Ultima etichetta» ripresa |  | no |  |
| 08:00:13.1 |  |  | no | 6 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:13.4 |  |  | no | 7 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:13.6 |  |  | no | 8 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |

</details>

<details>
<summary>C12: conteggio identico con e senza la funzione (stessi cartoni simulati, stessi numeri nel gestionale): passata</summary>

**Catena 1 di 2**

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
| 08:00:18 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:19.7 | Lavorazione di PROVA-B chiusa dal ponte: 5 cartoni contati dalle fotocellule |  | no |  |

**Catena 2 di 2**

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
| 08:00:07.4 | Pagina Linea (lavorazione di PROVA-A, ultimo cartone etichettato): nessun avviso |  | no |  |
| 08:00:07.4 | «Ultima etichetta» rifiutata dal gestionale (label-stop-unavailable) |  | no |  |
| 08:00:07.4 | Pagina Linea (subito dopo il tocco): nessun avviso |  | no |  |
| 08:00:09.4 | Pagina Linea (lavorazione di PROVA-A dopo la lettura del ponte): nessun avviso |  | no |  |
| 08:00:09.6 |  |  | no | 11 (vuoto) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:09.9 |  |  | no | 12 (vuoto) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:10.1 |  |  | no | 13 (vuoto) → PROVA-A lotto 261214 IDENT. 1/A (ristampa) |
| 08:00:11.1 | Pagina Linea (dopo i cartoni vuoti): nessun avviso |  | no |  |
| 08:00:11.1 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:12.8 | Lavorazione di PROVA-A chiusa dal ponte: 13 cartoni contati dalle fotocellule |  | no |  |
| 08:00:13.8 | Pagina Linea (schermata di avvio): nessun avviso |  | no |  |
| 08:00:13.8 | Avvio di PROVA-B (IDENT. 2/B, stampa automatica) |  | no |  |
| 08:00:14.8 |  | etichetta PROVA-B lotto 261214 IDENT. 2/B | no |  |
| 08:00:14.8 | Zebra finta: stampa PROVA-B lotto 261214 IDENT. 2/B |  | no |  |
| 08:00:15.8 | Pagina Linea (lavorazione di PROVA-B): nessun avviso |  | no |  |
| 08:00:16 |  |  | no | 14 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B |
| 08:00:16.3 |  |  | no | 15 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:16.5 |  |  | no | 16 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:16.8 |  |  | no | 17 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:17 |  |  | no | 18 (PROVA-B) → PROVA-B lotto 261214 IDENT. 2/B (ristampa) |
| 08:00:18 | Pagina Linea (lavorazione di PROVA-B dopo i suoi cartoni): nessun avviso |  | no |  |
| 08:00:18 | CHIUDI premuto (pulsante del LOGO! simulato) |  | no |  |
| 08:00:19.7 | Lavorazione di PROVA-B chiusa dal ponte: 5 cartoni contati dalle fotocellule |  | no |  |

</details>
