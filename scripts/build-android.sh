#!/usr/bin/env bash
# Gradi Android APK za jedan način rada: kiosk | blagajna | kuhinja
# Treba: Node 20, Java 17, Android SDK (na GitHub Actionsu je sve već tu).
set -euo pipefail
FLAVOR="${1:?Upotreba: build-android.sh kiosk|blagajna|kuhinja}"
case "$FLAVOR" in
  kiosk)    APP_ID="hr.d2m.kss.kiosk";    APP_NAME="KSS Kiosk";    BG="#ff4a1c" ;;
  blagajna) APP_ID="hr.d2m.kss.blagajna"; APP_NAME="KSS Blagajna"; BG="#17151a" ;;
  kuhinja)  APP_ID="hr.d2m.kss.kuhinja";  APP_NAME="KSS Kuhinja";  BG="#17151a" ;;
  *) echo "Nepoznat način: $FLAVOR"; exit 1 ;;
esac
cd "$(dirname "$0")/.."

node scripts/build-web.mjs "$FLAVOR"
rm -rf android www
cp -r "dist/$FLAVOR" www

cat > capacitor.config.json <<EOF
{
  "appId": "$APP_ID",
  "appName": "$APP_NAME",
  "webDir": "www",
  "android": { "allowMixedContent": false },
  "server": { "androidScheme": "https" }
}
EOF

npx cap add android

# ekran uvijek upaljen + prikaz preko cijelog zaslona
MA_DIR="android/app/src/main/java/$(echo "$APP_ID" | tr . /)"
sed "s/__PKG__/$APP_ID/" android-template/MainActivity.java > "$MA_DIR/MainActivity.java"

# ikona aplikacije: gotove slike iz android-template/res-<način>
cp -r "android-template/res-$FLAVOR/." android/app/src/main/res/

npx cap sync android

# isti potpisni ključ za svaku gradnju na GitHubu, da se nova verzija instalira preko stare
if [ "${CI:-}" = "true" ]; then mkdir -p ~/.android && cp android-template/debug.keystore ~/.android/debug.keystore; fi
# ako Maven Central privremeno odbije preuzimanje (429 Too Many Requests), pričekaj i pokušaj ponovno
chmod +x android/gradlew
ok=0
for try in 1 2 3; do
  if (cd android && ./gradlew assembleDebug --no-daemon --console=plain); then ok=1; break; fi
  echo "Gradnja nije uspjela (pokušaj $try/3). Čekam $((try*60)) s pa pokušavam ponovno…"
  sleep $((try*60))
done
[ "$ok" = 1 ] || { echo "Gradnja nije uspjela ni nakon 3 pokušaja."; exit 1; }

mkdir -p out
cp android/app/build/outputs/apk/debug/app-debug.apk "out/KSS-$FLAVOR.apk"
echo "✓ out/KSS-$FLAVOR.apk"
