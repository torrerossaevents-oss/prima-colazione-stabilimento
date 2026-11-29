@echo off
setlocal
rem Cambia SOLO il blocco dell'etichettatrice in bridge\ponte.local.json (copia del file prima, controllo, scrittura senza BOM).
rem Uso: IMPOSTA-ETICHETTATRICE.cmd anteprima   (oppure spenta, automatica). Cartella e coda si chiedono se mancano.
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
set "modo=%~1"
if "%modo%"=="" set /p "modo=Modo (spenta, anteprima, automatica): "
rem Virgolette tolte anche dal modo: con una virgoletta sola la riga seguente non si potrebbe leggere.
if not defined modo goto :modo_fatto
set "modo=%modo:"=%"
rem Solo virgolette: il modo ora e' vuoto e la riga degli spazi non si potrebbe scrivere.
if not defined modo goto :modo_fatto
set "modo=%modo: =%"
:modo_fatto
rem Modo vuoto (solo Invio, soli spazi, solo virgolette): niente cambia.
if not defined modo (
  echo NON MODIFICATO: indicare il modo: spenta, anteprima oppure automatica.
  goto :end
)
if /I "%modo%"=="spenta" (
  node "bridge\imposta-etichettatrice.mjs" --modo spenta
  goto :end
)
rem Modo scritto male (per esempio automatik): niente cambia e non si chiedono cartella e coda.
if /I "%modo%"=="anteprima" set "modo=anteprima"
if /I "%modo%"=="automatica" set "modo=automatica"
if not "%modo%"=="anteprima" if not "%modo%"=="automatica" (
  echo NON MODIFICATO: modo non valido: indicare spenta, anteprima oppure automatica.
  goto :end
)
set "cartella="
set "coda="
set /p "cartella=Cartella dei modelli .zpl (Invio = quella di prima): "
set /p "coda=Coda di Windows (Invio = quella di prima): "
rem Virgolette tolte; tutte le barre finali tolte (con \" Windows unirebbe la cartella alla coda).
rem Con una variabile vuota %var:~-1% non si puo' scrivere nemmeno dentro un if: si salta con goto.
if not defined cartella goto :cartella_fatta
set "cartella=%cartella:"=%"
:cartella_barra
if not defined cartella goto :cartella_fatta
if not "%cartella:~-1%"=="\" if not "%cartella:~-1%"=="/" goto :cartella_fatta
set "cartella=%cartella:~0,-1%"
goto :cartella_barra
:cartella_fatta
if not defined coda goto :coda_fatta
set "coda=%coda:"=%"
rem Una risposta di soli spazi vale come Invio (resta la coda di prima); gli spazi dentro il nome restano.
if not defined coda goto :coda_fatta
if "%coda: =%"=="" set "coda="
:coda_fatta
set "args=--modo %modo%"
if defined cartella set args=%args% --cartella "%cartella%"
if defined coda set args=%args% --coda "%coda%"
node "bridge\imposta-etichettatrice.mjs" %args%
:end
echo.
pause
popd
exit /b 0
