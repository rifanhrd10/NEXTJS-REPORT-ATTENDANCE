import {
  buildMobileProfileResponse,
  createMobileToken,
  formatBirthDateInput,
  getMobileMaster,
  jsonError,
} from "../../_lib";

export async function POST(request: Request) {
  try {
    const payload = (await request.json()) as {
      code?: string;
      birthDate?: string;
    };
    const code = String(payload.code ?? "").replace(/\D/g, "").slice(0, 4);
    const birthDate = formatBirthDateInput(String(payload.birthDate ?? ""));
    const master = await getMobileMaster();
    const employee = master.employees.find(
      (item) => item.code === code && item.birthDate === birthDate,
    );

    if (!employee) {
      return jsonError(
        "Kode karyawan atau tanggal lahir tidak cocok.",
        401,
        "INVALID_CREDENTIALS",
      );
    }

    const token = await createMobileToken(employee);

    return Response.json({
      ok: true,
      token,
      tokenType: "Bearer",
      expiresIn: 60 * 60 * 24 * 30,
      ...buildMobileProfileResponse(employee, master),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected error";
    return jsonError(message, 500, "SERVER_ERROR");
  }
}
