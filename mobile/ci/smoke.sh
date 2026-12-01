#!/usr/bin/env bash
# Runs the smoke test (mobile/ci/SmokeUITests.swift) on an iPhone simulator made for this run, so
# the app is a fresh install with no data. macOS runner, bash 3.2.
#   mobile/ci/smoke.sh <out dir>
# Expects the smoke copy synced into the project (scripts/web.ts --smoke, cap sync ios) and the
# AppSmoke scheme (ci/add-ui-tests.rb). Writes into <out dir>: xcodebuild.log, smoke.txt (the
# SMOKE lines), screenshots/ (each step's), device.txt; stable-*.txt (按鈕不動) and facts*.txt (the
# web view's screen); and all of it to the run's Summary.
set -uo pipefail

out="$(mkdir -p "$1" && cd "$1" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
project="${here}/../ios/App/App.xcodeproj"
dd="${RUNNER_TEMP:-/tmp}/dd-smoke"
result="${RUNNER_TEMP:-/tmp}/smoke.xcresult"
rm -rf "${result}"

# SPIKE (mobile/mem-spike, never merged; ceo 2026-12-01): only a 7 GB runner is measured.
ram=$(($(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1048576))
if [ "${ram}" -gt 8000 ]; then
    echo "::warning::SPIKE: a ${ram} MB runner, not 7 GB: nothing measured; dispatch again"
    exit 0
fi

# The newest iOS runtime; the user's iPhone 14 Pro Max when the runtime has it, else the newest Pro Max.
read -r runtime device <<EOF
$(xcrun simctl list -j | python3 -c '
import json, sys
d = json.load(sys.stdin)
rts = [r for r in d["runtimes"] if r.get("isAvailable") and r["identifier"].startswith("com.apple.CoreSimulator.SimRuntime.iOS")]
rt = max(rts, key=lambda r: [int(x) for x in r["version"].split(".")])
phones = [t for t in rt.get("supportedDeviceTypes", []) if t.get("productFamily") == "iPhone"]
model = lambda t: int("".join(c for c in t["name"].split()[1] if c.isdigit()) or 0)
pick = [t for t in phones if t["name"] == "iPhone 14 Pro Max"] or sorted((t for t in phones if t["name"].endswith("Pro Max")), key=model) or phones
print(rt["identifier"], pick[-1]["identifier"])')
EOF
udid="$(xcrun simctl create war-game-smoke "${device}" "${runtime}")"
echo "simulator ${udid}: ${device} on ${runtime}" | tee "${out}/device.txt"
# The runner's swap in use and free percentage every 10 s ("<epoch s> <swap> <free>") into
# memory.txt, for the tests' warnings about a slow Home press (ceo 2026-12-01).
# SPIKE: and each time the 12 processes with the most memory (top's MEM, its footprint: what is
# swapped out or compressed counts, RSS does not) into the job's log and memtop.txt.
while :; do
    line="$(date +%s) $(sysctl -n vm.swapusage 2>/dev/null | sed -nE 's/.*used = ([0-9.]+M).*/\1/p') $(memory_pressure 2>/dev/null | sed -n 's/^System-wide memory free percentage: //p')"
    echo "${line}"
    echo "MEMTOP ${line} | $(top -l 1 -o mem -n 12 -stats command,mem,cmprs 2>/dev/null | awk 'f { gsub(/  +/, " "); printf "%s; ", $0 } /^COMMAND/ { f = 1 }')" | tee -a "${out}/memtop.txt" >&2
    sleep 10
done >"${out}/memory.txt" &
sampler=$!
cleanup() {
    kill "${sampler}" >/dev/null 2>&1
    xcrun simctl shutdown "${udid}" >/dev/null 2>&1
    xcrun simctl delete "${udid}" >/dev/null 2>&1
}
trap cleanup EXIT
xcrun simctl boot "${udid}"
xcrun simctl bootstatus "${udid}" -b >/dev/null

# The page's processes (the app, its web content, the test runner): %CPU and memory, for the log.
cpu() {
    ps -Ao pcpu=,rss=,comm= | grep -E 'com\.apple\.WebKit\.WebContent$|/App\.app/App$|AppUITests-Runner' |
        sed -E 's#^ *([0-9.]+) +([0-9]+) +.*/#\1 \2 #' | awk '{printf "%s %s%% %dMB; ", $3, $1, $2 / 1024}'
}

# The runner's memory (ceo 2026-11-30: the three iOS jobs GitHub cancelled, 46110331648,
# 46116501545, 46413966536, had a runner too slow even to clean up after; macos-latest has 7 GB):
# swap in use, memory_pressure's free percentage, and the three processes with the most memory.
mem() {
    local swap free top
    swap=$(sysctl -n vm.swapusage 2>/dev/null | sed -E 's/.*used = ([0-9.]+M).*/\1/')
    free=$(memory_pressure 2>/dev/null | sed -n 's/^System-wide memory free percentage: //p')
    top=$(ps -Ao rss=,comm= | sort -rn | head -n 3 |
        awk '{ rss = $1; $1 = ""; n = $0; sub(/^ +/, "", n); sub(".*/", "", n); printf "%s %dMB; ", n, rss / 1024 }')
    printf 'swap used %s, free %s; most: %s' "${swap:-?}" "${free:-?}" "${top}"
}

# The runner's memory before the tests, for the log (ceo 2026-12-01).
echo "SMOKE memory before the tests: $(mem)"

start=$SECONDS
# SPIKE: built only, no main smoke test (every measurement starts from a restart anyway).
xcodebuild build-for-testing -project "${project}" -scheme AppSmoke -configuration Debug \
    -destination "id=${udid}" -derivedDataPath "${dd}" >"${out}/xcodebuild.log" 2>&1
status=$?
echo "xcodebuild build-for-testing: exit ${status} after $((SECONDS - start)) s"
if [ "${status}" -ne 0 ]; then
    tail -n 60 "${out}/xcodebuild.log"
    exit 1
fi
# SPIKE 2: the test run's settings Xcode wrote (from Xcode 15, UI tests are screen-recorded by
# default; an Apple forum thread, 736714, saw SimRenderServer grow with video and not with
# screenshots) into the log, and a copy with screenshots only, for the "shot" variants.
xctr_video=$(ls "${dd}"/Build/Products/*.xctestrun 2>/dev/null | head -n 1)
xctr_shot="${xctr_video%.xctestrun}-shot.xctestrun"
echo "SPIKE xctestrun: ${xctr_video}; Xcode $(xcodebuild -version 2>/dev/null | tr '\n' ' ')"
# SPIKE 3: the whole file as Xcode wrote it (plutil -p: binary values shown as sizes), then the
# copy made with plistlib: every test target (the new format's TestConfigurations → TestTargets,
# or the old one's top-level targets) gets PreferredScreenCaptureFormat = screenshots and
# SystemAttachmentLifetime = keepNever; printed back to show it took.
plutil -p "${xctr_video}" 2>&1 | head -n 150 | sed 's/^/SPIKE xctestrun| /'
python3 -I - "${xctr_video}" "${xctr_shot}" <<'PY'
import plistlib, sys
src, dst = sys.argv[1], sys.argv[2]
with open(src, "rb") as f:
    d = plistlib.load(f)
targets = [t for c in d.get("TestConfigurations", []) for t in c.get("TestTargets", [])]
if not targets:
    targets = [v for k, v in d.items() if isinstance(v, dict) and "TestBundlePath" in v]
print(f"SPIKE xctestrun format {d.get('__xctestrun_metadata__', {}).get('FormatVersion')}, {len(targets)} test target(s)")
for t in targets:
    print("SPIKE before:", {k: t.get(k) for k in ("PreferredScreenCaptureFormat", "SystemAttachmentLifetime", "UserAttachmentLifetime")})
    t["PreferredScreenCaptureFormat"] = "screenshots"
    t["SystemAttachmentLifetime"] = "keepNever"
with open(dst, "wb") as f:
    plistlib.dump(d, f, fmt=plistlib.FMT_XML)
with open(dst, "rb") as f:
    e = plistlib.load(f)
again = [t for c in e.get("TestConfigurations", []) for t in c.get("TestTargets", [])] or [v for k, v in e.items() if isinstance(v, dict) and "TestBundlePath" in v]
for t in again:
    print("SPIKE shot copy:", {k: t.get(k) for k in ("PreferredScreenCaptureFormat", "SystemAttachmentLifetime", "UserAttachmentLifetime")})
PY
plutil -lint "${xctr_shot}" | sed 's/^/SPIKE /'
grep -E '^SMOKE |error:|Test Case .*(passed|failed)|XCTAssert|\*\* TEST' "${out}/xcodebuild.log" | tail -n 80
grep -o 'SMOKE .*' "${out}/xcodebuild.log" >"${out}/smoke.txt" || true
# The tests' "WARNING:" lines (a tap that never reached the page or never became a click, then one
# that went on; a Home press over 5 s: ceo 2026-12-01) as the run's warnings, into warnings.txt too;
# they do not fail it. A line with "(at <ms>)" gets the runner's memory then (memory.txt), and so do
# the "FINDING:" lines that carry it (two taps neither a click), as ::error notes. warn <file>
warn() {
    grep -oE '(WARNING|FINDING): .*' "$1" 2>/dev/null | while IFS= read -r w; do
        at=$(printf '%s' "${w}" | sed -nE 's/.*\(at ([0-9]{13})\).*/\1/p')
        case "${w}" in FINDING:*) [ -n "${at}" ] || continue ;; esac
        if [ -n "${at}" ]; then
            m=$(awk -v t=$((at / 1000 + 10)) '$1 <= t { last = "swap used " $2 ", free " $3 } END { print last }' "${out}/memory.txt" 2>/dev/null)
            w="${w}; the runner then: ${m:-no reading}"
        fi
        case "${w}" in
        FINDING:*) echo "::error::${w}" ;;
        *)
            echo "::warning::${w}"
            echo "${w}" >>"${out}/warnings.txt"
            ;;
        esac
    done
}
warn "${out}/smoke.txt"

# The attachments: the test's screenshots (PNG, named by their step) into screenshots/, XCTest's
# own (debug descriptions, UI snapshots) into attachments/; no screen recording (artifacts hold
# screenshots and logs only). Names made safe for an artifact (no " : < > | * ? or line breaks).
raw="${RUNNER_TEMP:-/tmp}/smoke-attachments"
rm -rf "${raw}"
if xcrun xcresulttool export attachments --path "${result}" --output-path "${raw}" >/dev/null 2>&1; then
    python3 - "${raw}" "${out}" <<'PY'
import json, os, re, shutil, sys
raw, out = sys.argv[1], sys.argv[2]
for sub in ("screenshots", "attachments"):
    os.makedirs(os.path.join(out, sub), exist_ok=True)
for test in json.load(open(os.path.join(raw, "manifest.json"))):
    for a in test.get("attachments", []):
        src = os.path.join(raw, a["exportedFileName"])
        name = a.get("suggestedHumanReadableName") or a["exportedFileName"]
        name = re.sub(r"_\d+_[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}", "", name)
        name = re.sub(r'["`:<>|*?\r\n/\\]+', "_", name).strip()
        if not os.path.exists(src) or name.endswith(".mp4"):
            continue
        sub = "screenshots" if name.endswith(".png") else "attachments"
        shutil.copyfile(src, os.path.join(out, sub, name))
PY
else
    echo "::warning::xcresulttool export attachments failed; the screenshots are only in the result bundle"
fi
# The Home Screen, the app closed: the name under the icon (an English simulator: "Divide & Crown",
# the user 2026-11-24): whole, or cut short?
mkdir -p "${out}/screenshots"
xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
sleep 3
xcrun simctl io "${udid}" screenshot "${out}/screenshots/06-home-screen.png" >/dev/null 2>&1 || echo "::warning::no Home Screen screenshot"

# The web view's screen, measured (client 2026-11-27): mobile-diag.js's "mobile-view" line in both
# landscapes, at the system's default and largest text size, and the same page in Safari. Each a
# test run of its own on the built app (test-without-building); failures are warnings only.
# A test of its own on the built app: run <label> <test> [VAR=value for it]; its SMOKE lines into
# <label>.txt, its screenshots (named by the test) into screenshots/; returns xcodebuild's exit.
run() {
    local label="$1" test="$2" r="${RUNNER_TEMP:-/tmp}/$1.xcresult" code=0
    shift 2
    rm -rf "${r}" "${r}.att"
    # The SMOKE lines go to the job's log as they come too: a run cancelled midway uploads no
    # artifact (run 46110331648 lost 50 minutes of 按鈕不動 that way).
    echo "${label}: ${test}"
    # SPIKE 2: from an .xctestrun when xctr is set (the "shot" copy).
    local how=(-project "${project}" -scheme AppSmoke -configuration Debug -derivedDataPath "${dd}")
    [ -n "${xctr:-}" ] && how=(-xctestrun "${xctr}")
    env "$@" xcodebuild test-without-building "${how[@]}" -destination "id=${udid}" -resultBundlePath "${r}" \
        -parallel-testing-enabled NO -only-testing:"AppUITests/SmokeUITests/${test}" 2>&1 |
        tee "${out}/${label}.log" | grep --line-buffered -o 'SMOKE .*'
    code=${PIPESTATUS[0]}
    grep -o 'SMOKE .*' "${out}/${label}.log" >"${out}/${label}.txt" || true
    if xcrun xcresulttool export attachments --path "${r}" --output-path "${r}.att" >/dev/null 2>&1; then
        python3 - "${r}.att" "${out}/screenshots" "${label}" <<'PY'
import json, os, re, shutil, sys
raw, out, label = sys.argv[1], sys.argv[2], sys.argv[3]
for test in json.load(open(os.path.join(raw, "manifest.json"))):
    for a in test.get("attachments", []):
        name = re.sub(r"_\d+_[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}", "", a.get("suggestedHumanReadableName") or "")
        name = re.sub(r'["`:<>|*?\r\n/\\]+', "_", name).strip()
        if name.endswith(".png"):
            # A name an earlier run (a part, or its first try) already used keeps that one.
            dst = os.path.join(out, name)
            if os.path.exists(dst):
                dst = os.path.join(out, f"{label}-{name}")
            shutil.copyfile(os.path.join(raw, a["exportedFileName"]), dst)
PY
    fi
    return "${code}"
}

# 按鈕不動 (ceo 2026-11-27): client's page (client/src/lab/stable-buttons.ts) says where to tap and
# measures; SmokeUITests.testStableButtons taps. A box that moves, a tap that misses or a wrong
# reaction fails the smoke test, and so the release (nothing is uploaded). Required once the game
# built here has the client's module; before that, a page without it is only noted.
# A watchdog beside each 按鈕不動 run (ceo 2026-11-28: run 46116501545 went silent for 7 minutes
# after step 117, stuck inside an XCUITest call, so the test's own 60 s rule never ran): the page's
# CPU into the log every minute; no new SMOKE line for 120 s: a screenshot, the CPU, then the test
# is stopped, and so fails. Its lines go to the job's log and to <label>-watchdog.txt.
# Once the test's result line is in (<result>, an ERE), quiet is only xcodebuild finishing (the
# result bundle, the screenshots), slow on a runner short of memory: one line then, not a stop (ceo
# 2026-12-01; run 46544327523's part 3 had its result, then was stopped 2 minutes later). Still
# quiet 600 s after it: stopped, so a hang there does not hold the job to its timeout and lose all.
# Before the test's first line, 300 s: xcodebuild installing and launching the test runner, slower
# just after the simulator's restart (run 46555926239: the self-check's runner not yet there at
# 118 s, 7 GB, 0.3 GB in swap; part 1's first line 113 s after its start).
watchdog() { # watchdog <label> <test> [seconds without a SMOKE line, 120] [result line]
    local log="${out}/$1.log" note="${out}/$1-watchdog.txt" last=-1 n since=$SECONDS beat=$SECONDS quiet=${3:-120} result="${4:-}" told=0 limit
    while sleep 10; do
        n=$(grep -c 'SMOKE ' "${log}" 2>/dev/null || true)
        limit=${quiet}
        if [ "${n:-0}" = 0 ] && [ "${limit}" -lt 300 ]; then limit=300; fi
        if [ "${n}" != "${last}" ]; then
            last=${n}
            since=$SECONDS
        elif [ -n "${result}" ] && grep -qE "${result}" "${log}" 2>/dev/null; then
            if [ "${told}" = 0 ] && [ $((SECONDS - since)) -ge "${quiet}" ]; then
                told=1
                echo "SMOKE $1 watchdog: its result is in; no SMOKE line for ${quiet} s, xcodebuild still finishing: not stopped. cpu: $(cpu) mem: $(mem)" | tee -a "${note}"
            elif [ $((SECONDS - since)) -ge 600 ]; then
                echo "SMOKE $1 watchdog: its result is in, but xcodebuild still not finished after 600 s quiet; stopping it. mem: $(mem)" | tee -a "${note}"
                pkill -f "[x]codebuild test-without-building.*SmokeUITests/$2"
                return
            fi
        elif [ $((SECONDS - since)) -ge "${limit}" ]; then
            echo "SMOKE $1 watchdog: no SMOKE line for ${limit} s (stuck in the page or in XCUITest$([ "${n:-0}" = 0 ] && echo ", or the test runner never started")); stopping the test. cpu: $(cpu) mem: $(mem)" | tee -a "${note}"
            xcrun simctl io "${udid}" screenshot "${out}/screenshots/$1-stuck.png" >/dev/null 2>&1
            pkill -f "[x]codebuild test-without-building.*SmokeUITests/$2"
            return
        fi
        if [ $((SECONDS - beat)) -ge 60 ]; then
            beat=$SECONDS
            echo "SMOKE $1 cpu at $((SECONDS - since)) s quiet: $(cpu) mem: $(mem)" | tee -a "${note}"
        fi
    done
}

# The simulator shut down and booted again before 按鈕不動, CoreSimulator's service too (ceo
# 2026-12-01): what the main smoke test left goes back (run 46522558631: free 67% → 80%; its four
# parts the fastest yet, 2.3–3.4 minutes). Then a runner still short of memory stops here, to be run
# again: its 按鈕不動 and background-save runs crawl and get stuck, and GitHub may cancel the whole
# job with nothing kept (46467470331, 46479702064, 46486988963, 46487201165: 1.4–2.4 GB in swap
# here, then 3–9% free and taps of 10–120 s; the smooth runs had none). 1 GB or more in swap after
# the restart fails; the free percentage jumps too much (4–68% on one runner) to judge by.
# Then again before each part of 按鈕不動 (and its second try) and before the background save, when
# 1 GB or more is in swap (ceo 2026-12-01: run 46544327523, 7 GB, went 1.7 → 0.5 GB at the restart,
# part 1 ok, then back to 1.5–2.6 GB and 3–9% free in part 2, a tap of 205 s); under 1 GB, no
# restart, so a runner with memory to spare (14 GB) loses no time. A runner short even after it:
# the tests left are not run, the run fails, to be run again; what ran is kept. Each reading into
# the log and restarts.txt (the Summary).
short=0
swap_mb() { sysctl -n vm.swapusage 2>/dev/null | sed -nE 's/.*used = ([0-9]+)(\.[0-9]+)?M.*/\1/p'; }
note_mem() { echo "SMOKE $1" | tee -a "${out}/restarts.txt"; }
restart_sim() { # restart_sim <what comes next>; short=1 and status=1 when still 1 GB or more
    local t=$SECONDS swapped
    note_mem "memory before the simulator's restart, before $1: $(mem)"
    xcrun simctl shutdown "${udid}" >/dev/null 2>&1 || true
    killall -9 com.apple.CoreSimulator.CoreSimulatorService >/dev/null 2>&1 || true
    sleep 10
    xcrun simctl boot "${udid}" || echo "::warning::the simulator did not boot again"
    xcrun simctl bootstatus "${udid}" -b >/dev/null
    sleep 20
    swapped=$(swap_mb)
    note_mem "memory after the simulator's restart, before $1 ($((SECONDS - t)) s): $(mem)"
    if [ -n "${swapped}" ] && [ "${swapped}" -ge 1024 ]; then
        echo "::error::這台 runner 缺記憶體：模擬器重開之後 swap 還有 ${swapped} MB（$(mem)），$1 和之後的測試沒有跑；不是測試或遊戲的問題，請重跑 / this runner is short of memory even after the simulator's restart: $1 and the tests after it not run; run the job again"
        note_mem "short of memory: $1 and the tests after it not run"
        short=1
        status=1
    fi
}
relieve() { # relieve <what comes next>: restart_sim when 1 GB or more is in swap, else a line
    local swapped
    swapped=$(swap_mb)
    if [ -n "${swapped}" ] && [ "${swapped}" -ge 1024 ]; then
        restart_sim "$1"
    else
        note_mem "memory before $1: $(mem); no restart (under 1 GB in swap)"
    fi
}
restart_sim "按鈕不動"

# One run of testStableButtons beside its watchdog: stable_run <label> <link> <required> [part];
# returns xcodebuild's exit; its SMOKE lines (and the watchdog's) in <label>.txt.
stable_run() {
    local code=0 dog
    # The result: the page's last line, or none to run (part 1 without parts goes on: not one).
    watchdog "$1" testStableButtons 120 'STABLE (stable-buttons \{|skipped:|page has no parts: nothing to run)' &
    dog=$!
    run "$1" testStableButtons TEST_RUNNER_STABLE_LINK="$2" TEST_RUNNER_STABLE_REQUIRED="$3" TEST_RUNNER_STABLE_PART="${4:-}" || code=$?
    kill "${dog}" >/dev/null 2>&1 || true
    wait "${dog}" 2>/dev/null || true
    cat "${out}/$1-watchdog.txt" >>"${out}/$1.txt" 2>/dev/null || true
    echo "SMOKE $1: exit ${code} (required $3)" >>"${out}/stable.txt"
    cat "${out}/$1.txt" >>"${out}/stable.txt"
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
    # After a watchdog stop the test runner may still be there.
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame.smoketests.xctrunner >/dev/null 2>&1 || true
    return "${code}"
}
minutes() { awk -v s=$((SECONDS - $1)) 'BEGIN { printf "%.1f", s / 60 }'; }

# SPIKE (mobile/mem-spike, never merged; ceo 2026-12-01): what a 7 GB runner's memory does, on
# one runner, with and without (d) less of our own (按鈕不動 part 1 with &gcache=0; the background
# save with 美術 off) and (b) the simulator's widgets and background services removed. Each after
# a restart of the simulator (no gate); the background save at 4 trips and 1 kill; the plain one
# last, as it is the one that may sink the job. The numbers: memory.txt and the MEMTOP lines.
spike_restart() {
    restart_sim "$1"
    short=0
}
peak() { # peak <from epoch s>: the most swap and the least free in memory.txt since then
    awk -v t="$1" '$1 >= t { s = $2; sub(/M/, "", s); if (s + 0 > m) m = s + 0; f = $3; sub(/%/, "", f); if (n == "" || f + 0 < n) n = f + 0 } END { printf "swap max %.0f MB, free min %s%%", m, n }' "${out}/memory.txt"
}
quiet_sim() { # (b): the simulator's widget and background services removed till its next boot
    local l n=0 tried=0
    xcrun simctl spawn "${udid}" launchctl list >"${out}/launchctl.txt" 2>&1
    echo "SPIKE launchctl list: $(wc -l <"${out}/launchctl.txt") lines; $(head -n 2 "${out}/launchctl.txt" | tr '\n' ' ')"
    for l in $(awk 'NR > 1 { print $3 }' "${out}/launchctl.txt" | grep -iE 'chronod|widget|mediaanalysis|itunescloud|siriinference|siriknowledge|routined|searchd|spotlight|healthd|screentime|photoanalysis|suggestd|news|fitness|mobilecal|calaccessd|parsec|knowledgeconstruction|duetexpert|biome|intelligenceplatform|gamecontroller|tipsd|weatherd|appstored|amsaccountsd|assistantd|homed|managedsettings'); do
        tried=$((tried + 1))
        if xcrun simctl spawn "${udid}" launchctl remove "${l}" >/dev/null 2>&1; then
            n=$((n + 1))
            echo "SPIKE removed ${l}"
        else
            echo "SPIKE could not remove ${l}"
        fi
    done
    echo "SPIKE (b): ${n} of ${tried} services removed"
}
videos() { # videos <label>: the screen recordings its result bundle holds
    echo "$(find "${RUNNER_TEMP:-/tmp}/$1.xcresult.att" -name '*.mp4' 2>/dev/null | wc -l | tr -d ' ') mp4, $(du -sm "${RUNNER_TEMP:-/tmp}/$1.xcresult" 2>/dev/null | cut -f1) MB result bundle"
}
spike_part() { # spike_part <label> <link> <(b): 1|0> <capture: video|shot>
    local t t0 code=0
    spike_restart "$1"
    [ "$3" = 1 ] && quiet_sim
    xctr=""
    [ "$4" = shot ] && xctr="${xctr_shot}"
    t=$SECONDS
    t0=$(date +%s)
    stable_run "$1" "$2" 1 1 || code=$?
    xctr=""
    echo "SPIKE $1: exit ${code} in $(minutes "${t}") min; $(peak "${t0}"); $(videos "$1"); $(grep -o 'STABLE stable-buttons {.*' "${out}/$1.txt" | tail -n 1 | cut -c1-160)" | tee -a "${out}/spike.txt"
}
spike_bg() { # spike_bg <label> <美術: off|default> <(b): 1|0> <capture: video|shot>
    local t t0 code=0 dog
    spike_restart "$1"
    [ "$3" = 1 ] && quiet_sim
    xctr=""
    [ "$4" = shot ] && xctr="${xctr_shot}"
    t=$SECONDS
    t0=$(date +%s)
    watchdog "$1" testBackgroundTrips 300 'SMOKE +[0-9.]+s done( *$|, [0-9]+ finding)' &
    dog=$!
    run "$1" testBackgroundTrips TEST_RUNNER_BG_TRIPS=4 TEST_RUNNER_BG_KILLS=1 TEST_RUNNER_BG_ART="$2" || code=$?
    xctr=""
    kill "${dog}" >/dev/null 2>&1 || true
    wait "${dog}" 2>/dev/null || true
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
    echo "SPIKE $1: exit ${code} in $(minutes "${t}") min; $(peak "${t0}"); $(videos "$1"); $(grep -E 'SPIKE art|done' "${out}/$1.txt" | tr '\n' ' ' | cut -c1-200)" | tee -a "${out}/spike.txt"
}
# SPIKE 3 (ceo 2026-12-01): screenshots only (no recording) against as built, twice in turn, for
# 按鈕不動 part 1 and the background save; nothing else changed (美術 default, no (b)).
if grep -q "screenshots" "${xctr_shot}" 2>/dev/null; then
    spike_part st-shot mobile-stable-buttons-1 0 shot
    spike_part st-base mobile-stable-buttons-1 0 video
    spike_part st-shot2 mobile-stable-buttons-1 0 shot
    spike_part st-base2 mobile-stable-buttons-1 0 video
    spike_bg bg-shot default 0 shot
    spike_bg bg-base default 0 video
    spike_bg bg-shot2 default 0 shot
    spike_bg bg-base2 default 0 video
else
    echo "SPIKE no screenshots-only copy: nothing measured" | tee -a "${out}/spike.txt"
fi
echo "SPIKE summary:"
cat "${out}/spike.txt"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && { echo '```'; cat "${out}/spike.txt"; echo '```'; } >>"${GITHUB_STEP_SUMMARY}"
exit 0

# First the tapping side alone, on mobile-diag.js's stand-in (stable=fake): it must always pass.
code=0
if [ "${short}" = 0 ]; then
    stable_run stable-self-check mobile-stable-fake 1 || code=$?
fi
if [ "${code}" -ne 0 ]; then
    echo "::error::按鈕不動 (stable-self-check): xcodebuild exit ${code}"
    grep -E 'error:|XCTAssert|failed' "${out}/stable-self-check.log" | tail -n 20
    status=1
fi

# Then client's page in parts (ceo 2026-12-01: about half the whole runs got stuck, in XCUITest or
# the runner, at a different step each time): each part a run of its own on a fresh app. A part
# that did not get to its end (the watchdog stopped it, or the page stopped asking) runs once more;
# its first try's log, lines and screenshots stay, and the summary says it ran again. A part that
# got to its end not ok (a box moved, a tap missed, a wrong reaction) does not run again.
required=0
[ -f "${here}/../../client/src/lab/stable-buttons.ts" ] && required=1
parts=4
summary=""
for k in $(seq 1 "${parts}"); do
    label="stable-buttons-${k}"
    [ "${short}" = 0 ] && relieve "part ${k}"
    if [ "${short}" = 1 ]; then
        summary="${summary}part ${k} and after not run (the runner short of memory); "
        break
    fi
    t=$SECONDS
    code=0
    stable_run "${label}" "mobile-stable-buttons-${k}" "${required}" "${k}" || code=$?
    note="part ${k} exit ${code} in $(minutes "${t}") min"
    if [ "${code}" -ne 0 ] && ! grep -q 'STABLE stable-buttons {.*"done":true' "${out}/${label}.txt"; then
        echo "SMOKE ${label}: did not get to its end (exit ${code}); once more"
        relieve "part ${k} again"
        if [ "${short}" = 1 ]; then
            note="${note}, not run again (the runner short of memory)"
        else
            t=$SECONDS
            code=0
            stable_run "${label}-again" "mobile-stable-buttons-${k}" "${required}" "${k}" || code=$?
            note="${note}, ran again (第 ${k} 段重跑過): exit ${code} in $(minutes "${t}") min"
            label="${label}-again"
        fi
    fi
    summary="${summary}${note}; "
    if [ "${code}" -ne 0 ]; then
        echo "::error::按鈕不動 (part ${k}): xcodebuild exit ${code}"
        grep -E 'error:|XCTAssert|failed' "${out}/${label}.log" | tail -n 20
        status=1
    fi
    if grep -q 'STABLE skipped: no stable-buttons line' "${out}/stable-buttons-${k}.txt"; then
        summary="${summary}no page to run (this build has no client/src/lab/stable-buttons.ts); "
        break
    fi
    if grep -q 'STABLE page has no parts' "${out}/stable-buttons-${k}.txt"; then
        summary="${summary}the page has no parts: all of it was part 1; "
        break
    fi
done
echo "SMOKE stable-buttons parts: ${summary}" | tee -a "${out}/stable.txt"
cat "${out}/stable.txt"

# The web view's screen, measured (client 2026-11-27): mobile-diag.js's "mobile-view" line in both
# landscapes, at the system's default and largest text size, and the same page in Safari.
# Failures are warnings only.
facts() { # facts <label> <test>
    run "facts-$1" "$2" TEST_RUNNER_VIEW_LABEL="$1" || echo "::warning::view facts $1: xcodebuild exit $?"
    echo "SMOKE facts-$1 text size: $(xcrun simctl ui "${udid}" content_size 2>&1)" >>"${out}/facts.txt"
    cat "${out}/facts-$1.txt" >>"${out}/facts.txt"
}
if [ "${short}" = 0 ]; then
    facts app-default testViewFacts
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
    xcrun simctl ui "${udid}" content_size accessibility-extra-extra-extra-large || echo "::warning::could not set the text size"
    facts app-largest-text testViewFacts
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
    xcrun simctl ui "${udid}" content_size large >/dev/null 2>&1 || true
    python3 -m http.server 8765 --bind 127.0.0.1 --directory "${here}/../ios/App/App/public" >/dev/null 2>&1 &
    server=$!
    sleep 2
    xcrun simctl openurl "${udid}" "http://127.0.0.1:8765/index.html" || echo "::warning::could not open Safari"
    sleep 10
    facts safari testViewFactsSafari
    kill "${server}" >/dev/null 2>&1 || true
    # Safari closed once measured (ceo 2026-12-01): left open it kept about 316 MB through the
    # background save (runs 46563868824, 46555926239), which does not use it.
    xcrun simctl terminate "${udid}" com.apple.mobilesafari >/dev/null 2>&1 || true
    cat "${out}/facts.txt"
fi
ls "${out}/screenshots" "${out}/attachments" 2>/dev/null

# The background save (#590, #596; ceo 2026-12-01): testBackgroundTrips, 12 trips away and back and
# 4 kills after Home (the last 1 s after the press), each checked against the HUD's game time as
# the app left the front, within 1 s; back paused, and 繼續 going on (a tap that does nothing says
# whether the page got it); app-away within 10 s of Home. Last, so a stuck run loses nothing
# before it, beside a watchdog of 300 s (a relaunch waits for 繼續上一局 up to 180 s quietly).
code=0
[ "${short}" = 0 ] && relieve "bg-trips"
if [ "${short}" = 0 ]; then
    # The result: its "done" line (with the findings' count).
    watchdog bg-trips testBackgroundTrips 300 'SMOKE +[0-9.]+s done( *$|, [0-9]+ finding)' &
    dog=$!
    run bg-trips testBackgroundTrips || code=$?
    kill "${dog}" >/dev/null 2>&1 || true
    wait "${dog}" 2>/dev/null || true
    cat "${out}/bg-trips-watchdog.txt" >>"${out}/bg-trips.txt" 2>/dev/null || true
    echo "SMOKE bg-trips: exit ${code}" | tee -a "${out}/bg-trips.txt"
    warn "${out}/bg-trips.txt"
else
    echo "SMOKE bg-trips: not run (the runner short of memory)" | tee -a "${out}/bg-trips.txt"
fi
if [ "${code}" -ne 0 ]; then
    echo "::error::the background save (bg-trips): xcodebuild exit ${code}"
    grep -E 'FINDING|error:|XCTAssert' "${out}/bg-trips.log" | tail -n 30
    status=1
fi
xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
xcrun simctl terminate "${udid}" com.edwardleeee.wargame.smoketests.xctrunner >/dev/null 2>&1 || true

app="${dd}/Build/Products/Debug-iphonesimulator/App.app"
if [ -d "${app}" ]; then bash "${here}/check-app.sh" "${app}" smoke || status=1; fi

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
        echo "### Smoke test ($(cat "${out}/device.txt"))"
        echo
        if [ -s "${out}/warnings.txt" ]; then
            echo "Warnings (they do not fail the run):"
            echo
            echo '```'
            cat "${out}/warnings.txt"
            echo '```'
            echo
        fi
        echo "The runner's memory before each part and the background save (restarts.txt):"
        echo
        echo '```'
        cat "${out}/restarts.txt" 2>/dev/null
        echo '```'
        echo
        echo "xcodebuild test exit ${status}, $((SECONDS - start)) s. Steps (seconds from the app's first launch):"
        echo
        echo '```'
        cat "${out}/smoke.txt"
        echo '```'
        echo
        echo "按鈕不動 (the stand-in, then client's stable-buttons page):"
        echo
        echo '```'
        cat "${out}/stable.txt" 2>/dev/null
        echo '```'
        echo
        echo "The background save (testBackgroundTrips; diag lines left out):"
        echo
        echo '```'
        grep -v ' diag ' "${out}/bg-trips.txt" 2>/dev/null
        echo '```'
        echo
        echo "The web view's screen (mobile-view):"
        echo
        echo '```'
        cat "${out}/facts.txt" 2>/dev/null
        echo '```'
    } >>"${GITHUB_STEP_SUMMARY}"
fi
exit "${status}"
