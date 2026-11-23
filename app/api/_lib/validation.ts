import { ApiProblem } from "./http";

type TextOptions = { max?: number; min?: number; pattern?: RegExp; optional?: boolean };
type NumberOptions = { max?: number; min?: number; optional?: boolean };

export function stringField(
  object: Record<string, unknown>,
  key: string,
  options: TextOptions & { optional: true },
): string | undefined;
export function stringField(
  object: Record<string, unknown>,
  key: string,
  options?: TextOptions,
): string;
export function stringField(
  object: Record<string, unknown>,
  key: string,
  options: TextOptions = {},
): string | undefined {
  const value = object[key];
  if (value == null && options.optional) return undefined;
  if (typeof value !== "string") {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} harus berupa teks.`, { field: key });
  }
  const normalized = value.trim();
  if (normalized.length < (options.min ?? 1) || normalized.length > (options.max ?? 255)) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} memiliki panjang yang tidak valid.`, { field: key });
  }
  if (options.pattern && !options.pattern.test(normalized)) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} memiliki format yang tidak valid.`, { field: key });
  }
  return normalized;
}

export function adminUsernameField(object: Record<string, unknown>) {
  return stringField(object, "username", {
    max: 64,
    pattern: /^[A-Za-z0-9_-]+$/,
  }).toLowerCase();
}

export function numberField(
  object: Record<string, unknown>,
  key: string,
  options: NumberOptions & { optional: true },
): number | undefined;
export function numberField(
  object: Record<string, unknown>,
  key: string,
  options?: NumberOptions,
): number;
export function numberField(
  object: Record<string, unknown>,
  key: string,
  options: NumberOptions = {},
): number | undefined {
  const value = object[key];
  if (value == null && options.optional) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} harus berupa angka.`, { field: key });
  }
  if (options.min != null && value < options.min) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} terlalu kecil.`, { field: key });
  }
  if (options.max != null && value > options.max) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} terlalu besar.`, { field: key });
  }
  return value;
}

export function booleanField(
  object: Record<string, unknown>,
  key: string,
  options: { optional: true },
): boolean | undefined;
export function booleanField(
  object: Record<string, unknown>,
  key: string,
  options?: { optional?: boolean },
): boolean;
export function booleanField(
  object: Record<string, unknown>,
  key: string,
  options: { optional?: boolean } = {},
): boolean | undefined {
  const value = object[key];
  if (value == null && options.optional) return undefined;
  if (typeof value !== "boolean") {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} harus berupa boolean.`, { field: key });
  }
  return value;
}

export function enumField<const T extends readonly string[]>(
  object: Record<string, unknown>,
  key: string,
  allowed: T,
  options: { optional: true },
): T[number] | undefined;
export function enumField<const T extends readonly string[]>(
  object: Record<string, unknown>,
  key: string,
  allowed: T,
  options?: { optional?: boolean },
): T[number];
export function enumField<const T extends readonly string[]>(
  object: Record<string, unknown>,
  key: string,
  allowed: T,
  options: { optional?: boolean } = {},
): T[number] | undefined {
  const value = options.optional
    ? stringField(object, key, { optional: true })
    : stringField(object, key);
  if (value == null) return undefined;
  if (!allowed.includes(value as T[number])) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} tidak dikenali.`, {
      allowed,
      field: key,
    });
  }
  return value as T[number];
}

export function isoDateTimeField(
  object: Record<string, unknown>,
  key: string,
  options: { optional: true },
): Date | undefined;
export function isoDateTimeField(
  object: Record<string, unknown>,
  key: string,
  options?: { optional?: boolean },
): Date;
export function isoDateTimeField(
  object: Record<string, unknown>,
  key: string,
  options: { optional?: boolean } = {},
): Date | undefined {
  const value = stringField(object, key, { max: 64, optional: options.optional });
  if (value == null) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} harus berupa ISO-8601 UTC.`, { field: key });
  }
  return date;
}

export function dateKeyField(value: string, field = "date") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiProblem(422, "INVALID_FIELD", `${field} harus berformat YYYY-MM-DD.`, { field });
  }
  const parts = value.split("-").map(Number);
  const year = parts[0]!;
  const month = parts[1]!;
  const day = parts[2]!;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new ApiProblem(422, "INVALID_FIELD", `${field} bukan tanggal kalender yang valid.`, { field });
  }
  return value;
}

export function birthDateField(value: string) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value)) {
    throw new ApiProblem(422, "INVALID_FIELD", "birthDate harus berformat dd/mm/yyyy.", { field: "birthDate" });
  }
  const parts = value.split("/").map(Number);
  const day = parts[0]!;
  const month = parts[1]!;
  const year = parts[2]!;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new ApiProblem(422, "INVALID_FIELD", "birthDate bukan tanggal kalender yang valid.", { field: "birthDate" });
  }
  return value;
}

export function timeField(value: string, field: string) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new ApiProblem(422, "INVALID_FIELD", `${field} harus berformat HH:mm.`, { field });
  }
  return value;
}

export function arrayField(object: Record<string, unknown>, key: string, max = 1000) {
  const value = object[key];
  if (!Array.isArray(value) || value.length > max) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} harus berupa array dengan maksimal ${max} item.`, { field: key });
  }
  return value;
}
