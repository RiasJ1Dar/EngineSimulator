#!/usr/bin/env bash
# Installs the app on an emulator, starts an engine and keeps pictures of what the phone shows.
set -u
app=io.github.riasj1dar.enginesim
mkdir -p phone
adb install FourStrokes.apk || exit 1
adb logcat -c
adb shell am start -W -n "$app/.MainActivity"
sleep 25
adb exec-out screencap -p > phone/1-open.png
# Start, then gas: the places are for a 1080x2400 screen.
# The button is yellow until the engine runs. The emulator is slow and may take a tap for a long press, so try again.
stopped() { adb exec-out screencap | python3 -c "import sys; d=sys.stdin.buffer.read(); i=16+(1160*1080+60)*4; r,g,b=d[i:i+3]; print(r,g,b); sys.exit(0 if r>200 and b<60 else 1)"; }
for i in 1 2 3 4 5; do adb shell input tap 280 1203; sleep 6; stopped || break; done
stopped && { echo "The engine did not start"; adb exec-out screencap -p > phone/2-gas.png; exit 1; }
adb shell input tap 803 1203
sleep 8
adb exec-out screencap -p > phone/2-gas.png
# X-ray with the panel folded away.
adb shell input tap 408 914
adb shell input tap 1014 2274
sleep 5
adb exec-out screencap -p > phone/2-xray.png
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 8
adb exec-out screencap -p > phone/3-side.png
adb logcat -d > phone/log.txt
grep -E "FATAL EXCEPTION|Capacitor/Console.*(E |Error)" phone/log.txt
adb shell pidof "$app" || { echo "The app is not running"; exit 1; }
! grep -q "FATAL EXCEPTION" phone/log.txt
