# API Mobile Absensi Karyawan v1

Base path: `/api/v1/mobile`. Every JSON response includes `ok`; error responses also include `code`, `error`, and `requestId`. Protected calls accept an opaque `Authorization: Bearer <accessToken>` for native clients or secure `HttpOnly` cookies for the PWA.

## Authentication flow

1. Provision a 6–12 digit employee PIN from the admin employee form.
2. Login with employee code, birth date, PIN, and device identity.
3. Native apps keep access/refresh tokens only in OS-backed secure storage. Never use SharedPreferences, AsyncStorage, logs, analytics, URLs, or WebView localStorage.
4. PWA clients rely on `HttpOnly`, `SameSite=Strict` cookies and store only a non-secret random device ID.
5. Refresh before the 15-minute access token expires. Refresh tokens rotate and expire after 30 days.
6. Logout revokes the server session. Disabling an employee or changing its PIN revokes every mobile session.

### Login

```http
POST /api/v1/mobile/auth/login
Content-Type: application/json
```

```json
{
  "code": "1002",
  "birthDate": "10/10/1995",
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

Optional `date=YYYY-MM-DD` is validated semantically. Without it, the server uses the employee outlet timezone. `phase` is `belum_masuk`, `sudah_masuk`, or `sudah_pulang`.

### Salary-period history

```http
GET /api/v1/mobile/attendance/history?periodStart=2026-07-29
Authorization: Bearer <accessToken>
```

`periodStart` must be a valid calendar date on day 14 or 29. Rows are always scoped to the authenticated employee.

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
- Evidence must be JPEG/WebP and decode to at most 300 KiB.
- Capture time must be within five minutes of server time. Server receive time is authoritative.
- Server selects the nearest active outlet for check-in. Checkout is tied to the open check-in outlet.
- `distance + accuracy` must fit the outlet radius, and accuracy must not exceed 150 metres.
- Server selects the configured shift in the configured outlet timezone and handles shifts crossing midnight.
- One mobile check-in and one mobile checkout per employee/work date are enforced by D1 unique indexes.
- Client claims such as `faceVerified`, `faceStatus`, shift, outlet, lateness, salary, or deduction are ignored because they are not accepted fields.
- Production requires a configured external face/liveness provider. The provider—not the UI—sets `biometricStatus`.
- Evidence is stored in private R2; API responses never return base64 evidence.

Offline clients may queue the exact payload and idempotency key locally, but must display it as pending until the server accepts it. A queued capture older than five minutes is rejected and requires fresh camera/GPS evidence.

## Device integrity boundary

Android/iOS integrations must send provider-issued attestation tokens (Play Integrity, App Attest, or an equivalent verifier supported by the configured backend). Production native login fails closed without a configured verification provider. Web clients cannot provide hardware-grade attestation; use managed-device/access-policy controls where this assurance is mandatory.

## Biometric boundary

The browser camera is capture UX only. It never proves identity or liveness. `FACE_VERIFICATION_URL` receives `{ employeeId, photo }` and must return `{ verified: boolean, score?: number }`. Provider errors fail attendance rather than silently approving it. Raw evidence retention defaults to 90 days and is configurable through `EVIDENCE_RETENTION_DAYS`.

## Common errors

- `INVALID_CREDENTIALS` — code, birth date, or PIN mismatch.
- `RATE_LIMITED` — too many login attempts; respect `Retry-After`.
- `TOKEN_EXPIRED` / `INVALID_REFRESH_TOKEN` — refresh or require login.
- `DEVICE_NOT_TRUSTED` / `ATTESTATION_NOT_CONFIGURED` — native integrity failure.
- `STALE_CAPTURE` — take fresh GPS and camera evidence.
- `OUT_OF_RADIUS` — location uncertainty exceeds outlet radius.
- `SHIFT_NOT_MATCHED` — server time is outside configured shift detection windows.
- `CHECK_IN_REQUIRED`, `CHECK_IN_EXISTS`, `CHECK_OUT_EXISTS`, `CHECK_IN_EXPIRED` — attendance state conflict.
- `FACE_NOT_ENROLLED`, `FACE_REJECTED`, `FACE_PROVIDER_NOT_CONFIGURED` — biometric failure.
- `STORAGE_UNAVAILABLE` — private evidence storage unavailable.

See `docs/openapi.yaml` for request and response schemas.
