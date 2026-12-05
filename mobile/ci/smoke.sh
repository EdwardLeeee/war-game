#!/usr/bin/env bash
# Runs the smoke test (mobile/ci/SmokeUITests.swift) on an iPhone simulator made for this run, so
# the app is a fresh install with no data. macOS runner, bash 3.2.
#   mobile/ci/smoke.sh <out dir>
# Expects the smoke copy synced into the project (scripts/web.ts --smoke, cap sync ios) and the
# AppSmoke scheme (ci/add-ui-tests.rb). Writes into <out dir>: xcodebuild.log, smoke.txt (the
# SMOKE lines), screenshots/ (each step's), device.txt; old-save.txt, stable-*.txt (按鈕不動) and facts*.txt (the
# web view's screen); and all of it to the run's Summary.
set -uo pipefail

out="$(mkdir -p "$1" && cd "$1" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
project="${here}/../ios/App/App.xcodeproj"
dd="${RUNNER_TEMP:-/tmp}/dd-smoke"
result="${RUNNER_TEMP:-/tmp}/smoke.xcresult"
rm -rf "${result}"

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
while :; do
    echo "$(date +%s) $(sysctl -n vm.swapusage 2>/dev/null | sed -nE 's/.*used = ([0-9.]+M).*/\1/p') $(memory_pressure 2>/dev/null | sed -n 's/^System-wide memory free percentage: //p')"
    sleep 10
done >"${out}/memory.txt" 2>/dev/null &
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
# The Swift packages from ci/packages.sh's folder (Capacitor's frameworks, fetched with retries).
xcodebuild test -project "${project}" -scheme AppSmoke -configuration Debug \
    -destination "id=${udid}" -derivedDataPath "${dd}" -resultBundlePath "${result}" \
    -clonedSourcePackagesDirPath "${RUNNER_TEMP:-/tmp}/spm" \
    -parallel-testing-enabled NO -skip-testing:AppUITests/SmokeUITests/testViewFacts \
    -skip-testing:AppUITests/SmokeUITests/testViewFactsSafari -skip-testing:AppUITests/SmokeUITests/testStableButtons \
    -skip-testing:AppUITests/SmokeUITests/testBackgroundTrips -skip-testing:AppUITests/SmokeUITests/testOldBuildSave \
    >"${out}/xcodebuild.log" 2>&1
status=$?
echo "xcodebuild test: exit ${status} after $((SECONDS - start)) s (build and test)"
grep -E '^SMOKE |error:|Test Case .*(passed|failed)|XCTAssert|\*\* TEST' "${out}/xcodebuild.log" | tail -n 80
# No app built for the simulator: nothing after can run (ceo 2026-12-01: run 46638753664, its
# packages not fetched, failed every test after in seconds for 10 minutes); stopped here.
if [ ! -d "${dd}/Build/Products/Debug-iphonesimulator/App.app" ]; then
    tail -n 40 "${out}/xcodebuild.log"
    echo "::error::the app did not build for the simulator (xcodebuild exit ${status}); no test after it run"
    exit 1
fi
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
    env "$@" xcodebuild test-without-building -project "${project}" -scheme AppSmoke \
        -configuration Debug -destination "id=${udid}" -derivedDataPath "${dd}" -resultBundlePath "${r}" \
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
# Before the test's first line, 420 s: xcodebuild installing and launching the test runner, slower
# just after the simulator's restart (run 46555926239: the self-check's runner not yet there at
# 118 s, 7 GB, 0.3 GB in swap; part 1's first line 113 s after its start), and once 259 s after
# the background save (run 46849086452, 走一遍 part 1; the parts after it 40 s).
watchdog() { # watchdog <label> <test> [seconds without a SMOKE line, 120] [result line]
    local log="${out}/$1.log" note="${out}/$1-watchdog.txt" last=-1 n since=$SECONDS beat=$SECONDS quiet=${3:-120} result="${4:-}" told=0 limit
    while sleep 10; do
        # 按鈕不動's 60 minutes (stable_until, epoch s; set for its runs only) are up: stopped.
        if [ -n "${stable_until:-}" ] && [ "$(date +%s)" -ge "${stable_until}" ]; then
            echo "SMOKE $1 watchdog: 按鈕不動's ${stable_minutes} minutes are up; stopping the test. mem: $(mem)" | tee -a "${note}"
            pkill -f "[x]codebuild test-without-building.*SmokeUITests/$2"
            return
        fi
        n=$(grep -c 'SMOKE ' "${log}" 2>/dev/null || true)
        limit=${quiet}
        if [ "${n:-0}" = 0 ] && [ "${limit}" -lt 420 ]; then limit=420; fi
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
restart_sim "the old save and 按鈕不動"
# LOOP (temporary branch only, client 2026-12-06): bg-trips then 走一遍 part 1, 4 rounds; all else skipped.
loop=4
short=1

# The old build's save (testOldBuildSave, the release list's item 16) on its own, after the restart
# (2026-12-05): in the main test's run it came right after testFreshInstallPlaySaveContinue, and its
# first launch, closing the app that test left open, failed ("Failed to terminate"; then "Timed out
# while launching" at 4.3 GB in swap: runs 47510986079, 47524166720, 47531037842). The restart keeps
# the app's data, so the game the main test kept is still there for it.
code=0
if [ "${short}" = 0 ]; then
    run old-save testOldBuildSave || code=$?
    echo "SMOKE old-save: exit ${code}" | tee -a "${out}/old-save.txt"
    warn "${out}/old-save.txt"
else
    echo "SMOKE old-save: not run (the runner short of memory)" | tee -a "${out}/old-save.txt"
fi
if [ "${code}" -ne 0 ]; then
    echo "::error::the old build's save (old-save): xcodebuild exit ${code}"
    grep -E 'FINDING|error:|XCTAssert' "${out}/old-save.log" | tail -n 30
    status=1
fi
xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true

# One run of testStableButtons beside its watchdog: stable_run <label> <link> <required> [part]
# [line: stable-buttons, or walk for client's 走一遍 page]; returns xcodebuild's exit; its SMOKE
# lines (and the watchdog's) in <label>.txt, and all of them in stable.txt (walk.txt for 走一遍).
stable_run() {
    local code=0 dog line="${5:-stable-buttons}" all="${out}/stable.txt"
    [ "${line}" = stable-buttons ] || all="${out}/${line}.txt"
    # The result: the page's last line, or none to run (part 1 without parts goes on: not one).
    watchdog "$1" testStableButtons 120 "STABLE (${line} \\{|skipped:|page has no parts: nothing to run)" &
    dog=$!
    run "$1" testStableButtons TEST_RUNNER_STABLE_LINK="$2" TEST_RUNNER_STABLE_REQUIRED="$3" TEST_RUNNER_STABLE_PART="${4:-}" TEST_RUNNER_STABLE_LINE="${line}" || code=$?
    kill "${dog}" >/dev/null 2>&1 || true
    wait "${dog}" 2>/dev/null || true
    cat "${out}/$1-watchdog.txt" >>"${out}/$1.txt" 2>/dev/null || true
    echo "SMOKE $1: exit ${code} (required $3)" >>"${all}"
    cat "${out}/$1.txt" >>"${all}"
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
    # After a watchdog stop the test runner may still be there.
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame.smoketests.xctrunner >/dev/null 2>&1 || true
    return "${code}"
}
minutes() { awk -v s=$((SECONDS - $1)) 'BEGIN { printf "%.1f", s / 60 }'; }

# 按鈕不動 as a whole (the stand-ins and the parts, with their second tries) has 60 minutes (ceo
# 2026-12-01: run 46588594138's parts 3 and 4 stuck twice each, 81 minutes in all, and the job hit
# its 120 and was cancelled before the background save): then the test running is stopped (the
# watchdog), no part more is started, 按鈕不動 fails, and the screen's measures and the background
# save run as ever.
stable_minutes=60
stable_until=$(($(date +%s) + stable_minutes * 60))
time_up() { [ "$(date +%s)" -ge "${stable_until}" ]; }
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
# Then the gestures (ceo 2026-12-01, for client's 走一遍 page): mobile-diag.js's stand-in
# (stable=gestures) asks for a tap, a double tap, a long press, a drag, a box (held, then dragged)
# and a pinch each way, and judges the pointers it got by the game's own lines; it must pass.
code=0
if [ "${short}" = 0 ]; then
    stable_run gesture-self-check mobile-stable-gestures 1 || code=$?
fi
if [ "${code}" -ne 0 ]; then
    echo "::error::gestures (gesture-self-check): xcodebuild exit ${code}"
    grep -E 'error:|XCTAssert|failed' "${out}/gesture-self-check.log" | tail -n 20
    status=1
fi

# Then client's page in parts (ceo 2026-12-01: about half the whole runs got stuck, in XCUITest or
# the runner, at a different step each time): each part a run of its own on a fresh app. A part
# that did not get to its end (the watchdog stopped it, or the page stopped asking) runs once more;
# its first try's log, lines and screenshots stay, and the summary says it ran again. A part that
# got to its end not ok (a box moved, a tap missed, a wrong reaction) does not run again.
# How many parts: the page's line says ("parts": N, from part 1's run; ceo 2026-12-01, so a page cut
# finer needs no change here); none said: 4. mobile-diag.js has a link for parts 1 to 8.
# WebGL lost in a part (the page's "gpuLost": the step, client #613; ceo 2026-12-01): the runner's,
# so the part runs once more as one that did not get to its end, with the runner's memory when it
# was lost (mobile-diag's "gpu-lost <ms>" against memory.txt); lost again, the part fails. Lost
# with little in swap (under 256 MB): a WARNING too, with RAM and swap, as the app's own GPU memory
# may be the cause, which a phone meets as well. "late" (taps that came a step late) runs nothing
# again and fails nothing; its count goes in the summary.
required=0
[ -f "${here}/../../client/src/lab/stable-buttons.ts" ] && required=1
ram_mb=$(($(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1048576))
result_of() { grep -oE "STABLE ${pline} \\{.*" "${out}/$1.txt" 2>/dev/null | tail -n 1; }
field_of() { result_of "$1" | grep -oE "\"$2\":[0-9]+" | tail -n 1 | cut -d: -f2; }
# The runner's memory when WebGL was lost in <label>'s run: "swap <M> MB, free <p>%", or "".
gpu_mem() {
    local at
    at=$(grep -oE 'gpu-lost [0-9]{13}' "${out}/$1.txt" 2>/dev/null | tail -n 1 | cut -d' ' -f2)
    [ -n "${at}" ] || return 0
    awk -v t=$((at / 1000 + 10)) '$1 <= t { s = $2; sub(/M/, "", s); last = sprintf("swap %.0f MB, free %s", s, $3) } END { print last }' "${out}/memory.txt" 2>/dev/null
}
gpu_note() { # gpu_note <k> <label> <step>: the summary's words and, swap low, the WARNING
    local m swapped w
    m=$(gpu_mem "$2")
    echo "SMOKE $2: WebGL lost at step $3 (the runner then: ${m:-no reading}); once more" >&2
    swapped=$(printf '%s' "${m}" | sed -nE 's/^swap ([0-9]+) MB.*/\1/p')
    if [ -n "${swapped}" ] && [ "${swapped}" -lt 256 ]; then
        w="WARNING: ${ptitle} part $1: WebGL lost at step $3 on a runner with memory to spare (RAM ${ram_mb} MB, ${m}): the app's own GPU memory? A phone may meet it too"
        echo "::warning::${w}" >&2
        echo "${w}" >>"${out}/warnings.txt"
    fi
    printf '第 %s 段 WebGL 掉了（第 %s 步；%s），重跑' "$1" "$3" "${m:-no reading}"
}
# parts_run <line> <links' name> <title> <required> <parts if the page says none>: client's page in
# parts as above (按鈕不動: stable-buttons, mobile-stable-buttons-k; 走一遍: walk, mobile-walk-k);
# what each part did into summary, status 1 on a failure.
parts_run() {
    local pline="$1" plink="$2" ptitle="$3" required="$4" parts="$5" k label t code note said="" lost again late
    # How many parts the page says, from part 1's run, or from its run again when the first did not
    # print it (run 47544758558: part 1 stopped at step 2, ran again, and the count stayed the default).
    page_parts() {
        said=$(grep -oE "STABLE ${pline} \\{.*\"parts\":[0-9]+" "${out}/$1.txt" | head -n 1 | sed -E 's/.*"parts":([0-9]+)$/\1/')
        if [ -n "${said}" ] && [ "${said}" -ge 1 ] && [ "${said}" -le 8 ]; then
            parts=${said}
            note="${note} (the page has ${parts} parts)"
        else
            said=""
        fi
    }
    summary=""
    k=0
    while [ "${k}" -lt "${parts}" ]; do
        k=$((k + 1))
        label="${pline}-${k}"
        if time_up; then
            summary="${summary}part ${k} and after not run (${ptitle}'s ${stable_minutes} minutes were up); "
            echo "::error::${ptitle}: its ${stable_minutes} minutes were up before part ${k}; the parts after not run"
            status=1
            break
        fi
        [ "${short}" = 0 ] && relieve "part ${k}"
        if [ "${short}" = 1 ]; then
            summary="${summary}part ${k} and after not run (the runner short of memory); "
            break
        fi
        t=$SECONDS
        code=0
        stable_run "${label}" "${plink}-${k}" "${required}" "${k}" "${pline}" || code=$?
        note="part ${k} exit ${code} in $(minutes "${t}") min"
        [ "${k}" = 1 ] && page_parts "${label}"
        lost=$(field_of "${label}" gpuLost)
        if [ -n "${lost}" ] || { [ "${code}" -ne 0 ] && ! grep -qE "STABLE ${pline} \\{.*\"done\":true" "${out}/${label}.txt"; }; then
            if [ -n "${lost}" ]; then
                note="${note}, $(gpu_note "${k}" "${label}" "${lost}")"
            else
                echo "SMOKE ${label}: did not get to its end (exit ${code}); once more"
            fi
            [ "${short}" = 0 ] && ! time_up && relieve "part ${k} again"
            if time_up; then
                note="${note}, not run again (${ptitle}'s ${stable_minutes} minutes were up)"
                [ -n "${lost}" ] && code=1
            elif [ "${short}" = 1 ]; then
                note="${note}, not run again (the runner short of memory)"
                [ -n "${lost}" ] && code=1
            else
                t=$SECONDS
                code=0
                stable_run "${label}-again" "${plink}-${k}" "${required}" "${k}" "${pline}" || code=$?
                note="${note}, ran again (第 ${k} 段重跑過): exit ${code} in $(minutes "${t}") min"
                label="${label}-again"
                [ "${k}" = 1 ] && [ -z "${said}" ] && page_parts "${label}"
                again=$(field_of "${label}" gpuLost)
                if [ -n "${again}" ]; then
                    note="${note}, WebGL lost again at step ${again} ($(gpu_mem "${label}")): failed"
                    code=1
                fi
            fi
        fi
        late=$(field_of "${label}" late)
        [ -n "${late}" ] && [ "${late}" -gt 0 ] && note="${note}, ${late} tap(s) came a step late"
        summary="${summary}${note}; "
        if [ "${code}" -ne 0 ]; then
            echo "::error::${ptitle} (part ${k}): xcodebuild exit ${code}"
            grep -E 'error:|XCTAssert|failed' "${out}/${label}.log" | tail -n 20
            status=1
        fi
        if grep -q "STABLE skipped: no ${pline} line" "${out}/${pline}-${k}.txt"; then
            summary="${summary}no page to run (this build has not ${ptitle}'s page); "
            break
        fi
        if grep -q 'STABLE page has no parts' "${out}/${pline}-${k}.txt"; then
            summary="${summary}the page has no parts: all of it was part 1; "
            break
        fi
    done
}
parts_run stable-buttons mobile-stable-buttons 按鈕不動 "${required}" 4
echo "SMOKE stable-buttons parts: ${summary}" | tee -a "${out}/stable.txt"
cat "${out}/stable.txt"
# The watchdogs after this (the background save's) have no 60 minutes.
unset stable_until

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
# Before it, the simulator's widget and background services removed till its next boot (ceo
# 2026-12-01): each Home shows the Home Screen, which woke them, and on a 7 GB runner the background
# save went from 0.3 to 4.3 GB in swap and stuck (46555926239). With 美術 off too (the test turns it
# off for its game): swap at most 0.6–1.5 GB against 2.1–4.4 GB with neither, three pairs, one
# runner each (46565163916, 46576292958); either alone did not do it. Home, app-away and the save
# went as before. Only here: the main smoke test and 按鈕不動 run as they were.
quiet_sim() {
    local l n=0 tried=0
    xcrun simctl spawn "${udid}" launchctl list >"${out}/launchctl.txt" 2>&1
    for l in $(awk 'NR > 1 { print $3 }' "${out}/launchctl.txt" | grep -iE 'chronod|widget|mediaanalysis|itunescloud|siriinference|siriknowledge|routined|searchd|spotlight|healthd|screentime|photoanalysis|suggestd|news|fitness|mobilecal|calaccessd|parsec|knowledgeconstruction|duetexpert|biome|intelligenceplatform|gamecontroller|tipsd|weatherd|appstored|amsaccountsd|assistantd|homed|managedsettings'); do
        tried=$((tried + 1))
        if xcrun simctl spawn "${udid}" launchctl remove "${l}" >/dev/null 2>&1; then n=$((n + 1)); else echo "SMOKE could not remove ${l}"; fi
    done
    echo "SMOKE the simulator's widget and background services: ${n} of ${tried} removed ($(wc -l <"${out}/launchctl.txt" | tr -d ' ') in launchctl's list); $(mem)" | tee -a "${out}/restarts.txt"
    [ "${n}" -gt 0 ] || echo "::warning::the simulator's widget and background services were not removed: the background save runs with them"
}
short=0
for i in $(seq 1 "${loop}"); do
    relieve "bg-trips round ${i}"
    [ "${short}" = 1 ] && { echo "SMOKE round ${i}: the runner short of memory, stopped"; break; }
    quiet_sim
    code=0
    watchdog "bg-trips-${i}" testBackgroundTrips 300 'SMOKE +[0-9.]+s done( *$|, [0-9]+ finding)' &
    dog=$!
    run "bg-trips-${i}" testBackgroundTrips || code=$?
    kill "${dog}" >/dev/null 2>&1 || true
    wait "${dog}" 2>/dev/null || true
    echo "SMOKE round ${i} bg-trips: exit ${code}" | tee -a "${out}/rounds.txt"
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame >/dev/null 2>&1 || true
    xcrun simctl terminate "${udid}" com.edwardleeee.wargame.smoketests.xctrunner >/dev/null 2>&1 || true
    relieve "走一遍 part 1 round ${i}"
    [ "${short}" = 1 ] && { echo "SMOKE round ${i}: the runner short of memory, stopped"; break; }
    code=0
    pline=walk
    stable_run "walk-1-round${i}" mobile-walk-1 1 1 walk || code=$?
    ms=$(grep -oE 'walk-detail \{"step":2,"id":"start".*' "${out}/walk-1-round${i}.txt" | grep -oE '"ms":[0-9]+' | head -n 1)
    stuck=$(grep -m 1 -oE 'FAILED: .*' "${out}/walk-1-round${i}.txt")
    card=$(grep -oE "label: '(載入|準備|在等)[^']*'" "${out}/walk-1-round${i}.log" | sort -u | tr '\n' ' ')
    # client 2026-12-06: the walk line's "slow" field each round ([] when nothing was slow).
    slow=$(grep -oE '"slow":\[[^]]*\]' "${out}/walk-1-round${i}.txt" | tail -n 1)
    [ -n "${slow}" ] || slow=$(grep -oE '"slow":\[[^]]*\]' "${out}/walk-1-round${i}.log" | tail -n 1)
    echo "SMOKE round ${i} walk-1: exit ${code}; 開始 ${ms:-no detail}; slow ${slow:-not in the line}; ${stuck:-no FAILED line}; card: ${card:-none}" | tee -a "${out}/rounds.txt"
    [ "${code}" -ne 0 ] && status=1
done
cat "${out}/rounds.txt"
exit "${status}"
code=0
[ "${short}" = 0 ] && relieve "bg-trips"
if [ "${short}" = 0 ]; then
    quiet_sim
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

# 走一遍 (ceo 2026-12-01): client's page of the real game in parts (?test=1&walk=k&res=0.5; 1 the
# camera and choosing, 2 the economy and building, 3 training and groups, 4 a fight, 5 towns, 6 a
# siege, the castle and the end screen, 7 the tutorial), each part a new game, run as 按鈕不動's
# parts are (restart when short, watchdog, gpuLost once more, "parts" from the page), with 60
# minutes of its own. Only asked for (SMOKE_WALK=1: a dispatched run's input) until it runs
# steadily; then before each release, maybe as a job of its own (the job has 120 minutes).
walk_summary=""
if [ "${SMOKE_WALK:-}" = 1 ] && [ "${short}" = 0 ]; then
    walk_required=0
    ls "${here}/../../client/src/lab/"walk*.ts >/dev/null 2>&1 && walk_required=1
    stable_minutes=60
    stable_until=$(($(date +%s) + stable_minutes * 60))
    parts_run walk mobile-walk 走一遍 "${walk_required}" 7
    walk_summary=${summary}
    echo "SMOKE walk parts: ${walk_summary}" | tee -a "${out}/walk.txt"
    unset stable_until
fi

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
        # Each test's count of timed-out UI queries let pass in its waits (ceo 2026-12-02), and
        # how long the main test's game took to open.
        echo "UI queries timed out in waits, by test; the game's opening:"
        echo
        echo '```'
        grep -ohE "UI queries timed out [0-9]+ time\(s\) in .*|WARNING: UI queries timed out .*|the game opened: .*" "${out}"/*.txt 2>/dev/null | sort | uniq -c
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
        if [ -n "${walk_summary}" ]; then
            echo "走一遍 (client's walk page, SMOKE_WALK=1):"
            echo
            echo '```'
            grep -E 'parts:|STABLE walk \{|STABLE step|watchdog' "${out}/walk.txt" 2>/dev/null | tail -n 200
            echo '```'
            echo
        fi
        echo "The web view's screen (mobile-view):"
        echo
        echo '```'
        cat "${out}/facts.txt" 2>/dev/null
        echo '```'
    } >>"${GITHUB_STEP_SUMMARY}"
fi
exit "${status}"
