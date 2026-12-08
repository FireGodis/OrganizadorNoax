@echo off
rem Inicia o Organizador de Vendas a partir do codigo-fonte (precisa do Python 3 instalado).
cd /d "%~dp0"
start "" pythonw app.py || python app.py
