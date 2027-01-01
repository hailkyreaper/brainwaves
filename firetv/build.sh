#!/usr/bin/env bash
# Builds public/tv.apk, the Fire TV app. Run from Git Bash:
#   JDK=<jdk 17 folder> BT=<Android build-tools 34 folder> PLATFORM=<android-34 folder> firetv/build.sh
# For an update, raise versionCode in AndroidManifest.xml first. Keep firetv/signing.jks safe:
# updates only install over the old app if they are signed with the same key.
set -euo pipefail
cd "$(dirname "$0")"
export JAVA_HOME="$JDK" PATH="$JDK/bin:$PATH"
JAR="$PLATFORM/android.jar"
rm -rf build && mkdir -p build/classes
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml -o build/base.apk build/res.zip
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$JAR" -cp "$BT/core-lambda-stubs.jar" \
  -d build/classes src/com/brainwaves/tv/*.java
java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 22 --lib "$JAR" --output build build/classes/com/brainwaves/tv/*.class
(cd build && jar uf0M base.apk classes.dex)
"$BT/zipalign" -f 4 build/base.apk build/aligned.apk
[ -f signing.jks ] || keytool -genkeypair -keystore signing.jks -storepass brainwaves -alias tv \
  -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Brainwaves"
java -jar "$BT/lib/apksigner.jar" sign --ks signing.jks --ks-pass pass:brainwaves --out ../public/tv.apk build/aligned.apk
java -jar "$BT/lib/apksigner.jar" verify --verbose --min-sdk-version 22 ../public/tv.apk
rm -f ../public/tv.apk.idsig
