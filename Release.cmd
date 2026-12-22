@echo off
cd /d "%~dp0"
echo This publishes a new Polydon version to everyone who has it installed.
echo Commit your changes on the main branch first.
echo.
echo   patch  small fixes          2.1.0 to 2.1.1
echo   minor  new features         2.1.0 to 2.2.0
echo   major  big changes          2.1.0 to 3.0.0
echo.
set "KIND="
set /p "KIND=Type patch, minor or major: "
if /i not "%KIND%"=="patch" if /i not "%KIND%"=="minor" if /i not "%KIND%"=="major" goto stop
call npm version %KIND% -m "Polydon %%s"
if errorlevel 1 goto failed
git push --follow-tags
if errorlevel 1 goto failed
echo.
echo Sent. GitHub is testing and building it now, which takes about 15 to 20 minutes.
echo Progress: https://github.com/daim1993/polydon/actions
pause
exit /b 0
:failed
echo.
echo Nothing was published. Read the message above, fix it and try again.
pause
exit /b 1
:stop
echo Cancelled.
pause
