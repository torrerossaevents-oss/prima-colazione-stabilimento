# Funzioni per seguire un'etichetta nella coda di Windows dopo l'invio (usate da stampa-raw.ps1).
# Separate perche' si provano senza stampante: bridge\tests\stampa-raw-coda.tests.ps1, con Get-PrintJob e
# Remove-PrintJob finti. Nessuna funzione qui stampa o cambia impostazioni: leggono la coda e tolgono solo il lavoro indicato.
#
# Regole (revisione del PC reparto, 28/11/2026):
# - "uscita" solo se il lavoro sparisce dalla coda senza stati di errore visti e senza letture non riuscite;
# - dopo una rimozione si rilegge la coda: "tolta" solo se il lavoro non c'e' piu';
# - ogni esito non certo lo dice, con gli stati visti, perche' il ponte non lo tratti come stampato o come tolto.
# Elenco degli stati di errore provvisorio: si conferma alla prova finale (E5) con gli stati di una stampa buona.

$StatiErroreCoda = 'Error|Offline|PaperOut|PaperJam|UserIntervention|Blocked|Deleting|Paused|Restart'
$StatiStampato = 'Printed|Complete'
# Separatore degli stati visti: JobStatus di Windows unisce gia' i suoi flag con ", ", quindi qui si usa " | ".
$SeparatoreStati = ' | '

function Add-StatoVisto([System.Collections.Generic.List[string]]$Elenco, [string]$Stato) {
  if ($Stato -and -not $Elenco.Contains($Stato)) { $Elenco.Add($Stato) }
}

# Attenzione: in PowerShell i nomi delle variabili non distinguono maiuscole e minuscole ($ora e' $Ora).
# Le funzioni ricevono come blocchi lettura e rimozione della coda, orologio in millisecondi e pausa: niente GetNewClosure,
# i blocchi del chiamante vedono le sue variabili.
# Esito: uscita | incerto | tolta | tolta-incerta | non-confermata | non-tolta | uscita-tardi | non-leggibile
function Wait-UscitaLavoro {
  param(
    [int]$JobId, [int]$AttesaSecondi, [int]$ConfermaSecondi = 5,
    [scriptblock]$Leggi, [scriptblock]$Togli, [scriptblock]$Ora, [scriptblock]$Pausa
  )
  $stati = New-Object 'System.Collections.Generic.List[string]'
  $letturaFallita = $false
  $presente = $true
  $t0 = [double](& $Ora)
  while ($true) {
    & $Pausa
    $letto = $true
    $job = $null
    try { $job = @(& $Leggi) | Where-Object { $_.Id -eq $JobId } | Select-Object -First 1 }
    catch { $letto = $false; $letturaFallita = $true; Add-StatoVisto $stati 'lettura non riuscita' }
    if ($letto) {
      if ($job) {
        $s = [string]$job.JobStatus
        Add-StatoVisto $stati $s
        if ($s -match $StatiStampato) { $presente = $false }
      } else { $presente = $false }
      if (-not $presente) { break }
    }
    if ((([double](& $Ora)) - $t0) -ge ($AttesaSecondi * 1000)) { break }
  }
  $secondi = [math]::Round(((([double](& $Ora)) - $t0) / 1000), 1)
  if (-not $presente) {
    $errori = @($stati | Where-Object { $_ -match $StatiErroreCoda -or $_ -eq 'lettura non riuscita' })
    $esito = if ($errori.Count -eq 0) { 'uscita' } else { 'incerto' }
    return [pscustomobject]@{ Esito = $esito; Secondi = $secondi; Stati = ($stati -join $SeparatoreStati) }
  }
  # Ancora in coda (o coda non leggibile) alla scadenza: si toglie e si controlla che sia davvero sparito.
  $tolto = $true
  try { & $Togli $JobId } catch { $tolto = $false }
  $t1 = [double](& $Ora)
  $sparito = $false
  $lettoDopo = $false
  $ultimo = ''
  while ($true) {
    try {
      $j = @(& $Leggi) | Where-Object { $_.Id -eq $JobId } | Select-Object -First 1
      $lettoDopo = $true
      if (-not $j) { $sparito = $true; break }
      $ultimo = [string]$j.JobStatus
      Add-StatoVisto $stati $ultimo
    } catch { Add-StatoVisto $stati 'lettura non riuscita' }
    if ((([double](& $Ora)) - $t1) -ge ($ConfermaSecondi * 1000)) { break }
    & $Pausa
  }
  if (-not $lettoDopo) { $esito = 'non-leggibile' }
  elseif ($sparito -and $tolto -and -not $letturaFallita) { $esito = 'tolta' }
  elseif ($sparito -and $tolto) { $esito = 'tolta-incerta' }
  elseif ($sparito) { $esito = 'uscita-tardi' }
  elseif ($tolto) { $esito = 'non-confermata' }
  else { $esito = 'non-tolta' }
  return [pscustomobject]@{ Esito = $esito; Secondi = $secondi; Stati = ($stati -join $SeparatoreStati); Ultimo = $ultimo }
}

# Lavori del ponte (dal nome del documento) rimasti in coda oltre il limite: si tolgono e si guarda, per ogni Id,
# se la rimozione e' riuscita e se il lavoro e' sparito davvero.
#   Tolte    = rimozione riuscita e lavoro sparito (non stampate)
#   Incerte  = rimozione non riuscita ma lavoro sparito: forse stampate in ritardo
#   Rimaste  = ancora in coda (o coda non leggibile)
function Remove-LavoriPonte {
  param(
    [object[]]$Vecchi, [int]$ConfermaSecondi = 5,
    [scriptblock]$Leggi, [scriptblock]$Togli, [scriptblock]$Ora, [scriptblock]$Pausa
  )
  $ids = @($Vecchi | ForEach-Object { $_.Id })
  $riusciti = @{}
  foreach ($id in $ids) { $riusciti[$id] = $true; try { & $Togli $id } catch { $riusciti[$id] = $false } }
  $t1 = [double](& $Ora)
  $presenti = $ids
  $letto = $false
  while ($true) {
    try {
      $correnti = @(& $Leggi)
      $letto = $true
      $presenti = @($ids | Where-Object { $cercato = $_; @($correnti | Where-Object { $_.Id -eq $cercato }).Count -gt 0 })
      if ($presenti.Count -eq 0) { break }
    } catch { }
    if ((([double](& $Ora)) - $t1) -ge ($ConfermaSecondi * 1000)) { break }
    & $Pausa
  }
  if (-not $letto) { $presenti = $ids }
  $spariti = @($ids | Where-Object { $presenti -notcontains $_ })
  $tolte = @($spariti | Where-Object { $riusciti[$_] }).Count
  return [pscustomobject]@{ Tolte = $tolte; Incerte = ($spariti.Count - $tolte); Rimaste = $presenti.Count }
}
