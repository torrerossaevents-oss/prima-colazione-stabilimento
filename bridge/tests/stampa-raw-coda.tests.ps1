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

if ($script:falliti -gt 0) { Write-Output ("PROVE NON SUPERATE: {0}" -f $script:falliti); exit 1 }
Write-Output 'PROVE DELLA CODA SUPERATE'
exit 0
