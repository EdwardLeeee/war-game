#!/usr/bin/env bash
# The app's Swift packages (Capacitor's frameworks, binaries from GitHub's releases) resolved into
# ${RUNNER_TEMP}/spm, which every xcodebuild here then uses (-clonedSourcePackagesDirPath), up to 4
# tries 30 s apart (ceo 2026-12-01): the download fails now and then, badResponseStatusCode(618),
# four times on 2026-12-01 (runs 46564842524, 46605123149, 46638753664, 46620842636), each a whole
# job lost to the network. Run after `npx cap sync ios`, which writes the packages' list.
#   mobile/ci/packages.sh <the folder with App.xcodeproj>
set -uo pipefail

cd "$1" || exit 1
spm="${RUNNER_TEMP:-/tmp}/spm"
log="${RUNNER_TEMP:-/tmp}/packages.log"
for i in 1 2 3 4; do
    if xcodebuild -resolvePackageDependencies -project App.xcodeproj -scheme App \
        -clonedSourcePackagesDirPath "${spm}" >"${log}" 2>&1; then
        echo "Swift packages resolved (try ${i}) into ${spm}"
        exit 0
    fi
    why=$(grep -m1 -oE "badResponseStatusCode\([0-9]+\)|failed downloading '[^']*'|error: .*" "${log}" | head -n 1 | head -c 200)
    echo "::warning::Swift packages not resolved (try ${i} of 4): ${why:-see the log}"
    [ "${i}" -lt 4 ] && sleep 30
done
tail -n 30 "${log}"
echo "::error::Swift packages not resolved after 4 tries (the network, not the app): run the job again"
exit 1
