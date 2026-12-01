import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { encodeAttendancePhoto } from "./absensi/attendance-photo";

export function EmployeeFaceEnrollment({ onEnroll }: { onEnroll: (photo: string, consentConfirmed: boolean) => Promise<void> }) {
  const [configuration, setConfiguration] = useState<"checking" | "ready" | { error: string }>("checking");
  const [configurationAttempt, setConfigurationAttempt] = useState(0);
  const [consent, setConsent] = useState(false);
  const [camera, setCamera] = useState<"idle" | "opening" | "on" | "capturing">("idle");
  const [photo, setPhoto] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);

  const releaseCamera = useCallback(() => {
    generation.current += 1;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);
  useEffect(() => releaseCamera, [releaseCamera]);
  useEffect(() => {
    const controller = new AbortController();
    async function checkConfiguration() {
      try {
        const response = await fetch("/api/admin/employees/face-enrollment", {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok && result.ok === true) {
          setConfiguration("ready");
        } else {
          setConfiguration({ error: typeof result.error === "string" ? result.error : "Konfigurasi pendaftaran wajah tidak dapat diperiksa." });
        }
      } catch {
        if (!controller.signal.aborted) setConfiguration({ error: "Konfigurasi pendaftaran wajah tidak dapat diperiksa. Periksa koneksi lalu coba lagi." });
      }
    }
    void checkConfiguration();
    return () => controller.abort();
  }, [configurationAttempt]);

  function changeConsent(checked: boolean) {
    setConsent(checked);
    if (!checked) {
      releaseCamera();
      setCamera("idle");
      setPhoto(null);
      setError("");
    }
  }

  async function startCamera() {
    if (!consent || saving) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Kamera memerlukan browser yang mendukung akses kamera melalui HTTPS atau localhost.");
      return;
    }
    releaseCamera();
    const attempt = generation.current;
    setPhoto(null);
    setCamera("opening");
    try {
      const opened = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } });
      if (attempt !== generation.current || !video.current) {
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = opened;
      video.current.srcObject = opened;
      await video.current.play();
      if (attempt === generation.current) setCamera("on");
    } catch (failure) {
      if (attempt !== generation.current) return;
      releaseCamera();
      setCamera("idle");
      setError(failure instanceof DOMException && failure.name === "NotAllowedError"
        ? "Izin kamera ditolak. Izinkan kamera di pengaturan browser, lalu coba lagi."
        : "Kamera tidak dapat dibuka. Coba lagi.");
    }
  }

  async function takePhoto() {
    if (!consent || camera !== "on" || !video.current?.videoWidth || !video.current.videoHeight) return;
    const attempt = generation.current;
    setCamera("capturing");
    setError("");
    try {
      const captured = await encodeAttendancePhoto(video.current);
      if (attempt !== generation.current) return;
      releaseCamera();
      setCamera("idle");
      setPhoto(captured);
    } catch (failure) {
      if (attempt !== generation.current) return;
      setCamera("on");
      setError(failure instanceof Error ? failure.message : "Foto tidak dapat diambil.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!consent || !photo || saving) return;
    setSaving(true);
    setError("");
    try {
      await onEnroll(photo, consent);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Pendaftaran wajah gagal.");
    } finally {
      setSaving(false);
    }
  }

  if (configuration !== "ready") {
    return <div className="modal-form employee-face-form">
      {configuration === "checking"
        ? <p role="status">Memeriksa konfigurasi pendaftaran wajah…</p>
        : <>
          <p className="form-error" role="alert">{configuration.error}</p>
          <div className="button-row">
            <button className="secondary-button" type="button" onClick={() => {
              setConfiguration("checking");
              setConfigurationAttempt((attempt) => attempt + 1);
            }}>Periksa lagi</button>
          </div>
        </>}
    </div>;
  }

  return (
    <form className="modal-form employee-face-form" onSubmit={submit}>
      <label className="employee-face-consent">
        <input type="checkbox" checked={consent} disabled={saving} onChange={(event) => changeConsent(event.target.checked)} />
        <span>Saya sudah memastikan identitas karyawan dan mendapat persetujuannya untuk mengirim foto ke layanan pendaftaran wajah.</span>
      </label>
      <div className="employee-face-preview" hidden={!photo && camera !== "on" && camera !== "capturing"}>
        <video ref={video} aria-label="Pratinjau kamera pendaftaran" autoPlay muted playsInline hidden={Boolean(photo)} />
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="Foto wajah untuk pendaftaran" />
        )}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="button-row">
        {camera === "on" || camera === "capturing" ? (
          <button className="secondary-button" type="button" disabled={camera === "capturing"} onClick={takePhoto}>
            {camera === "capturing" ? "Mengambil foto…" : "Ambil foto"}
          </button>
        ) : (
          <button className="secondary-button" type="button" disabled={!consent || saving || camera === "opening"} onClick={startCamera}>
            {camera === "opening" ? "Membuka kamera…" : photo ? "Foto ulang" : "Aktifkan kamera"}
          </button>
        )}
        <button className="primary-button" type="submit" disabled={!consent || !photo || saving}>
          {saving ? "Mendaftarkan…" : "Daftarkan wajah"}
        </button>
      </div>
    </form>
  );
}
