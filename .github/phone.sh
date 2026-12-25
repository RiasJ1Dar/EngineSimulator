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
adb shell input tap 887 1160
sleep 6
adb shell input tap 887 1340
sleep 8
adb exec-out screencap -p > phone/2-gas.png
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
sleep 8
adb exec-out screencap -p > phone/3-side.png
adb logcat -d > phone/log.txt
grep -E "FATAL EXCEPTION|Capacitor/Console.*(E |Error)" phone/log.txt
adb shell pidof "$app" || { echo "The app is not running"; exit 1; }
! grep -q "FATAL EXCEPTION" phone/log.txt
