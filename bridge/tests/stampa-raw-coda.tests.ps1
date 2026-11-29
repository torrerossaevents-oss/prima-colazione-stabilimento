# Prove delle funzioni della coda (stampa-raw-coda.ps1) con Get-PrintJob e Remove-PrintJob FINTI: nessuna stampante,
# nessun lavoro vero, nessuna impostazione toccata. Su Windows PowerShell 5.1, dalla cartella del ponte:
#   powershell -NoProfile -ExecutionPolicy Bypass -File bridge\tests\stampa-raw-coda.tests.ps1
# Esce con 0 se tutte le prove passano, 1 altrimenti.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\stampa-raw-coda.ps1')

$script:falliti = 0
function Check([string]$Nome, $Atteso, $Ottenuto) {
  if ("$Atteso" -eq "$Ottenuto") { Write-Output ("ok   - {0}" -f $Nome) }
  else { $script:falliti++; Write-Output ("NO   - {0}: atteso '{1}', ottenuto '{2}'" -f $Nome, $Atteso, $Ottenuto) }
}

# Orologio finto: ogni pausa fa passare 500 ms. La coda finta risponde secondo un blocco che riceve lo stato dello scenario.
# Stato in variabili dello script (niente GetNewClosure: i blocchi vedono le funzioni e le variabili dello script).
function New-Scenario([scriptblock]$Coda, [scriptblock]$Rimozione) {
  $script:S = [pscustomobject]@{ Ms = 0.0; Tolto = $false; Letture = 0 }
  $script:CodaFinta = $Coda; $script:RimozioneFinta = $Rimozione
  return [pscustomobject]@{ Stato = $script:S }
}
$OraFinta = { $script:S.Ms }
$PausaFinta = { $script:S.Ms += 500 }
$LeggiFinta = { $script:S.Letture++; & $script:CodaFinta $script:S }
$TogliFinta = { param($id) & $script:RimozioneFinta $script:S $id }
function Job([int]$Id, [string]$Stato) { [pscustomobject]@{ Id = $Id; JobStatus = $Stato; DocumentName = 'Prima Colazione - etichetta' } }
function Run($sc, [int]$Attesa = 15) { Wait-UscitaLavoro -JobId 7 -AttesaSecondi $Attesa -ConfermaSecondi 5 -Leggi $LeggiFinta -Togli $TogliFinta -Ora $OraFinta -Pausa $PausaFinta }

# 1. Sparito subito, senza stati: uscita.
$sc = New-Scenario { param($st) if ($st.Ms -lt 1000) { Job 7 'Spooling' } } { param($st, $id) $st.Tolto = $true }
$r = Run $sc
Check 'sparito subito: uscita' 'uscita' $r.Esito
Check 'sparito subito: nessuna rimozione' $false $sc.Stato.Tolto

# 2. Deleting per 3 s, poi sparito: incerto (Deleting e' nell'elenco provvisorio degli stati di errore).
$sc = New-Scenario { param($st) if ($st.Ms -le 3000) { Job 7 'Deleting' } } { param($st, $id) $st.Tolto = $true }
$r = Run $sc
Check 'Deleting 3 s poi sparito: incerto' 'incerto' $r.Esito
Check 'Deleting 3 s: stati riportati' 'Deleting' $r.Stati

# 3. Error visto e poi sparito: incerto, non uscita.
$sc = New-Scenario { param($st) if ($st.Ms -le 1000) { Job 7 'Error, Printing' } } { param($st, $id) }
Check 'Error poi sparito: incerto' 'incerto' (Run $sc).Esito

# 4. Resta in coda oltre la scadenza, rimozione riuscita e confermata: tolta.
$sc = New-Scenario { param($st) if (-not $st.Tolto) { Job 7 'Spooling' } } { param($st, $id) $st.Tolto = $true }
$r = Run $sc
Check 'oltre la scadenza, tolta e sparita: tolta' 'tolta' $r.Esito
Check 'oltre la scadenza: attesa di 15 s' 15 $r.Secondi

# 5. Deleting oltre la scadenza, anche dopo la rimozione: non confermata.
$sc = New-Scenario { param($st) Job 7 'Deleting' } { param($st, $id) $st.Tolto = $true }
$r = Run $sc
Check 'Deleting oltre la scadenza: non confermata' 'non-confermata' $r.Esito
Check 'non confermata: ultimo stato' 'Deleting' $r.Ultimo

# 6. Rimozione fallita e lavoro ancora in coda: non tolta.
$sc = New-Scenario { param($st) Job 7 'Spooling' } { param($st, $id) throw 'accesso negato' }
Check 'rimozione fallita, Id presente: non tolta' 'non-tolta' (Run $sc).Esito

# 7. Rimozione fallita ma lavoro sparito subito dopo: uscita in ritardo (esito incerto).
$sc = New-Scenario { param($st) if ($st.Ms -lt 15500) { Job 7 'Spooling' } } { param($st, $id) throw 'gia in invio' }
Check 'rimozione fallita, Id sparito: uscita-tardi' 'uscita-tardi' (Run $sc).Esito

# 8. Una lettura non riuscita, poi sparito: incerto (non uscita sicura).
$sc = New-Scenario { param($st) if ($st.Letture -eq 1) { throw 'spooler occupato' }; if ($st.Ms -lt 2000) { Job 7 'Spooling' } } { param($st, $id) }
$r = Run $sc
Check 'una lettura fallita poi sparito: incerto' 'incerto' $r.Esito
Check 'lettura fallita riportata' 'lettura non riuscita | Spooling' $r.Stati

# 9. Coda sempre illeggibile: si prova a togliere, poi non leggibile.
$sc = New-Scenario { param($st) throw 'spooler fermo' } { param($st, $id) $st.Tolto = $true }
Check 'coda illeggibile: non-leggibile' 'non-leggibile' (Run $sc).Esito

# 10. Lavoro conservato da Windows come stampato: uscita.
$sc = New-Scenario { param($st) if ($st.Ms -ge 1000) { Job 7 'Printed, Retained' } else { Job 7 'Printing' } } { param($st, $id) $st.Tolto = $true }
$r = Run $sc
Check 'stampato e conservato: uscita' 'uscita' $r.Esito
Check 'stampato e conservato: nessuna rimozione' $false $sc.Stato.Tolto

# 10b. Stato di Windows con piu' flag ("Deleting, Printing"): resta un solo stato visto, separato dagli altri da " | ".
$sc = New-Scenario { param($st) if ($st.Ms -le 1000) { Job 7 'Deleting, Printing' } elseif ($st.Ms -le 1500) { Job 7 'Deleted' } } { param($st, $id) }
$r = Run $sc
Check 'Deleting, Printing poi Deleted: incerto' 'incerto' $r.Esito
Check 'stati con virgola tenuti interi' 'Deleting, Printing | Deleted' $r.Stati

# 10c. Lettura fallita durante l'attesa, poi rimozione riuscita e lavoro sparito: tolta ma incerta.
$sc = New-Scenario { param($st) if ($st.Letture -eq 2) { throw 'spooler occupato' }; if (-not $st.Tolto) { Job 7 'Spooling' } } { param($st, $id) $st.Tolto = $true }
Check 'lettura fallita, poi tolta: tolta-incerta' 'tolta-incerta' (Run $sc).Esito

# 11. Rimozione dei lavori del ponte rimasti: conta solo quelli spariti davvero.
$sc = New-Scenario { param($st) @(3, 4) | Where-Object { -not ($st.Tolto -and $_ -eq 3) } | ForEach-Object { Job $_ 'Spooling' } } { param($st, $id) if ($id -eq 3) { $st.Tolto = $true } else { throw 'bloccato' } }
$r = Remove-LavoriPonte -Vecchi @((Job 3 'Spooling'), (Job 4 'Spooling')) -Leggi $LeggiFinta -Togli $TogliFinta -Ora $OraFinta -Pausa $PausaFinta
Check 'pulizia: tolta una' 1 $r.Tolte
Check 'pulizia: rimasta una' 1 $r.Rimaste
Check 'pulizia: nessuna incerta' 0 $r.Incerte

# 12. Rimozione fallita ma lavoro sparito: incerta (forse stampata in ritardo), non tolta.
$sc = New-Scenario { param($st) if ($st.Ms -lt 500) { Job 5 'Spooling' } } { param($st, $id) throw 'gia in invio' }
$r = Remove-LavoriPonte -Vecchi @((Job 5 'Spooling')) -Leggi $LeggiFinta -Togli $TogliFinta -Ora $OraFinta -Pausa $PausaFinta
Check 'pulizia: rimozione fallita, sparito: incerta' '0 1 0' ("{0} {1} {2}" -f $r.Tolte, $r.Incerte, $r.Rimaste)

# --- Controllo di stato (Get-StatoCoda, dal ponte 1.4.4) ---
# Lavori con l'ora di invio (SubmittedTime): uno del ponte vecchio di 60 s e uno di un altro programma, mai da togliere.
$script:Adesso = [datetime]'2026-11-29 09:00:00'
$script:Quando = $script:Adesso.AddSeconds(-60)
$script:AltriTolti = 0
function JobT([int]$Id, [string]$Stato, [string]$Doc = 'Prima Colazione - etichetta') { [pscustomobject]@{ Id = $Id; JobStatus = $Stato; DocumentName = $Doc; SubmittedTime = $script:Quando } }
$CodaVecchia = { param($st) if (-not $st.Tolto) { JobT 3 'Spooling' }; JobT 4 'Spooling' 'Altro documento' }
$TogliSolo3 = { param($st, $id) if ($id -eq 3) { $st.Tolto = $true } else { $script:AltriTolti++; throw 'lavoro di un altro programma' } }
function Stato($sc, [switch]$SoloLettura, [string]$Stampante = 'Normal') { Get-StatoCoda -Documento 'Prima Colazione - etichetta' -StatoStampante $Stampante -AttesaSecondi 15 -Adesso $script:Adesso -SoloLettura:$SoloLettura -ConfermaSecondi 5 -Leggi $LeggiFinta -Togli $TogliFinta -Ora $OraFinta -Pausa $PausaFinta }

# 13. Sola lettura (anteprima): il lavoro del ponte rimasto NON si toglie, la risposta dice quanti ce ne sono.
$sc = New-Scenario $CodaVecchia $TogliSolo3
$r = Stato $sc -SoloLettura
Check 'sola lettura: lavoro del ponte non tolto' $false $sc.Stato.Tolto
Check 'sola lettura: risposta con i lavori del ponte' 'NON PRONTA: stato Normal, lavori in coda 2, lavori del ponte 1' $r

# 14. Stesso caso senza sola lettura (automatica): tolto solo il lavoro del ponte, mai l'altro.
$sc = New-Scenario $CodaVecchia $TogliSolo3
$r = Stato $sc
Check 'automatica: lavoro del ponte tolto' $true $sc.Stato.Tolto
Check 'automatica: lavoro di un altro programma mai toccato' 0 $script:AltriTolti
Check 'automatica: risposta tolte dalla coda' 'NON PRONTA: tolte dalla coda 1 etichette del ponte rimaste da un invio interrotto, non stampate; lavori del ponte 0' $r

# 15. Coda vuota e stampante Normal: PRONTA in tutti e due i modi; stampante non Normal: NON PRONTA.
$sc = New-Scenario { param($st) } { param($st, $id) $st.Tolto = $true }
Check 'coda vuota: PRONTA' 'PRONTA' (Stato $sc)
Check 'coda vuota, sola lettura: PRONTA' 'PRONTA' (Stato $sc -SoloLettura)
Check 'stampante Offline: NON PRONTA' 'NON PRONTA: stato Offline, lavori in coda 0, lavori del ponte 0' (Stato $sc -Stampante 'Offline')
Check 'coda vuota: nessuna rimozione' $false $sc.Stato.Tolto

# 16. Lavoro del ponte gia' stampato e conservato da Windows: non conta e non si toglie.
$sc = New-Scenario { param($st) JobT 3 'Printed, Retained' } { param($st, $id) $st.Tolto = $true }
Check 'stampato e conservato: PRONTA' 'PRONTA' (Stato $sc)
Check 'stampato e conservato: non tolto' $false $sc.Stato.Tolto

# --- Rilettura dopo un annullamento (Wait-SparizioneLavoro, dal ponte 1.4.4) ---
function Sparizione($sc) { Wait-SparizioneLavoro -JobId 7 -ConfermaSecondi 5 -Leggi $LeggiFinta -Ora $OraFinta -Pausa $PausaFinta }
# 17. Il lavoro sparisce dopo 1 s: sparito.
$sc = New-Scenario { param($st) if ($st.Ms -lt 1000) { Job 7 'Deleting' } } { param($st, $id) }
Check 'annullato, poi sparito: sparito' 'sparito' (Sparizione $sc)
# 18. Il lavoro resta: presente (dopo 5 s).
$sc = New-Scenario { param($st) Job 7 'Deleting' } { param($st, $id) }
Check 'annullato ma ancora in coda: presente' 'presente' (Sparizione $sc)
Check 'annullato ma ancora in coda: atteso 5 s' 5000 $sc.Stato.Ms
# 19. Coda mai leggibile: non-leggibile (mai "sparito").
$sc = New-Scenario { param($st) throw 'spooler fermo' } { param($st, $id) }
Check 'coda illeggibile dopo l annullamento: non-leggibile' 'non-leggibile' (Sparizione $sc)

# --- Riga unica per il ponte (ConvertTo-RigaUnica, catch di stampa-raw.ps1, dal ponte 1.4.5) ---
# 20. Un messaggio su piu' righe (per esempio un'eccezione di Send) diventa una riga sola, con uno spazio per ogni a capo.
Check 'a capo diventano spazi' 'Eccezione: riga uno riga due' (ConvertTo-RigaUnica "Eccezione:`r`n  riga uno`nriga due`r`n")
# 21. Una riga sola resta com'e', senza gli spazi in testa e in coda.
Check 'riga sola invariata' 'RIFIUTATA: niente' (ConvertTo-RigaUnica '  RIFIUTATA: niente  ')

# --- Causa e lunghezza delle risposte (Get-CausaEccezione e Join-Causa, catch di stampa-raw.ps1, dal ponte 1.4.6) ---
# 22. Eccezione con una interna (come quella di Send passata da PowerShell): vale l'interna, su una riga sola.
$interna = New-Object System.Exception ("Inviati 512 byte su 900:`r`nlavoro annullato.")
Check 'causa dall eccezione interna' 'Inviati 512 byte su 900: lavoro annullato.' (Get-CausaEccezione (New-Object System.Exception ('Eccezione durante la chiamata di "Send"', $interna)))
# 23. Senza eccezione interna: il messaggio.
Check 'causa senza eccezione interna' 'Stampante non pronta' (Get-CausaEccezione (New-Object System.Exception ('Stampante non pronta')))
# 24. Causa lunga: accorciata, totale 200 caratteri, testo intero.
$lunga = Join-Causa ('T' * 150) ('C' * 100)
Check 'causa accorciata: 200 caratteri' 200 $lunga.Length
Check 'causa accorciata: testo intero' (('T' * 150) + ' (') $lunga.Substring(0, 152)
# 25. Causa corta: intera, tra parentesi.
Check 'causa corta intera' 'testo (causa)' (Join-Causa 'testo' 'causa')
# 26. Testo gia' oltre i 200 caratteri: tagliato a 200, senza causa.
Check 'testo lungo tagliato' 200 (Join-Causa ('T' * 230) 'causa').Length

if ($script:falliti -gt 0) { Write-Output ("PROVE NON SUPERATE: {0}" -f $script:falliti); exit 1 }
Write-Output 'PROVE DELLA CODA SUPERATE'
exit 0
