# Verification and test evidence

## Environment

Tests ran on 26 November 2026 on x86-64 Linux, Node.js 24.22.3 and a disposable single-node MongoDB 7.0.24 replica set. Express, the test client and MongoDB ran in the same workspace. Requests used HTTP on loopback. The project uses HTTPS for a deployed service.

`npm run setup -- --demo` and the normal server entry point were also exercised against a clean demo database. The landing page and the demo student sign-in each returned HTTP 200.

All nine automated tests passed with the simulated camera stream enabled. The production dependency audit reported zero known vulnerabilities at the time of the run.

## Functional coverage

| Area | Evidence |
| --- | --- |
| Connected verification | Decoded the actual QR PNG with jsQR, passed it to the verifier API, received the matching student and photo, and located the attempt through the administrator’s filtered log. |
| Access boundaries | Checked unauthenticated and wrong-role requests, attempts to change a student card, direct photo restrictions, foreign origins and revoked account sessions. |
| Freshness and signature | Accepted at issuance plus 29,999 ms, rejected at 30,000 ms, rejected a future issuance and rejected an altered signature. Checked malformed JSON handling. |
| Live enrolment | Suspended, Deferred and Graduated blocked pre-issued credentials. Inactive students could not obtain new credentials. |
| Atomic consumption | In a burst of 12 submissions of one QR credential, one succeeded and eleven returned already used. Each had a distinct audit record. |
| Administration | Checked duplicate and invalid CSV rows, searchable imported profiles, image upload, local account provisioning and session revocation after a role change. |
| Audit | Confirmed filtering by checkpoint, verifier, outcome and student number. Confirmed no raw credential in the audit document, an entry for each concurrent attempt and no audit deletion API. |

## Turnaround

The benchmark measured 50 sequential, successful verifier API requests after five warm-up requests. The interval ran from sending the verifier HTTP request to reading its full response, including session/role lookup, signature and time checks, MongoDB status check, replay consumption and committed audit insert. The benchmark excluded QR issuance, camera acquisition/decoding, photo loading and off-host network delays.

| Samples | Mean | 95th percentile | Maximum |
| --- | --- | --- | --- |
| 50 | 5.06 ms | 6.33 ms | 17.90 ms |

The measured average was below the proposal’s one-second target for this loopback setup.

## Browser and campus checks

The bundled headless Chromium 158.0.8127.0 reported `NotSupportedError` for its native virtual-camera interface. The browser test can instead inject a canvas-backed MediaStream at the browser camera boundary by setting `CAMERA_STREAM_FIXTURE=1`. This test mode still exercises the video element, JavaScript QR decoding, the live backend and the three application interfaces. The passing 390 × 844 Chromium run verified automatic QR refresh, scan acceptance and photo display, the exact attempt in the administrator log, and simulated permission denial and missing-camera states. No fixture is included in the production frontend.

To exercise Chromium’s virtual camera on a workstation, install FFmpeg and Playwright Chromium and run `BROWSER_TEST=1 npm test`. A trusted HTTPS test deployment and physical devices are needed to check Android Chrome, iPhone Safari and Firefox with actual camera permission prompts, rear-camera selection, torch availability, glare/dim lighting, and on-campus network timings. The proposed under-one-second target still needs a representative campus measurement.

## In-place refactor validation — 26 November 2026

Everything above this section is the original historical evidence, preserved without rewriting its measurements. The following results are a separate Windows run, not a replacement or a controlled performance comparison.

Environment: Windows x64, Node.js 22.18.0, npm 11.10.0, installed MongoDB 8.2.5 running as a disposable single-node replica set, and Google Chrome 158.0.8127.38 through Playwright. No real student data or existing MongoDB database was used. The lockfile and environment placeholders were retained.

### Commands and outcomes

Commands were run from the repository root in PowerShell. Inspection included `rg --files`, `Get-Content` for source, tests, configuration and documentation, and `node --version` (22.18.0).

| Command | Result |
| --- | --- |
| `npm --version`; `npm test` | PowerShell rejected `npm.ps1` under its execution policy. Used `npm.cmd` thereafter. |
| `npm.cmd ci` | Initial sandboxed installation stalled; stopped it. |
| `npm.cmd test` before changing source | Failed before test execution: missing `mongodb-memory-server/index.js` while dependencies were incomplete. No baseline pass was claimed at this point. |
| `npm.cmd ci --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000` | Failed with npm's “Exit handler never called” error. |
| `npm.cmd ci --cache .tmp/npm-cache --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000` | Sandbox registry requests failed with EACCES. Retried with network permission: packages downloaded, but the MongoDB postinstall download stalled. Stopped redundant downloads after finding installed MongoDB. |
| `node --test --test-concurrency=1 test/app.test.js` | Original source/test run initially blocked by the default MongoDB cache write permission. A retry with `MONGOMS_DOWNLOAD_DIR` set to `.tmp/mongodb-binaries` began a 599.7 MB download; replaced this with the installed binary. |
| Original test command with installed MongoDB | Revealed that the existing fixture passed Linux-only `--nounixsocket` on Windows. It was rejected by mongod. Made the fixture flag conditional on platform; no application assertions changed. |
| `node --test --test-concurrency=1 .tmp/baseline.test.mjs` | Ran a temporary copy of the original tests against the still-untouched original `src/` files, with only that platform fixture correction: **8 passed, 0 failed, 1 browser test skipped**. Mean 13.04 ms, p95 16.45 ms, max 23.72 ms for 50 warm samples. This baseline recovery happened after initial refactor edits, before removing original files. |
| `$env:MONGOMS_DISABLE_POSTINSTALL='1'; npm.cmd ci --cache .tmp/npm-cache --offline --no-audit --no-fund` | First attempt hit EBUSY from the pending installer. After stopping its processes, rerun succeeded: **151 packages installed**, exit 0. Skipping this optional binary download does not skip any application install/build step. |
| `npm.cmd test` during implementation | Caught missing controller aliases, then a missing frontend DOM helper import. Corrected both. Backend checks passed before the browser correction. |
| `Get-ChildItem backend,frontend -Recurse -Filter *.js \| ForEach-Object { node --check $_.FullName }` | All files passed syntax checks, exit 0. Also checked every relative module import resolves. |
| `node .tmp/smoke.mjs` | Temporary harness started an isolated replica set and invoked the actual root `npm run setup -- --demo` and `npm start` scripts using the npm CLI. Final run passed, exit 0. Setup completed, server started, `/`, `/vendor/jsqr.js`, `/student-import.csv` and student sign-in all returned **HTTP 200**. |
| `npm.cmd test \| Tee-Object -FilePath .tmp/final-test.tap` after removing old folders | **9 passed, 0 failed, 0 skipped**, 20.975 seconds. Includes the complete three-role browser flow and static asset checks. Final benchmark: 50 samples, mean **16.84 ms**, p95 **24.36 ms**, max **25.26 ms**. |

Installed binary and browser settings used for the successful test command:

```powershell
$env:MONGOMS_SYSTEM_BINARY='C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe'
$env:MONGOMS_SYSTEM_BINARY_VERSION_CHECK='false'
$env:MONGOMS_RUNTIME_DOWNLOAD='false'
$env:BROWSER_TEST='1'
$env:CAMERA_STREAM_FIXTURE='1'
$env:CHROMIUM_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
npm.cmd test | Tee-Object -FilePath .tmp/final-test.tap
```

The first three settings were also used for the recovered baseline and setup/start harness. The version check was disabled explicitly because this run used installed MongoDB 8.2.5 instead of the suite's default downloadable 7.0.24. These settings are test-environment overrides, not project startup requirements. `.tmp/` contains ignored local caches and disposable validation artifacts.

The setup/start smoke harness supplied a temporary generated signing key and `_demo` database through environment variables, and cleaned up its process tree and replica set. An initial smoke attempt caught an invalid base64 key generated from a PEM string; the README's existing key-generation command had the same issue and now wraps the PEM in `Buffer.from(...)`. A subsequent sandboxed smoke run passed all HTTP checks but Windows blocked child-process cleanup; rerunning with process-cleanup permission exited successfully. The remaining server from that earlier attempt was stopped explicitly.

### Preserved behavior and remaining checks

The full browser test signs in as the student, displays and refreshes the real QR, feeds that image through a canvas-backed camera MediaStream, decodes it with the served scanner library, signs in as the verifier, accepts the scan and loads the portrait, then signs in as the administrator and locates the exact attempt. It also checks camera denial and missing-camera handling. API tests retain expiry, future issuance, signature tampering, malformed-body auditing, live status, twelve-way atomic replay consumption, scoped photographs, row-level CSV errors, accounts and filtered logs. Added asset assertions verify the HTML, CSS, all browser modules, scanner library and CSV template load from Express.

Native camera/FFmpeg, physical devices, trusted deployed HTTPS and campus timings were not exercised; the available canvas camera fixture was used. Docker Compose was not run because Docker was unavailable; the installed MongoDB binary provided the required replica set. The default MongoDB 7.0.24 download was not completed. There is no new production vulnerability-audit result in this run.

Startup commands are unchanged: `npm run setup -- --demo`, `npm run setup -- --admin`, `npm start`, and `npm test`, all from the root. Direct Node entry paths changed to `backend/src/server.js` and `backend/src/db/setup.js`. One Express process still serves both the frontend and `/api`; no build step or frontend server was introduced.

## Torch investigation — 27 November 2026

The public HTML, `/js/verifier.js`, `/js/main.js` and `/styles/style.css` at `https://usted-digital-id.onrender.com/` each returned HTTP 200 and matched repository commit `6bc470c` after newline normalization. The deployed torch was already defined in HTML line 44, shown by the capability check in deployed verifier.js line 109, hidden/reset in lines 33–36, and toggled by the handler in lines 132–139. No deployed revision endpoint was available; this verifies the served assets, not the deployment's complete backend revision. No deployment was changed during this investigation.

The original capability check used truthiness, which mishandles boolean lists such as `[false]`. Capability-read exceptions also stopped scanning, concurrent toggles could overlap, and a pending toggle could restore stale state after Stop camera. The local fix supports legacy boolean `true` and lists containing both `true` and `false`, requires a live track with `applyConstraints`, isolates optional capability failures, serializes toggles, checks reported settings when available, and ignores stale completions after stopping. Stop, scan completion, track end and logout reset the control. The preferred rear-facing camera request remains unchanged.

Added `backend/test/torch.test.js`: Playwright loads the actual frontend and scanner library from Express with stub API responses and canvas camera tracks. Five groups cover supported boolean/list capabilities, mobile visibility, successful on/off constraints, unsupported/missing/throwing capability reads, rejected/ignored constraints, continued scan submission, Stop camera, pending requests, restart, scan completion, ended tracks and logout. This simulates hardware torch behavior; it does not prove a physical LED can be controlled.

Using the same installed MongoDB and Chrome paths documented above:

```powershell
$env:MONGOMS_SYSTEM_BINARY='C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe'
$env:MONGOMS_SYSTEM_BINARY_VERSION_CHECK='false'
$env:MONGOMS_RUNTIME_DOWNLOAD='false'
$env:BROWSER_TEST='1'
$env:CAMERA_STREAM_FIXTURE='1'
$env:CHROMIUM_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
npm.cmd test
```

Final result: **15 passed, 0 failed, 0 skipped** (10 top-level tests, including 5 nested torch tests), 29.342 seconds. The original three-role real-QR browser test passed. An initial focused torch run exposed a fixture state shared across camera restarts; the fixture now initializes each new track's torch setting separately, and the final full run passed. Historical measurements above remain unchanged.

The reported phone behavior was not reproduced on a physical phone. Confirm the selected live track's `getCapabilities().torch`, `getSettings().facingMode`, `getSettings().torch`, track state and any capability-read errors using Chrome remote inspection while the preview is active. Also capture phone model, OS and Chrome versions, the torch element's hidden/computed-display state and loaded `/js/verifier.js`. A phone flashlight alone does not establish browser torch support. Physical LED toggling, camera selection and real-device HTTPS behavior remain to be verified after deployment.
