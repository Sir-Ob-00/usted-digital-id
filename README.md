# USTED Digital ID

**Design and Implementation of a Secure Digital Student Identification and Verification System Using Dynamically Expiring QR Codes**

This BSc Information Technology Education project implements the student, verifier and administrator workflows in Sections 6, 9, 10 and 11 of the proposal. It is a mobile-first HTML5, CSS3 and vanilla JavaScript application backed by Node.js, Express and MongoDB.

## Local setup

Use Node.js 22.12+ (Node 24 LTS recommended), npm, Git, and a MongoDB replica set. Docker Compose provides an optional local MongoDB instance. Run these commands from the project directory.

```sh
npm ci
docker compose up -d
docker compose exec mongo mongosh --quiet --eval 'rs.initiate({_id:"rs0", members:[{_id:0,host:"localhost:27017"}]})'
docker compose ps
cp .env.example .env
node -e "const {generateKeyPairSync}=require('node:crypto'); console.log(Buffer.from(generateKeyPairSync('ec',{namedCurve:'prime256v1'}).privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'))"
```

Run the replica-set initialisation once per new database volume. Wait for MongoDB to report healthy. Paste the generated key into `QR_PRIVATE_KEY_BASE64` in `.env`. If you already have a MongoDB replica set or managed cluster, set its URI in `MONGO_URI` and skip Docker. The Compose database uses loopback and is for local development.

```sh
npm run setup -- --demo
npm start
```

Open [http://localhost:3000](http://localhost:3000). The demo setup adds synthetic records and an illustrative portrait. All three demo accounts use `USTED-Demo-2026!`.

| Username | Demo workflow |
| --- | --- |
| `student.demo` | View Ama Mensah’s digital card and live QR countdown. |
| `verifier.demo` | Choose a checkpoint, start the camera and scan the student’s QR. On acceptance, compare the displayed portrait with the presenter. |
| `admin.demo` | Open **Verification logs** to find the attempt. Use distinct browser profiles or devices to sign in as different roles concurrently. |

Use a second display to present the QR to the verifier camera. A phone connecting from another device needs an HTTPS URL with a certificate trusted by that phone. To demonstrate with phones, configure a test HTTPS endpoint as below and use synthetic data.

## Administration

Administrators land on **Overview**. The sidebar (a compact navigation grid on phones) links to Students, Accounts and Verification logs. Quick actions open the existing Add student and CSV import forms directly.

`GET /api/admin/summary` requires an enabled administrator session. It returns full database totals for all students and Active students, today's verification and acceptance counts, and the latest six attempts across all dates. Today runs from 00:00 UTC inclusive to the next 00:00 UTC exclusive, matching the log date filters. Unknown student numbers are shown as a dash. Counts are refreshed whenever Overview is opened; they are not limited by list pagination.

- **Students** supports searching, creation, updates, Hall (Opoku Ware, Atwima or Autonomy), Campus, Nationality, card-validity Start year/End year, all four enrolment statuses and JPEG/PNG/WebP photo uploads up to 2 MB. The server converts valid photos to JPEG and strips metadata. The profile is saved before the photo upload. If the photo fails, the editor shows the failure and can retry on the same record.
- **Batch import** takes UTF-8 CSV with headers `number,name,programme,status` in any order. The download in the dashboard provides a blank template. `demo/students.csv` is a worked example. Valid rows are saved independently, and the result lists the CSV line and reason for each failed row. Imports create profiles. Use **Create login** next to a student to provision their account.
- **Accounts** supports local role assignment, enable/disable, password reset and a one-to-one student profile link. Updates revoke previous sessions. A signed-in administrator cannot demote or disable their own account.
- **Verification logs** supports UTC dates, checkpoint name, verifier username, exact student number and outcome, with counts for the filtered results. The application exposes no update or deletion route for verification logs. Administrative changes also produce separate append-only events.

## Student digital ID

The read-only student card follows the physical card reference: approved crest at the top left, the full university name in burgundy, a dark green Student Identity Card strip and a pale blue background. Student details sit on the left and the protected portrait (or missing-photo fallback) stays in a rounded frame on the right at every width, including 320 pixels. Responsive clamp() sizes preserve readable text and allow long profiles to grow vertically. The white QR panel follows immediately below. The saved profile includes Hall, Campus, Nationality and a card-validity year range alongside name, student number, programme/department, status and photo. Missing metadata on older records is displayed as Not specified. The reference photograph is not included in app assets. The QR has a separate white scan area with additional clear space. Both the countdown ring and remaining-seconds text use the same server-issued expiry, server time and existing request-time compensation. The ring changes in discrete seconds and needs no animation, including with reduced motion enabled.

Expired codes are hidden and their image source removed before requesting the next code. Temporary failures show a retry action and retry automatically after five seconds; inactive enrolment remains blocked and expired sessions return to sign-in. Signing and the 30-second validity remain server-controlled. Browser coverage includes 1440, 375 and 320 pixel viewport widths, long fields, missing/failed photos, countdown synchronization, automatic refresh, delayed/failed refresh without stale images, recovery, inactive status and session expiry.

## Mobile verifier

The verifier uses a full-width mobile preview with a visual QR alignment guide. Detection still reads the entire video frame. The selected checkpoint stays visible and is locked while the camera is starting, scanning or submitting an attempt. Start/Stop controls are large touch targets; the optional torch is shown only when the live track reports toggle support.

Results use the API outcome with a heading and explanation. Accepted results show the existing student details and protected photo; rejected results never render student details. **Scan next student** clears the result and restarts with the same checkpoint. Startup and submission guards prevent repeated taps from creating duplicate requests. Results are cleared after 60 seconds, and the original verifier-specific photo access rules remain in force.

Browser tests exercise a 390 x 844 phone viewport, every outcome, acceptance photos, rejected-result privacy, repeated scan-again taps, connection failures, supported/unsupported torch capabilities, failed toggles and camera/torch cleanup. The complete suite passed 20 tests with Chrome and a temporary MongoDB 8.2 replica set. Physical-phone HTTPS testing is still required for camera permission prompts, rear-camera selection, autofocus, real QR recognition at different distances and lighting, and actual torch hardware on supported Android/iOS browsers. Camera tests use simulated tracks and a canvas QR fixture.

### Student profile metadata

The existing create/update student endpoints persist `hall`, `campus`, `nationality`, `validityStartYear` and `validityEndYear` in MongoDB and expose them through the administrator list and signed-in student's card. New admin forms prefill only Campus (Kumasi) and Nationality (Ghanaian). Hall has exactly three choices and initially no selection; validity years remain blank. Editing loads saved values and leaves missing legacy values blank.

Metadata is optional for backward compatibility. Unspecified stored fields are returned as null and shown as Not specified on the card. Omitted properties in an API update preserve existing values; explicit empty metadata values clear them. Both years must be absent/blank together or supplied as four-digit years from 1000 to 9999, with End year at least Start year. Card validity is a printed profile range, separate from QR expiry. No validity or hall is assigned automatically, and the existing four-column CSV format is unchanged. No database migration or new index is required.

## Design decisions

| Area | Implementation |
| --- | --- |
| Authentication | Local username/password with salted scrypt and hashed, eight-hour server-side sessions. Cookies are HttpOnly and SameSite=Strict, with Secure cookies under HTTPS. The application rechecks role and account version on each protected request and checks Origin on writes. |
| Signed QR | ES256 via JOSE. The payload contains the issuer, opaque MongoDB student reference, random credential ID, issuance and expiry. The browser receives a PNG representation and expiry metadata. The token is eligible during the server-side interval from issuance inclusive to expiry exclusive, exactly 30 seconds. |
| Single use and audit | MongoDB enforces unique credential IDs via the replay collection’s primary key. A transaction couples token consumption and the audit insert. The transaction also serialises the Active-status check with profile updates. Retryable write conflicts are handled by the MongoDB driver. TTL indexes remove expired replay/session documents asynchronously. Expiry is checked independently of TTL cleanup. |
| Outcomes | Accepted, expired, invalid, already used, inactive and suspended. Status blocks a credential even if it was issued while the student was active. The transaction checks expiry again after database work before returning an accepted decision. Previously issued codes expire independently. |
| Photographs | Students can read only their own photo. A verifier can fetch a photo for their own accepted attempt for 60 seconds while the profile remains Active. Admins have managed access. The application does not publish photos as static files. |
| Checkpoints | Comma-separated `CHECKPOINTS` defines selectable checkpoint names. Verifiers choose their location before scanning, and the server validates it. The system records historical checkpoint names; it does not infer location from device data. |
| Logging | Logs capture time, authenticated verifier, checkpoint, outcome and a student reference when the signed credential identifies one. Malformed authorised scans are logged. Requests rejected by authentication or origin checks are not verification attempts. Database failure produces a service error instead of an access decision. |
| Physical entry | Staff compare photographs and make the entry decision. A QR copied within its live window may be presented before the original is scanned, so visual matching still matters. The proposal supplied no approved fallback procedure. Add the institution’s approved procedure to staff operating instructions when provided. |

The MongoDB setup creates unique student-number and username indexes, enrolment-status and audit-query indexes, and TTL indexes. For the status-check transaction and browser camera requirements, see the [MongoDB transaction documentation](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/) and [MDN camera documentation](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).

## Institutional server or cloud deployment

1. Run `npm ci --omit=dev` on the host. Use a fresh, authenticated MongoDB replica set or managed cluster with TLS and backups. Initialise indexes with `npm run setup` using a deployment credential with schema privileges.
2. Set `NODE_ENV=production`, the exact HTTPS `APP_ORIGIN`, `MONGO_URI`, a production database name and a separately generated signing key. Use a secret manager or protected environment variables. Synchronise system clocks and use the same signing key across instances. Replacing the key invalidates current QR credentials.
3. Terminate TLS at the institutional or cloud reverse proxy. Redirect HTTP to HTTPS at the proxy and overwrite forwarded headers. Set `TRUST_PROXY_HOPS` to the number of trusted hops and limit direct access to the Node port. Use `BIND_HOST=0.0.0.0` only where your platform or private network requires it.
4. Set `BOOTSTRAP_ADMIN_USERNAME` and `BOOTSTRAP_ADMIN_PASSWORD` temporarily and run `npm run setup -- --admin`. Remove the bootstrap secrets from the runtime environment after provisioning. Use a separate runtime MongoDB credential. Permit find and insert on `verification_logs`, insert on `admin_audit`, find/insert/update on mutable collections as required, and remove only on `sessions` for sign-out. Database operators manage backups and the institution-approved log retention policy. Configure shared sign-in throttling at the proxy for multi-instance deployments.
5. Start with `npm start`. USTED identity integration awaits the institution’s provider configuration, authorised access, stable account identifiers and agreed role mapping. This build uses local authentication. Provision only authorised staff and verified student profiles.

No secrets or real student records are included. The repository is local and can be pushed to an authorised private Git remote.

## Tests

```sh
npm test
npx playwright install chromium
BROWSER_TEST=1 npm test
```

The suite uses a temporary real MongoDB replica set. It downloads MongoDB 7.0.24 on first use. Set `MONGOMS_VERSION` for a supported platform binary or set `TEST_MONGO_URI` to a dedicated test replica set; the suite creates and drops a uniquely named test database. The optional browser test uses FFmpeg and Chromium. Set `CHROMIUM_PATH` to use an existing browser. See [TEST-EVIDENCE.md](TEST-EVIDENCE.md) for measured results and remaining physical-device work.

## Repository layout and entry points

Run all npm commands from the project root. The frontend and API still share one Express server; there is no frontend build or separate development server. `npm start`, `npm run setup -- --demo`, `npm run setup -- --admin` and `npm test` retain their command syntax. On Windows PowerShell with script execution disabled, use `npm.cmd` in place of `npm`.

- `frontend/index.html`, `frontend/styles/` and `frontend/js/` contain the unchanged interface. `main.js` initializes pages, `api.js` owns same-origin `/api` calls, `auth.js` binds sign-in/sign-out, and student, verifier and admin modules own their workflows. `ui.js` shares identity and notice rendering. The CSV template remains available at `/student-import.csv`, and Express serves the installed scanner at `/vendor/jsqr.js`.
- `backend/src/app.js` configures Express, security middleware, routes, static files and errors. `backend/src/server.js` loads configuration, connects MongoDB, starts listening and handles shutdown. Environment validation lives in `config/environment.js`.
- `routes/` defines endpoints and middleware; `controllers/` translates HTTP data and responses; `services/` implements authentication, student credentials, verifier scans, student administration, accounts and log filtering. `services/core.js` shares signing, password and identity primitives. `validators/requests.js` shares profile, ID, pagination and date validation; `middleware/auth.js` validates sessions and roles.
- `backend/src/db/connection.js` requires a replica set, `indexes.js` creates indexes, `setup.js` is the database setup entry point and `seed.js` supplies synthetic demo data. Tests are in `backend/test/`.

Direct entry point paths changed from `src/server.js` and `src/setup.js` to `backend/src/server.js` and `backend/src/db/setup.js`. The root npm scripts already use the new paths. Environment variables, API contracts, database collections and Compose configuration are unchanged.

For the canvas camera fixture in PowerShell:

```powershell
$env:BROWSER_TEST='1'
$env:CAMERA_STREAM_FIXTURE='1'
npm.cmd test
```
