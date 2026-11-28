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
set /p "cartella=Cartella dei modelli .zpl (Invio = quella di prima): "
set /p "coda=Coda di Windows (Invio = quella di prima): "
set "args=--modo %modo%"
if not "%cartella%"=="" set args=%args% --cartella "%cartella%"
if not "%coda%"=="" set args=%args% --coda "%coda%"
node "bridge\imposta-etichettatrice.mjs" %args%
:end
echo.
pause
popd
exit /b 0
