export type D1PreparedStatementLike = {
  bind: (...values: unknown[]) => D1PreparedStatementLike;
  run: () => Promise<{ meta?: { changes?: number } }>;
  all: <T>() => Promise<{ results?: T[] }>;
  first: <T>() => Promise<T | null>;
};

export type D1DatabaseLike = {
  prepare: (query: string) => D1PreparedStatementLike;
  batch: (statements: D1PreparedStatementLike[]) => Promise<unknown[]>;
};

export type R2ObjectBodyLike = {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
};

export type R2BucketLike = {
  delete(key: string): Promise<void>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | Blob | ReadableStream | string,
    options?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> },
  ): Promise<unknown>;
};

export type AttendanceRuntimeEnv = {
  DB?: D1DatabaseLike;
  EVIDENCE?: R2BucketLike;
  [key: string]: unknown;
};

const runtime = globalThis as typeof globalThis & {
  __ATTENDANCE_RUNTIME_ENV__?: AttendanceRuntimeEnv;
  process?: { env?: Record<string, string | undefined> };
};

export function setAttendanceRuntimeEnv(env: AttendanceRuntimeEnv) {
  runtime.__ATTENDANCE_RUNTIME_ENV__ = env;
}

async function runtimeEnv() {
  return runtime.__ATTENDANCE_RUNTIME_ENV__ ?? {};
}

export async function getD1() {
  const env = await runtimeEnv();
  if (!env.DB) {
    throw new Error("Database binding DB belum tersedia.");
  }
  return env.DB;
}

export async function getEvidenceBucket() {
  const env = await runtimeEnv();
  return env.EVIDENCE ?? null;
}

export async function getEnvString(name: string) {
  const env = await runtimeEnv();
  const binding = env[name];
  if (typeof binding === "string" && binding.trim()) return binding.trim();
  const processValue = runtime.process?.env?.[name];
  return processValue?.trim() || null;
}

export async function isProductionRuntime() {
  const environment = await getEnvString("APP_ENV");
  return environment === "production" || runtime.process?.env?.NODE_ENV === "production";
}
