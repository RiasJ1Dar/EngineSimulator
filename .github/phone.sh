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
# The bare background is light everywhere; an engine brings dark parts.
dark=$(adb exec-out screencap | python3 -c "
import sys
d = sys.stdin.buffer.read(); w = 1080
print(sum(sum(d[16 + (y * w + x) * 4:][:3]) < 300 for y in range(300, 1250, 10) for x in range(0, w, 10)))")
echo "Dark points in the scene: $dark"
[ "$dark" -gt 100 ] || { echo "The scene is empty"; exit 1; }
# Start, then gas: every place is counted from the yellow start button, the lowest yellow thing on the screen (1080x2400, 2.625 px per CSS px).
start_at() { adb exec-out screencap | python3 -c "
import sys
d = sys.stdin.buffer.read(); w = 1080
ys = [y for y in range(1200, 2400, 4) for x in (540, 600, 660) if (lambda p: p[0] > 200 and 150 < p[1] < 210 and p[2] < 60)(d[16 + (y * w + x) * 4:][:3])]
low = [y for y in ys if y > max(ys) - 130] if ys else []
print((min(low) + max(low)) // 2 if low else '')"; }
y=$(start_at)
[ -n "$y" ] || { echo "No start button"; exit 1; }
# The emulator is slow and may take a tap for a long press, so try again.
for i in 1 2 3 4 5; do adb shell input tap 610 "$y"; sleep 6; [ -n "$(start_at)" ] || break; done
[ -z "$(start_at)" ] || { echo "The engine did not start"; adb exec-out screencap -p > phone/2-gas.png; exit 1; }
# D of the automatic, then lock the gas.
adb shell input tap 347 $((y - 341))
sleep 6
adb shell input tap 920 $((y - 255))
sleep 8
adb exec-out screencap -p > phone/2-gas.png
# X-ray from the menu over the dials.
adb shell input tap 157 $((y - 850))
sleep 8
adb exec-out screencap -p > phone/2-menu.png
adb shell input tap 457 $((y - 664))
sleep 6
adb shell input tap 157 $((y - 850))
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
