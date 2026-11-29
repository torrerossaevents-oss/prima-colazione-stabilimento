# Funzioni per seguire un'etichetta nella coda di Windows dopo l'invio (usate da stampa-raw.ps1).
# Separate perche' si provano senza stampante: bridge\tests\stampa-raw-coda.tests.ps1, con Get-PrintJob e
# Remove-PrintJob finti. Nessuna funzione qui stampa o cambia impostazioni: leggono la coda e tolgono solo il lavoro indicato.
#
# Regole (revisione del PC reparto, 28/11/2026):
# - "uscita" solo se il lavoro sparisce dalla coda senza stati di errore visti e senza letture non riuscite;
# - dopo una rimozione si rilegge la coda: "tolta" solo se il lavoro non c'e' piu';
# - ogni esito non certo lo dice, con gli stati visti, perche' il ponte non lo tratti come stampato o come tolto.
# Elenco degli stati di errore provvisorio: si conferma alla prova finale (E5) con gli stati di una stampa buona.
# Oggi (codice invariato): Deleting e' fra gli stati di errore, Deleted no; un lavoro sparito senza stati di errore visti,
# anche mai visto ("stati: nessuno") o con Deleted senza Printed o Complete, risulta "uscita".
# Regola degli stati, da decidere con Teo dopo i passi 5b e 6 di E5 e non ancora nel ponte: esito incerto per un lavoro mai
# visto ("stati: nessuno") e per Deleting o Deleted senza Printed o Complete; un lavoro con soli stati normali (per esempio
# "Spooling | Printing") e poi sparito resta "uscita", salvo che le misure del passo 6 dicano altro.
# Si scrive con una PR e una versione nuova del ponte, prima del passo 8 (docs/ETICHETTE-ZEBRA.md).

$StatiErroreCoda = 'Error|Offline|PaperOut|PaperJam|UserIntervention|Blocked|Deleting|Paused|Restart'
$StatiStampato = 'Printed|Complete'
# Separatore degli stati visti: JobStatus di Windows unisce gia' i suoi flag con ", ", quindi qui si usa " | ".
$SeparatoreStati = ' | '

# Il ponte legge solo l'ultima riga della risposta: gli a capo di un messaggio (per esempio un'eccezione di Windows su piu'
# righe) diventano uno spazio, e gli spazi in testa e in coda si tolgono. Usata nel catch di stampa-raw.ps1.
function ConvertTo-RigaUnica([string]$Testo) {
  return ($Testo -replace '\s*[\r\n]+\s*', ' ').Trim()
}

# Causa di un errore per il ponte (dal ponte 1.4.6): l'eccezione interna, se c'e' (per Send PowerShell aggiunge davanti
# "Eccezione durante la chiamata di "Send" con "3" argomento/i"), altrimenti il messaggio; sempre su una riga sola.
function Get-CausaEccezione($Eccezione) {
  $e = $Eccezione
  if ($e -and $e.InnerException -and [string]$e.InnerException.Message) { $e = $e.InnerException }
  return ConvertTo-RigaUnica ([string]$e.Message)
}

# Testo con la causa in fondo, tra parentesi (dal ponte 1.4.6): la causa si accorcia perche' tutto resti entro $Massimo
# caratteri (il ponte ne tiene 200). Se basta il testo a superarli si taglia il testo: le parti da non perdere stanno
# prima del nome della coda.
function Join-Causa([string]$Testo, [string]$Causa, [int]$Massimo = 200) {
  $spazio = $Massimo - $Testo.Length - 3
  if ($spazio -lt 1) {
    if ($Testo.Length -gt $Massimo) { return $Testo.Substring(0, $Massimo) }
    return $Testo
  }
  if ($Causa.Length -gt $spazio) { $Causa = $Causa.Substring(0, $spazio) }
  return ("{0} ({1})" -f $Testo, $Causa)
}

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

# Dopo un annullamento (AbortPrinter) il lavoro deve sparire dalla coda: si rilegge per quell'Id fino a ConfermaSecondi.
# Esito: sparito | presente | non-leggibile
function Wait-SparizioneLavoro {
  param([int]$JobId, [int]$ConfermaSecondi = 5, [scriptblock]$Leggi, [scriptblock]$Ora, [scriptblock]$Pausa)
  $t0 = [double](& $Ora)
  $letto = $false
  while ($true) {
    try {
      $j = @(& $Leggi) | Where-Object { $_.Id -eq $JobId } | Select-Object -First 1
      $letto = $true
      if (-not $j) { return 'sparito' }
    } catch { }
    if ((([double](& $Ora)) - $t0) -ge ($ConfermaSecondi * 1000)) { break }
    & $Pausa
  }
  if ($letto) { return 'presente' }
  return 'non-leggibile'
}

# Controllo di stato della coda (azione Stato di stampa-raw.ps1): ritorna la riga di risposta per il ponte.
# Senza -SoloLettura (ponte in automatica): i lavori del ponte (nome del documento) rimasti in coda oltre AttesaSecondi + 10 s
# si tolgono con Remove-LavoriPonte; altrimenti uscirebbero alla riaccensione della Zebra, in ritardo. Mai gli altri lavori.
# Con -SoloLettura (ponte in anteprima, dal ponte 1.4.4): la coda si legge e basta, nessun lavoro viene tolto;
# un lavoro fermo si toglie a mano con Annulla dalla coda di Windows.
# Risposte: PRONTA | NON PRONTA: ...; lavori del ponte N (CODA BLOCCATA, ESITO INCERTO, tolte dalla coda N, stato ...)
function Get-StatoCoda {
  param(
    [string]$Documento, [string]$StatoStampante, [int]$AttesaSecondi, [datetime]$Adesso, [switch]$SoloLettura, [int]$ConfermaSecondi = 5,
    [scriptblock]$Leggi, [scriptblock]$Togli, [scriptblock]$Ora, [scriptblock]$Pausa
  )
  $limite = $Adesso.AddSeconds(-($AttesaSecondi + 10))
  $tutti = @(& $Leggi)
  $tolte = 0; $rimaste = 0; $incerte = 0
  if (-not $SoloLettura) {
    $vecchi = @($tutti | Where-Object { $_.DocumentName -eq $Documento -and $_.SubmittedTime -lt $limite -and -not (([string]$_.JobStatus) -match $StatiStampato) })
    if ($vecchi.Count -gt 0) {
      $esitoPulizia = Remove-LavoriPonte -Vecchi $vecchi -ConfermaSecondi $ConfermaSecondi -Leggi $Leggi -Togli $Togli -Ora $Ora -Pausa $Pausa
      $tolte = $esitoPulizia.Tolte; $rimaste = $esitoPulizia.Rimaste; $incerte = $esitoPulizia.Incerte
      $tutti = @(& $Leggi)
    }
  }
  # I lavori gia' stampati e conservati da Windows ("Mantieni i documenti stampati") non contano come in attesa.
  $attesa = @($tutti | Where-Object { -not (([string]$_.JobStatus) -match $StatiStampato) })
  $ponte = @($attesa | Where-Object { $_.DocumentName -eq $Documento }).Count
  if ($rimaste -gt 0) { return ("NON PRONTA: CODA BLOCCATA: {0} etichette del ponte ancora in coda dopo la rimozione: toglierle a mano, Zebra spenta finche' c'e' un lavoro del ponte; lavori del ponte {1}" -f $rimaste, $ponte) }
  if ($incerte -gt 0) { return ("NON PRONTA: ESITO INCERTO: {0} etichette del ponte sparite dalla coda senza conferma della rimozione: forse stampate in ritardo, guardare l'applicatore; lavori del ponte {1}" -f $incerte, $ponte) }
  if ($tolte -gt 0) { return ("NON PRONTA: tolte dalla coda {0} etichette del ponte rimaste da un invio interrotto, non stampate; lavori del ponte {1}" -f $tolte, $ponte) }
  if (($StatoStampante -eq 'Normal' -or $StatoStampante -eq '0') -and $attesa.Count -eq 0) { return 'PRONTA' }
  return ("NON PRONTA: stato {0}, lavori in coda {1}, lavori del ponte {2}" -f $StatoStampante, $attesa.Count, $ponte)
}
