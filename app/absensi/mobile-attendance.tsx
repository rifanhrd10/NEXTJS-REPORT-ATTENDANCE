"use client";

import { FormEvent, useEffect, useRef, useState } from "react";

type MobileStep = "login" | "home" | "success";
type AttendanceMode = "Masuk" | "Pulang";

const employeeProfile = {
  name: "Dina Prameswari",
  code: "EMP-001",
  position: "Kasir",
  outlet: "Outlet Sudirman",
  address: "Jl. Jend. Sudirman, Jakarta",
  shift: "Shift 1",
  shiftTime: "08:00 - 16:00",
  outletLat: -6.2088,
  outletLng: 106.8456,
  radius: 120,
};

const initialChecks = {
  blink: false,
  turn: false,
  smile: false,
};

function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
) {
  const earthRadius = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * rad) *
      Math.cos(lat2 * rad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nowLabel() {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(new Date());
}

export function MobileAttendance() {
  const [step, setStep] = useState<MobileStep>("login");
  const [employeeCode, setEmployeeCode] = useState("EMP-001");
  const [password, setPassword] = useState("123456");
  const [loginError, setLoginError] = useState("");
  const [mode, setMode] = useState<AttendanceMode>("Masuk");
  const [checks, setChecks] = useState(initialChecks);
  const [cameraReady, setCameraReady] = useState(false);
  const [faceStatus, setFaceStatus] = useState("Belum validasi");
  const [locationStatus, setLocationStatus] = useState("Belum ambil lokasi");
  const [distance, setDistance] = useState<number | null>(null);
  const [note, setNote] = useState("Login untuk mulai absensi hari ini.");
  const [submittedAt, setSubmittedAt] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const allChecksPassed = Object.values(checks).every(Boolean);
  const facePassed = cameraReady && allChecksPassed;
  const locationPassed = distance !== null && distance <= employeeProfile.radius;
  const canSubmit = facePassed && locationPassed;

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (employeeCode.toUpperCase() !== "EMP-001" || password !== "123456") {
      setLoginError("Kode karyawan atau password demo salah.");
      return;
    }
    setLoginError("");
    setStep("home");
    setNote("Lengkapi verifikasi wajah dan lokasi sebelum menekan tombol absen.");
  }

  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: 720, height: 720 },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraReady(true);
      setFaceStatus("Kamera aktif, lanjutkan liveness.");
    } catch {
      setFaceStatus("Kamera gagal dibuka.");
      setNote("Izinkan akses kamera dari browser untuk verifikasi wajah.");
    }
  }

  function verifyFace() {
    if (!cameraReady) {
      setFaceStatus("Nyalakan kamera dulu.");
      return;
    }
    if (!allChecksPassed) {
      setFaceStatus("Liveness belum lengkap.");
      return;
    }
    setFaceStatus("Wajah dan liveness valid.");
  }

  function useDemoLocation() {
    const simulatedDistance = Math.round(
      distanceMeters(
        employeeProfile.outletLat + 0.0002,
        employeeProfile.outletLng + 0.00012,
        employeeProfile.outletLat,
        employeeProfile.outletLng,
      ),
    );
    setDistance(simulatedDistance);
    setLocationStatus(`Valid dalam radius, ${simulatedDistance} m dari outlet.`);
  }

  function getLocation() {
    if (!navigator.geolocation) {
      setLocationStatus("GPS tidak tersedia di browser ini.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const measuredDistance = Math.round(
          distanceMeters(
            position.coords.latitude,
            position.coords.longitude,
            employeeProfile.outletLat,
            employeeProfile.outletLng,
          ),
        );
        setDistance(measuredDistance);
        setLocationStatus(
          measuredDistance <= employeeProfile.radius
            ? `Valid dalam radius, ${measuredDistance} m dari outlet.`
            : `Di luar radius, ${measuredDistance} m dari outlet.`,
        );
      },
      () => setLocationStatus("Lokasi gagal diambil. Pastikan izin lokasi aktif."),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
  }

  function submitAttendance() {
    if (!canSubmit) {
      setNote("Absensi belum bisa dikirim. Lengkapi wajah dan lokasi dulu.");
      return;
    }
    setSubmittedAt(nowLabel());
    setStep("success");
    setNote("Absensi berhasil direkam.");
  }

  return (
    <main className="mobile-attendance-page">
      <section className="phone-frame" aria-label="Aplikasi absensi mobile">
        <div className="phone-status">
          <span>09:41</span>
          <span>LTE 100%</span>
        </div>

        {step === "login" ? (
          <section className="mobile-login-screen">
            <div className="mobile-brand">
              <div className="mobile-logo">AC</div>
              <p>Attendance Control</p>
            </div>
            <div className="mobile-login-copy">
              <h1>Welcome Back</h1>
              <p>Sign in untuk melanjutkan absensi karyawan</p>
            </div>
            <form className="mobile-login-form" onSubmit={handleLogin}>
              <label>
                Kode karyawan
                <input
                  value={employeeCode}
                  onChange={(event) => setEmployeeCode(event.target.value)}
                  inputMode="text"
                />
              </label>
              <label>
                Password
                <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type="password"
                />
              </label>
              {loginError ? <p className="mobile-error">{loginError}</p> : null}
              <button className="mobile-primary" type="submit">
                Sign In
              </button>
              <small>Demo: EMP-001 / 123456</small>
            </form>
          </section>
        ) : null}

        {step === "home" ? (
          <section className="mobile-home-screen">
            <header className="mobile-header">
              <div>
                <span>Halo,</span>
                <h1>{employeeProfile.name}</h1>
              </div>
              <button className="mobile-avatar" onClick={() => setStep("login")} type="button">
                DP
              </button>
            </header>

            <article className="mobile-shift-card">
              <span>{employeeProfile.outlet}</span>
              <h2>{employeeProfile.shift}</h2>
              <p>{employeeProfile.shiftTime}</p>
              <small>{employeeProfile.address}</small>
            </article>

            <div className="mobile-segment">
              {(["Masuk", "Pulang"] as const).map((item) => (
                <button
                  className={mode === item ? "active" : ""}
                  key={item}
                  onClick={() => setMode(item)}
                  type="button"
                >
                  {item}
                </button>
              ))}
            </div>

            <div className="mobile-camera">
              <video ref={videoRef} autoPlay muted playsInline />
              {!cameraReady ? <span>Face scan</span> : null}
            </div>

            <div className="mobile-actions">
              <button onClick={startCamera} type="button">
                Kamera
              </button>
              {(["blink", "turn", "smile"] as const).map((key) => (
                <button
                  className={checks[key] ? "active" : ""}
                  key={key}
                  onClick={() => setChecks((value) => ({ ...value, [key]: !value[key] }))}
                  type="button"
                >
                  {key === "blink" ? "Kedip" : key === "turn" ? "Toleh" : "Senyum"}
                </button>
              ))}
            </div>

            <button className="mobile-outline" onClick={verifyFace} type="button">
              Validasi wajah
            </button>

            <div className="mobile-check-grid">
              <article className={facePassed ? "ok" : ""}>
                <span>Wajah</span>
                <strong>{faceStatus}</strong>
              </article>
              <article className={locationPassed ? "ok" : ""}>
                <span>Lokasi</span>
                <strong>{locationStatus}</strong>
              </article>
            </div>

            <div className="mobile-actions two">
              <button onClick={getLocation} type="button">
                Ambil GPS
              </button>
              <button onClick={useDemoLocation} type="button">
                Demo outlet
              </button>
            </div>

            <p className="mobile-note">{note}</p>
            <button className="mobile-submit" onClick={submitAttendance} type="button">
              Absen {mode}
            </button>
          </section>
        ) : null}

        {step === "success" ? (
          <section className="mobile-success-screen">
            <div className="success-mark">OK</div>
            <h1>Absensi berhasil</h1>
            <p>
              {mode} tercatat untuk {employeeProfile.name} pada {submittedAt}.
            </p>
            <div className="success-summary">
              <span>Outlet</span>
              <strong>{employeeProfile.outlet}</strong>
              <span>Shift</span>
              <strong>{employeeProfile.shiftTime}</strong>
              <span>Status</span>
              <strong>Wajah dan lokasi valid</strong>
            </div>
            <button className="mobile-primary" onClick={() => setStep("home")} type="button">
              Kembali
            </button>
          </section>
        ) : null}
      </section>
    </main>
  );
}
