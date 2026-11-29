@echo off
setlocal
rem Cambia SOLO il blocco dell'etichettatrice in bridge\ponte.local.json (copia del file prima, controllo, scrittura senza BOM).
rem Uso: IMPOSTA-ETICHETTATRICE.cmd anteprima   (oppure spenta, automatica). Cartella e coda si chiedono se mancano.
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
set "modo=%~1"
if "%modo%"=="" set /p "modo=Modo (spenta, anteprima, automatica): "
if /I "%modo%"=="spenta" (
  node "bridge\imposta-etichettatrice.mjs" --modo spenta
  goto :end
)
set "cartella="
set "coda="
set /p "cartella=Cartella dei modelli .zpl (Invio = quella di prima): "
set /p "coda=Coda di Windows (Invio = quella di prima): "
rem Virgolette tolte; barra finale tolta (con \" Windows unirebbe la cartella alla coda).
rem Con una variabile vuota %var:~-1% non si puo' scrivere nemmeno dentro un if: si salta con goto.
if not defined cartella goto :cartella_fatta
set "cartella=%cartella:"=%"
if not defined cartella goto :cartella_fatta
if "%cartella:~-1%"=="\" set "cartella=%cartella:~0,-1%"
if not defined cartella goto :cartella_fatta
if "%cartella:~-1%"=="/" set "cartella=%cartella:~0,-1%"
:cartella_fatta
if not defined coda goto :coda_fatta
set "coda=%coda:"=%"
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
