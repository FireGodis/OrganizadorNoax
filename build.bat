@echo off
rem Gera o executavel (PyInstaller) e o instalador (Inno Setup 6).
cd /d "%~dp0"
rem App do celular (APK) - vai junto do programa em web\celular.apk
powershell -NoProfile -ExecutionPolicy Bypass -File android\build_apk.ps1 || exit /b 1
python -m PyInstaller --noconfirm --clean --windowed --name OrganizadorNoax ^
  --icon recursos\icone.ico --add-data "web;web" --distpath dist --workpath build app.py || exit /b 1
python -m PyInstaller --noconfirm --windowed --onefile --name OrganizadorNoax-Portatil ^
  --icon recursos\icone.ico --add-data "web;web" --distpath dist --workpath build app.py || exit /b 1
"C:\Program Files (x86)\Inno Setup 6\ISCC.exe" instalador.iss || exit /b 1
echo.
echo Pronto! Arquivos em dist\
