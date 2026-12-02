# Local authenticated FieldTrack QA

From the repository root, start a dedicated local Docker-compatible Colima profile named `fieldtrack-qa`, then run `bash tools/redesign-qa/start.sh`. The script prints the disposable directory. It uses loopback ports 55421 (API), 55422 (database), and 55424 (local mail), applies the checked-in migrations and seed, then prepares four fixture accounts. Generated credentials and Supabase keys stay in the private temporary directory. The script does not use a linked project.

Use the printed directory as `qa_dir`. Start the web app in one terminal:

```sh
set -a
. "$qa_dir/web.env"
set +a
npm run dev -- --hostname 127.0.0.1 --port 3102
```

Run browser checks from the root in another terminal with Playwright and Chrome installed:

```sh
QA_WORKFLOWS=1 node tools/redesign-qa/walkthrough.cjs "$qa_dir"
```

Set `PLAYWRIGHT_MODULE` to an existing Playwright module path if Playwright is installed outside the repository. Set `QA_ROLE` to `employee`, `manager`, or `admin` to capture a specific role. `QA_ROLE=workflows-only QA_WORKFLOWS=1` runs only the mutation flow. The mutation flow creates a new synthetic visit attachment and approved trip on each run.

For Android use a disposable emulator installation and `adb reverse tcp:3000 tcp:3102` plus `adb reverse tcp:55421 tcp:55421` for signed evidence URLs with the localhost development server setting. Use developer credentials only from the generated file. During a foreground Fresh GPS request, inject the selected store’s longitude followed by latitude with `adb -s emulator-5558 emu geo fix -87.6196 41.8975`. Repeat commands while the request is active if the emulator still displays its default fix. Use the app distance and accuracy fields and the server visit record to verify receipt. The Android emulator supplies simulated GPS.

To stop the stack, pass the same directory and dedicated Docker socket to `npx --yes supabase@3.4.0 stop --workdir "$qa_dir"`. Retained Docker volumes contain only synthetic records.


Set `QA_ACCEPTANCE=1 QA_CONTROLS=1 QA_KEYBOARD=1` for responsive screenshots, initially visible control inventory and the skip-link keyboard assertion. Provide `QA_AXE_PATH` pointing to a local axe-core script to scan light and dark themes. Run `QA_ROLE=checkin-only QA_CHECKIN=1` for authenticated check-in with simulated browser GPS. This requires an unused approved QA trip (created by `QA_WORKFLOWS=1`) and no active visit for the employee. It creates a real visit in the disposable database and verifies the timer after reload. For a timer-only check, set `QA_ROLE=active-timer-only QA_ACTIVE_TIMER=1` when the disposable employee already has an active visit.

Set `QA_ROLE=interactions-only QA_INTERACTIONS=1` for the manager approval dialog keyboard flow and the report chart alternative. With `QA_ACCEPTANCE=1 QA_AXE_PATH=/path/to/axe.min.js`, this also captures and scans the open dialog.

For V3 overview, chart and export regression checks, run `node tools/redesign-qa/v3-overview.cjs "$qa_dir"` against the disposable web server. Set `QA_BASE_URL` for a different loopback port, `PLAYWRIGHT_MODULE` for a standalone Playwright installation and `QA_AXE_PATH` to enable the two-theme accessibility scans.
