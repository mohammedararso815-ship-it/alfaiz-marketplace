@echo off
title ALFAIZ Mock Checkout Launcher
cd /d "%~dp0"

echo Starting ALFAIZ server...
start "ALFAIZ Server" cmd /k "node server\server.js"

:: Wait 2 seconds for the server to bind to port 5000
timeout /t 2 /nobreak >nul

echo Opening mock-checkout.html in your browser...
start http://localhost:5000/mock-checkout.html