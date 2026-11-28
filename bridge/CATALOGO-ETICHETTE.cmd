@echo off
setlocal
rem Controllo a secco dei modelli ZPL e catalogo da importare nel gestionale. Non stampa.
pushd "%~dp0.." || goto :end
call "%~dp0_verifica-node.cmd" || goto :end
set "cartella=%~1"
if "%cartella%"=="" set /p "cartella=Cartella dei modelli ZPL (es. C:\Users\Ufficio\ZPL-etichette): "
node "bridge\catalogo-etichette.mjs" "%cartella%"
:end
echo.
pause
popd
exit /b 0
