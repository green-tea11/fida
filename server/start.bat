@echo off
rem Запуск сервера Fida. Настройки - в файле .env (см. .env.example).
cd /d "%~dp0"
if not exist .env copy .env.example .env >nul
if not exist node_modules call npm install
rem Доступ из интернета (по желанию): в отдельном окне выполните
rem ngrok http 8787
call npm start
