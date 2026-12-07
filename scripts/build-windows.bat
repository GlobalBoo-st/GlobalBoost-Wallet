@echo off
rem One-click local build of the GlobalBoost desktop app (Windows x64).
rem Needs: Rust (rustup, MSVC toolchain), Visual Studio 2022 Build Tools "Desktop development with C++",
rem        Node.js LTS, 7-Zip. Output and errors go to build-desktop.log next to this project.
setlocal
cd /d "%~dp0.."
set LOG=%~dp0..\build-desktop.log
set CPUZIP=%~1
set SETUP=%~2
if "%CPUZIP%"=="" if exist "..\cpuminer-opt-26.1-windows.zip" set CPUZIP=%~dp0..\..\cpuminer-opt-26.1-windows.zip
if "%SETUP%"=="" if exist "..\globalboost-25.0.0-win64-setup.exe" set SETUP=%~dp0..\..\globalboost-25.0.0-win64-setup.exe
call :main > "%LOG%" 2>&1
set RC=%ERRORLEVEL%
if %RC%==0 (echo BUILD OK. Installer: target\release\bundle\nsis) else (echo BUILD FAILED - see build-desktop.log)
pause
exit /b %RC%

:main
echo [%date% %time%] start
where cargo || (echo ERROR: Rust not installed. https://rustup.rs & exit /b 2)
where npm || (echo ERROR: Node.js not installed. https://nodejs.org & exit /b 2)
cargo --version & node --version
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fetch-vendor.ps1 -CpuminerZip "%CPUZIP%" -SetupExe "%SETUP%" || exit /b 3
call npm install || exit /b 4
pushd crates\gbcore & cargo test || (popd & exit /b 5)
popd
call npx tauri build || exit /b 6
echo [%date% %time%] done
exit /b 0
