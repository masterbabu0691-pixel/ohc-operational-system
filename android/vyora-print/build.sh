#!/bin/bash
# Builds VyoraPrint.apk without Gradle (JDK 17 + Android build-tools only, kept OUTSIDE the project).
# Tools: D:/Vyora-Android-Build  ·  signing key: D:/Vyora-Secrets/vyora-print-release.jks (+ .pass) – never in Git.
# Usage: bash build.sh [versionCode] [versionName]
set -e
T=/d/Vyora-Android-Build
JDK=$(ls -d $T/jdk/*/ | head -1)
export JAVA_HOME="$JDK"; export PATH="$JDK/bin:$PATH"
BT=$T/sdk/build-tools/34.0.0
JAR=$T/sdk/platforms/android-34/android.jar
KS=D:/Vyora-Secrets/vyora-print-release.jks
VC=${1:-1}; VN=${2:-1.0}
cd "$(dirname "$0")"
rm -rf build && mkdir -p build/gen build/classes build/dex
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml --java build/gen -o build/base.apk build/res.zip \
  --min-sdk-version 24 --target-sdk-version 34 --version-code "$VC" --version-name "$VN"
"$JDK/bin/javac" -nowarn -source 8 -target 8 -encoding UTF-8 -bootclasspath "$JAR" -classpath "$BT/core-lambda-stubs.jar" -d build/classes \
  $(find src build/gen -name '*.java') 2>&1 | grep -v "^warning\|^Note\|bootstrap class path\|obsolete\|To suppress" || true
"$BT/d8.bat" --release --min-api 24 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && "$BT/aapt" add ../base.apk classes.dex >/dev/null)
"$BT/zipalign" -f -p 4 build/base.apk build/aligned.apk
"$BT/apksigner.bat" sign --ks "$KS" --ks-pass file:"$KS.pass" --out build/VyoraPrint.apk build/aligned.apk
"$BT/apksigner.bat" verify build/VyoraPrint.apk && mkdir -p ../../public/downloads && cp build/VyoraPrint.apk ../../public/downloads/vyora-print.apk && echo "copied to public/downloads/vyora-print.apk"
