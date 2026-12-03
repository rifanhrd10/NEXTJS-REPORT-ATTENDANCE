"use client";
import { Activity, useState } from "react";
import { UiIcon } from "../ui-icon";
import type { UiIconName } from "../ui-icon";
import { RosterEmployeePanel } from "./roster-panel";
import { RequestsEmployeePanel } from "./requests-panel";
import { PayrollEmployeePanel } from "./payroll-panel";
import "./calendar.css";
export function EmployeeOperations() {
  const [section, setSection] = useState<"roster" | "requests" | "payroll">("roster");
  const tabs: Array<{ icon: UiIconName; key: "roster" | "requests" | "payroll"; label: string; shortLabel: string }> = [
    { icon: "calendar", key: "roster", label: "Jadwal dan tukar shift", shortLabel: "Jadwal" },
    { icon: "file", key: "requests", label: "Permohonan cuti dan koreksi absensi", shortLabel: "Permohonan" },
    { icon: "wallet", key: "payroll", label: "Gaji dan lembur", shortLabel: "Gaji" },
  ];

  return (
    <section className="employee-operations" aria-labelledby="employee-services-title">
      <div className="employee-operations-heading">
        <h2 className="section-heading" id="employee-services-title">Layanan</h2>
      </div>
      <nav className="employee-operations-tabs" aria-label="Menu layanan karyawan">
        {tabs.map((tab) => (
          <button type="button" key={tab.key} aria-label={tab.label} aria-pressed={section === tab.key} onClick={() => setSection(tab.key)}>
            <UiIcon name={tab.icon} size={19} />
            <span>{tab.shortLabel}</span>
          </button>
        ))}
      </nav>
      <div className="employee-operations-content">
        <Activity mode={section === "roster" ? "visible" : "hidden"}><RosterEmployeePanel /></Activity>
        <Activity mode={section === "requests" ? "visible" : "hidden"}><RequestsEmployeePanel /></Activity>
        <Activity mode={section === "payroll" ? "visible" : "hidden"}><PayrollEmployeePanel /></Activity>
      </div>
    </section>
  );
}
