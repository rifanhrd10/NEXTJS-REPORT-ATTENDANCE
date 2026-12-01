# API Mobile Absensi Karyawan v1

Base path: `/api/v1/mobile`. Every JSON response includes `ok`; error responses also include `code`, `error`, and `requestId`. Protected calls accept an opaque `Authorization: Bearer <accessToken>` for native clients or secure `HttpOnly` cookies for the PWA.

## Authentication flow

1. Provision a 6–12 digit employee PIN from the admin employee form.
2. Login with employee code, PIN, and device identity.
3. Native apps keep access/refresh tokens only in OS-backed secure storage. Never use SharedPreferences, AsyncStorage, logs, analytics, URLs, or WebView localStorage.
4. PWA clients rely on `HttpOnly`, `SameSite=Strict` cookies and store only a non-secret random device ID.
5. Refresh before the 15-minute access token expires. Refresh tokens rotate and expire after 30 days.
6. Web logout revokes the employee's sessions on that browser only, then another employee can sign in there. A browser with an active session cannot be claimed by another employee. Native app logout does not release the device registration. Disabling an employee or changing its PIN revokes every mobile session.

### Login

```http
POST /api/v1/mobile/auth/login
Content-Type: application/json
```

```json
{
  "code": "1002",
  "pin": "628194",
  "device": {
    "id": "android:installation-uuid",
    "platform": "android",
    "attestationToken": "provider-token"
  }
}
```

Native response contains `accessToken`, `refreshToken`, `tokenType`, `expiresIn`, and `refreshExpiresIn`. Profile responses deliberately omit birth date and credential material. Web responses set cookies instead of exposing token values.

### Refresh

```http
POST /api/v1/mobile/auth/refresh
Authorization: Bearer <refreshToken>
Content-Type: application/json

{}
```

A native client may alternatively send `{ "refreshToken": "..." }`. The prior access and refresh values become invalid after successful rotation.

### Logout

```http
POST /api/v1/mobile/auth/logout
Authorization: Bearer <accessToken>
```

### Current profile

```http
GET /api/v1/mobile/me
Authorization: Bearer <accessToken>
```

## Attendance

### Today

```http
GET /api/v1/mobile/attendance/today
Authorization: Bearer <accessToken>
```

Optional `date=YYYY-MM-DD` is validated semantically. Without it, the server resolves an open overnight check-in or the currently active dated roster, otherwise the employee outlet date. `phase` is `belum_masuk`, `sudah_masuk`, or `sudah_pulang`. The response also includes the dated `assignment`, approved `absence`, and relevant `outlet` when present.

The employee web app checks the current schedule when opening **Absensi**. It keeps the camera and submit controls hidden when check-in is blocked by a missing assignment, a scheduled day off, or an approved absence. **Periksa lagi** reloads the latest schedule without signing in again. An open check-in can still proceed to checkout.

### Monthly attendance history

```http
GET /api/v1/mobile/attendance/history?month=2026-07
Authorization: Bearer <accessToken>
```

`month` uses `YYYY-MM` and defaults to the current month in the employee’s home outlet timezone. Future months are rejected. The response returns `month` and `rows` for the authenticated employee only, newest `date` first. Empty days and future work dates are omitted. Each row includes `status` (`complete`, `missing-in`, `missing-out`, `rejected`, `leave`, `permission`, or `sick`), `lateMinutes`, and nullable `checkIn` and `checkOut` objects with `time` and `timezone`. This replaces `periodStart` for attendance history; payroll dates are unchanged.

### Verify before submitting (web)

`POST /api/v1/mobile/attendance/verify` takes the same capture payload as Submit. The server checks the current roster, attendance state, and assigned outlet radius before calling the face provider. An accepted location returns `location: { outletName, distance }` and `face: { verified: boolean, message?: string }`. Only a verified face includes `expiresAt`. If GPS, the photo, enrollment, or the provider cannot be verified, no attendance record or private evidence is written.

The server retains only a short-lived verification digest and score in D1; the photo remains in browser memory until **Kirim absensi**. Submit the same capture and `clientEventId` from the same session before expiry. The server rechecks schedule and location and verifies that the photo and capture details match. Native API clients continue to verify evidence during Submit.

### Submit

```http
POST /api/v1/mobile/attendance/submit
Authorization: Bearer <accessToken>
Content-Type: application/json
```

```json
{
  "type": "Masuk",
  "clientEventId": "018f69d7-2be1-7af4-b944-001122334455",
  "capturedAt": "2026-08-12T01:23:00.000Z",
  "latitude": -6.127036,
  "longitude": 106.909974,
  "accuracy": 18,
  "facePhoto": "data:image/jpeg;base64,..."
}
```

Rules:

- `clientEventId` is a persistent idempotency key. Retrying the same event returns the original record.
- Web sessions need a matching, unexpired verification for a new event. `422 VERIFICATION_REQUIRED` means the capture must be verified again before submitting.
- Evidence must be JPEG/WebP and decode to at most 300 KiB. The employee web app encodes JPEG before upload, with a longest side of at most 640 pixels and a storage payload limit of 96 KiB. It reduces quality or dimensions only if the previous pass exceeds that limit. Existing evidence and the public API limit are unchanged.
- Capture time must be within five minutes of server time. Server receive time is authoritative.
- Check-in requires a working dated roster and uses only its assigned active outlet. Checkout stays tied to the open check-in outlet, including cross-outlet assignments.
- `distance + accuracy` must fit the outlet radius, and accuracy must not exceed 150 metres.
- The roster's start/end snapshot and assigned outlet timezone determine the work date and shift, including overnight shifts. No roster, an off day, an approved absence, or a closed payroll day blocks check-in.
- One mobile check-in and one mobile checkout per employee/work date are enforced by D1 unique indexes.
- An open break must end before checkout. Use the mobile payroll actions described below.
- Client claims such as `faceVerified`, `faceStatus`, shift, outlet, lateness, salary, or deduction are ignored because they are not accepted fields.
- Production requires a configured external face/liveness provider. The provider—not the UI—sets `biometricStatus`.
- Evidence is stored in private R2; API responses never return base64 evidence.

If the network drops after the employee chooses **Kirim absensi**, the web outbox may retry the exact verified payload and idempotency key. It remains pending until the server accepts it. A capture past its verification deadline requires fresh camera/GPS evidence.

The web outbox sends optional `employeeId` as a guard against stale captures after an account change. The authenticated session always supplies the record's employee; a mismatched `employeeId` returns `409 ATTENDANCE_ACCOUNT_CHANGED`.

### Employee operations

All use the same authenticated mobile session; employee identity cannot be supplied to impersonate another employee.

- `GET/POST /api/v1/mobile/roster`: dated assignments, safe counterpart choices, change notifications, and swap creation/acceptance/rejection/cancellation. See [roster contract](roster-operations.md).
- `GET/POST /api/v1/mobile/requests`: own requests, balances, correction roster choices, creation, and cancellation. `/requests/{requestId}/attachment` accepts private PDF/JPEG/PNG uploads and authenticated retrieval/deletion. See [request contract](workforce-requests.md).
- `GET/POST /api/v1/mobile/payroll`: own overtime, breaks, locked slips, overtime submission/cancellation, and break start/end.
- `GET /api/v1/mobile/payroll/slips/{slipId}/print`: private printable slip, including immutable original amounts and signed adjustments. See [payroll contract](payroll-operations.md).

Employee login remains **employee code + provisioned PIN**, not birth date. Online and local credentials are separate database records; these changes do not provision a production login.

## Device integrity boundary

Android/iOS integrations must send provider-issued attestation tokens (Play Integrity, App Attest, or an equivalent verifier supported by the configured backend). Production native login fails closed without a configured verification provider. Web clients cannot provide hardware-grade attestation; use managed-device/access-policy controls where this assurance is mandatory.

## Admin face enrollment

In **Karyawan**, a Super Admin or HR Admin selects **Daftarkan wajah** for an active employee. Verify the identity in person and confirm the employee's consent before opening the camera. Capture or retake the photo, then confirm submission. The application does not save this photo as attendance evidence.

The dialog calls `GET /api/admin/employees/face-enrollment` before opening the camera. The role-restricted check returns `503 FACE_ENROLLMENT_NOT_CONFIGURED` if `FACE_ENROLLMENT_URL`, `FACE_VERIFICATION_URL`, or `FACE_VERIFICATION_API_KEY` is missing. A `200` confirms configuration is present, not that the provider has been contacted; the check sends no photo and returns no credentials.

`POST /api/admin/employees/face-enrollment` requires the admin session, same origin, and `{ employeeId, photo, consentConfirmed: true }`. The server sends `{ employeeId, photo }` to `FACE_ENROLLMENT_URL` using `FACE_VERIFICATION_API_KEY`. Configure this on the same provider account as `FACE_VERIFICATION_URL`: both endpoints must use the same internal employee IDs and references. The enrollment response must contain `{ employeeId, enrolled: true }` with the matching ID, or `{ employeeId, enrolled: false }` to reject. The provider must validate photo quality and support idempotent create-only enrollment, without replacing an existing reference on a retry.

The application marks the employee `Terdaftar` only after a matching confirmation. It audits the admin, employee, and consent confirmation without the photo. Missing configuration, rejection, or a mismatched provider response does not change employee status. Master-data saves cannot set or clear enrollment status. Manage provider reference retention and removal under the organisation's biometric-data policy.

## Biometric boundary

The browser camera is capture UX only. It never proves identity or liveness. `FACE_VERIFICATION_URL` receives `{ employeeId, photo }` and must return `{ verified: boolean, score?: number }`. Provider errors fail attendance rather than silently approving it. Raw evidence retention defaults to 90 days and is configurable through `EVIDENCE_RETENTION_DAYS`.

## Common errors

- `INVALID_CREDENTIALS` — code or PIN mismatch.
- `RATE_LIMITED` — too many login attempts; respect `Retry-After`.
- `TOKEN_EXPIRED` / `INVALID_REFRESH_TOKEN` — refresh or require login.
- `DEVICE_NOT_TRUSTED` / `ATTESTATION_NOT_CONFIGURED` — native integrity failure.
- `STALE_CAPTURE` — take fresh GPS and camera evidence.
- `VERIFICATION_REQUIRED` — complete both checks again for this capture.
- `OUT_OF_RADIUS` — location uncertainty exceeds outlet radius.
- `SHIFT_NOT_MATCHED` — server time is outside configured shift detection windows.
- `CHECK_IN_REQUIRED`, `CHECK_IN_EXISTS`, `CHECK_OUT_EXISTS`, `CHECK_IN_EXPIRED` — attendance state conflict.
- `FACE_NOT_ENROLLED`, `FACE_REJECTED`, `FACE_PROVIDER_NOT_CONFIGURED` — biometric failure.
- `STORAGE_UNAVAILABLE` — private evidence storage unavailable.

See `docs/openapi.yaml` for request and response schemas.
