#!/usr/bin/env bash
# Abre o APK de release no emulador e falha se o app fechar sozinho. Usado pelo job "smoke".
# Só reprova com evidência: um crash do processo do app no buffer de crash, ou o processo
# ausente em três leituras seguidas (uma leitura vazia isolada do adb não conta).
set -u
PKG=com.hadagalberto.agentrelay
APK=$(ls apk/*.apk | head -1)
adb install -r "$APK" || exit 1
adb logcat -c; adb logcat -b crash -c
adb shell am start -W -n "$PKG/.MainActivity"

alive() { [ -n "$(adb shell pidof "$PKG" 2>/dev/null | tr -d '[:space:]')" ]; }
gone=0
for _ in $(seq 1 15); do
  sleep 2
  if alive; then gone=0; else gone=$((gone + 1)); fi
done
# Confirma o estado final com três leituras.
for _ in 1 2 3; do sleep 2; if alive; then gone=0; break; else gone=$((gone + 1)); fi; done

adb shell screencap -p /sdcard/smoke.png && adb pull /sdcard/smoke.png smoke.png
adb logcat -d > logcat.txt
adb logcat -d -b crash > crash.txt

crashed=0
grep -qE "Process: $PKG,|>>> $PKG <<<" crash.txt && crashed=1
if [ "$crashed" = 1 ] || [ "$gone" -ge 3 ]; then
  echo "::error::O app fechou ao abrir (crash=$crashed, leituras sem processo=$gone)."
  echo "--- buffer de crash"; tail -120 crash.txt
  echo "--- logcat do app"; grep -iE "$PKG|AndroidRuntime|ReactNativeJS|am_crash|am_proc_died|lowmemorykiller" logcat.txt | tail -120
  exit 1
fi
echo "App aberto e rodando."
