import type {
  ApiAdmin,
  ApiEmployee,
  ApiOutlet,
  ApiPosition,
  ApiRegion,
  ApiShiftKey,
} from "../../../db/attendance-store";
import { ApiProblem } from "./http";
import {
  adminUsernameField,
  arrayField,
  birthDateField,
  enumField,
  numberField,
  stringField,
  timeField,
} from "./validation";

const IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const ADMIN_ROLES = ["Super Admin", "HR Admin", "Outlet Manager"] as const;
const ACTIVE_STATUS = ["Aktif", "Nonaktif"] as const;

function objectItem(value: unknown, field: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiProblem(422, "INVALID_FIELD", `${field} harus berupa object.`, { field });
  }
  return value as Record<string, unknown>;
}

function identifier(object: Record<string, unknown>, key = "id") {
  return stringField(object, key, { max: 64, pattern: IDENTIFIER_PATTERN });
}

function shiftValue(value: unknown, field: string) {
  const shift = objectItem(value, field);
  return {
    end: timeField(stringField(shift, "end", { max: 5 }), `${field}.end`),
    name: stringField(shift, "name", { max: 80 }),
    start: timeField(stringField(shift, "start", { max: 5 }), `${field}.start`),
  };
}

function shiftsValue(value: unknown) {
  const shifts = objectItem(value, "shifts");
  return {
    shift1: shiftValue(shifts.shift1, "shifts.shift1"),
    shift2: shiftValue(shifts.shift2, "shifts.shift2"),
  } satisfies Record<ApiShiftKey, { end: string; name: string; start: string }>;
}

function timezoneValue(object: Record<string, unknown>) {
  const timezone = stringField(object, "timezone", { max: 80 });
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format();
  } catch {
    throw new ApiProblem(422, "INVALID_FIELD", "timezone tidak dikenali.", { field: "timezone" });
  }
  return timezone;
}

function coordinateValue(object: Record<string, unknown>, key: string, min: number, max: number) {
  const raw = stringField(object, key, { max: 32 });
  const parsed = Number(raw.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new ApiProblem(422, "INVALID_FIELD", `${key} berada di luar rentang.`, { field: key });
  }
  return String(parsed);
}

function parseOutlet(value: unknown): ApiOutlet {
  const outlet = objectItem(value, "outlets[]");
  return {
    address: stringField(outlet, "address", { max: 500 }),
    id: identifier(outlet),
    latitude: coordinateValue(outlet, "latitude", -90, 90),
    longitude: coordinateValue(outlet, "longitude", -180, 180),
    name: stringField(outlet, "name", { max: 160 }),
    radius: numberField(outlet, "radius", { max: 5_000, min: 10 }),
    regionId: stringField(outlet, "regionId", { max: 64, pattern: IDENTIFIER_PATTERN }),
    shifts: shiftsValue(outlet.shifts),
    shiftDetectionWindowMinutes: numberField(
      outlet,
      "shiftDetectionWindowMinutes",
      { max: 720, min: 15 },
    ),
    status: enumField(outlet, "status", ACTIVE_STATUS),
    timezone: timezoneValue(outlet),
  };
}

function parseRegion(value: unknown): ApiRegion {
  const region = objectItem(value, "regions[]");
  return {
    code: stringField(region, "code", { max: 32, pattern: /^[A-Za-z0-9_-]+$/ }).toUpperCase(),
    dailyBaseSalary: numberField(region, "dailyBaseSalary", { max: 100_000_000, min: 0 }),
    id: identifier(region),
    name: stringField(region, "name", { max: 160 }),
    status: enumField(region, "status", ACTIVE_STATUS) ?? "Aktif",
  };
}

function parsePosition(value: unknown): ApiPosition {
  const position = objectItem(value, "positions[]");
  return {
    id: identifier(position),
    name: stringField(position, "name", { max: 120 }),
    status: enumField(position, "status", ACTIVE_STATUS) ?? "Aktif",
  };
}

function parseEmployee(value: unknown): ApiEmployee {
  const employee = objectItem(value, "employees[]");
  const fallbackShiftKey = enumField(
    employee,
    "fallbackShiftKey",
    ["shift1", "shift2"] as const,
    { optional: true },
  );
  return {
    birthDate: birthDateField(stringField(employee, "birthDate", { max: 10 })),
    code: stringField(employee, "code", { max: 4, min: 4, pattern: /^\d{4}$/ }),
    faceEnrollment: enumField(employee, "faceEnrollment", ["Terdaftar", "Belum"] as const) ?? "Belum",
    fallbackShiftKey: fallbackShiftKey ?? null,
    id: identifier(employee),
    name: stringField(employee, "name", { max: 160 }),
    outletId: stringField(employee, "outletId", { max: 64, pattern: IDENTIFIER_PATTERN }),
    position: stringField(employee, "position", { max: 120 }),
    shiftKey: fallbackShiftKey,
    status: enumField(employee, "status", ["Aktif", "Cuti", "Nonaktif"] as const) ?? "Aktif",
  };
}

function parseAdmin(value: unknown): ApiAdmin {
  const admin = objectItem(value, "admins[]");
  const role = enumField(admin, "role", ADMIN_ROLES) ?? "HR Admin";
  const outletScope = stringField(admin, "outletScope", { max: 80 });
  if (
    role === "Outlet Manager" &&
    (outletScope === "Semua outlet" ||
      outletScope === "all" ||
      !IDENTIFIER_PATTERN.test(outletScope))
  ) {
    throw new ApiProblem(
      422,
      "INVALID_OUTLET_SCOPE",
      "Outlet Manager wajib dibatasi ke satu ID outlet.",
      { field: "outletScope" },
    );
  }
  return {
    email: stringField(admin, "email", {
      max: 254,
      pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    }).toLowerCase(),
    id: identifier(admin),
    name: stringField(admin, "name", { max: 160 }),
    outletScope,
    role,
    status: enumField(admin, "status", ACTIVE_STATUS) ?? "Aktif",
    username: adminUsernameField(admin),
  };
}

export type ValidatedMasterPayload = {
  admins?: ApiAdmin[];
  employees?: ApiEmployee[];
  outlets?: ApiOutlet[];
  positions?: ApiPosition[];
  regions?: ApiRegion[];
  adminPasswords?: Array<{ adminId: string; password: string }>;
  employeePins?: Array<{ employeeId: string; pin: string }>;
};

export function validateMasterPayload(payload: Record<string, unknown>): ValidatedMasterPayload {
  const result: ValidatedMasterPayload = {};
  if (payload.regions != null) result.regions = arrayField(payload, "regions", 1_000).map(parseRegion);
  if (payload.outlets != null) result.outlets = arrayField(payload, "outlets", 5_000).map(parseOutlet);
  if (payload.positions != null) result.positions = arrayField(payload, "positions", 1_000).map(parsePosition);
  if (payload.employees != null) result.employees = arrayField(payload, "employees", 50_000).map(parseEmployee);
  if (payload.admins != null) result.admins = arrayField(payload, "admins", 1_000).map(parseAdmin);
  if (payload.adminPasswords != null) {
    result.adminPasswords = arrayField(payload, "adminPasswords", 1_000).map((value) => {
      const credential = objectItem(value, "adminPasswords[]");
      return {
        adminId: stringField(credential, "adminId", { max: 64, pattern: IDENTIFIER_PATTERN }),
        password: stringField(credential, "password", { max: 128, min: 12 }),
      };
    });
  }
  if (payload.employeePins != null) {
    result.employeePins = arrayField(payload, "employeePins", 50_000).map((value) => {
      const credential = objectItem(value, "employeePins[]");
      return {
        employeeId: stringField(credential, "employeeId", {
          max: 64,
          pattern: IDENTIFIER_PATTERN,
        }),
        pin: stringField(credential, "pin", {
          max: 12,
          min: 6,
          pattern: /^\d{6,12}$/,
        }),
      };
    });
  }
  if (Object.keys(result).length === 0) {
    throw new ApiProblem(422, "EMPTY_UPDATE", "Tidak ada data master yang dikirim.");
  }
  return result;
}
