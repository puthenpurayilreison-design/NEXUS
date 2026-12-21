@echo off
rem NEXUS on Windows: .\nexus.cmd <job> runs the file "nexus" with Git Bash (it comes with Git for Windows).
rem Not the bash.exe of System32: that one is WSL, another computer with its own files.
setlocal
set "GITBASH="
for %%P in ("%ProgramFiles%\Git\bin\bash.exe" "%LocalAppData%\Programs\Git\bin\bash.exe" "%ProgramFiles(x86)%\Git\bin\bash.exe") do if not defined GITBASH if exist "%%~P" set "GITBASH=%%~P"
if not defined GITBASH for /f "delims=" %%G in ('where git 2^>nul') do if not defined GITBASH if exist "%%~dpG..\bin\bash.exe" set "GITBASH=%%~dpG..\bin\bash.exe"
if not defined GITBASH (
  echo !! Git for Windows is missing: https://git-scm.com/download/win
  exit /b 1
)
"%GITBASH%" "%~dp0nexus" %*
