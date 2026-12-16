#!/bin/bash
# Builds VyoraPrint.exe with the C# compiler that comes with Windows (.NET Framework 4) and packs the PC download.
set -e
cd "$(dirname "$0")"
mkdir -p build
/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe -nologo -optimize -target:winexe -out:build/VyoraPrint.exe VyoraPrint.cs
cp "Install Vyora Print.cmd" build/
mkdir -p ../../public/downloads
powershell -NoProfile -Command "Compress-Archive -Force -Path 'build/VyoraPrint.exe','build/Install Vyora Print.cmd' -DestinationPath '../../public/downloads/vyora-print-pc.zip'"
ls -la build/VyoraPrint.exe ../../public/downloads/vyora-print-pc.zip
