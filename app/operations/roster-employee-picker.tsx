import { useEffect, useId, useMemo, useRef, useState } from "react";
import { UiIcon } from "../ui-icon";
import type { WeekEmployee as Employee } from "./roster-week";

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function RosterEmployeeMultiSelect({
  employees,
  selectedIds,
  outletId,
  outletName,
  outletNamesById,
  disabled,
  plannedDaysCount,
  maxCreateRows,
  onToggle,
  onSelectMany,
  onClear,
}: {
  employees: Employee[];
  selectedIds: string[];
  outletId: string;
  outletName?: string;
  outletNamesById: ReadonlyMap<string, string>;
  disabled?: boolean;
  plannedDaysCount: number;
  maxCreateRows: number;
  onToggle: (employee: Employee) => void;
  onSelectMany: (list: Employee[]) => void;
  onClear: () => void;
}) {
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedEmployees = useMemo(
    () => employees.filter((item) => selectedSet.has(item.id)),
    [employees, selectedSet],
  );
  const normalizedQuery = query.trim().toLowerCase();
  const filteredEmployees = useMemo(() => {
    if (!normalizedQuery) return employees;
    return employees.filter((item) =>
      item.name.toLowerCase().includes(normalizedQuery)
      || item.position.toLowerCase().includes(normalizedQuery),
    );
  }, [employees, normalizedQuery]);
  const outletEmployees = useMemo(
    () => (outletId ? employees.filter((item) => item.outlet_id === outletId) : []),
    [employees, outletId],
  );

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const visibleChips = selectedEmployees.slice(0, 3);
  const hiddenCount = selectedEmployees.length - visibleChips.length;
  const totalRows = selectedEmployees.length * plannedDaysCount;
  const overLimit = totalRows > maxCreateRows;

  return (
    <div className="roster-employee-field" ref={containerRef}>
      <span id={labelId} className="roster-field-label">Karyawan</span>
      <div
        className="roster-multi-control"
        data-open={open || undefined}
        data-disabled={disabled || undefined}
        onClick={(event) => {
          if (disabled) return;
          if (event.target instanceof Element && event.target.closest("button")) return;
          setOpen((current) => !current);
        }}
      >
        <div className="roster-multi-values">
          {selectedEmployees.length > 0 ? (
            <>
              {visibleChips.map((item) => (
                <span key={item.id} className="roster-multi-chip">
                  <span>{item.name}</span>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`Hapus ${item.name} dari pilihan`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggle(item);
                    }}
                  >
                    <UiIcon name="close" size={12} />
                  </button>
                </span>
              ))}
              {hiddenCount > 0 && <span className="roster-multi-more">+{hiddenCount} lainnya</span>}
            </>
          ) : (
            <button
              type="button"
              className="roster-multi-placeholder-btn"
              disabled={disabled}
              aria-labelledby={labelId}
              aria-expanded={open}
              onClick={(event) => {
                event.stopPropagation();
                setOpen((current) => !current);
              }}
            >
              Pilih satu atau beberapa karyawan…
            </button>
          )}
        </div>
        <button
          type="button"
          className="roster-multi-toggle"
          disabled={disabled}
          aria-labelledby={labelId}
          aria-expanded={open}
          aria-label={open ? "Tutup daftar karyawan" : "Buka daftar karyawan"}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((current) => !current);
          }}
        >
          {selectedEmployees.length > 0 && <span className="roster-multi-count">{selectedEmployees.length}</span>}
          <UiIcon name="chevron-down" size={16} />
        </button>
      </div>

      {open && !disabled && (
        <div className="roster-multi-popover" role="region" aria-label="Pilih karyawan">
          <div className="roster-multi-search-row">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari nama atau jabatan…"
              aria-label="Cari karyawan"
            />
          </div>
          <div className="roster-employee-actions">
            {outletName && outletEmployees.length > 0 && (
              <button type="button" className="roster-quick-pill" onClick={() => onSelectMany(outletEmployees)}>
                Semua di {outletName} ({outletEmployees.length})
              </button>
            )}
            {filteredEmployees.length > 0 && (!outletName || filteredEmployees.length > outletEmployees.length) && (
              <button type="button" className="roster-quick-pill" onClick={() => onSelectMany(filteredEmployees)}>
                Pilih semua ({filteredEmployees.length})
              </button>
            )}
            {selectedIds.length > 0 && (
              <button type="button" className="roster-multi-clear-link" onClick={onClear}>
                Kosongkan
              </button>
            )}
          </div>
          {filteredEmployees.length > 0 ? (
            <ul className="roster-employee-checklist" aria-label="Daftar karyawan">
              {filteredEmployees.map((item) => {
                const isChecked = selectedSet.has(item.id);
                const homeOutlet = outletNamesById.get(item.outlet_id);
                return (
                  <li key={item.id}>
                    <label className="roster-employee-option" data-checked={isChecked || undefined}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => onToggle(item)}
                      />
                      <span className="roster-employee-avatar" aria-hidden="true">{initials(item.name)}</span>
                      <span className="roster-employee-meta">
                        <strong>{item.name}</strong>
                        <small>{item.position}{homeOutlet && item.outlet_id !== outletId ? ` · ${homeOutlet}` : ""}</small>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="roster-help">{employees.length ? "Tidak ada karyawan yang cocok." : "Belum ada karyawan aktif dalam cakupan."}</p>
          )}
          <div className="roster-multi-footer">
            <span className="roster-help">
              {selectedEmployees.length} dipilih
              {plannedDaysCount > 0 && selectedEmployees.length > 0 && ` · ${totalRows} jadwal`}
            </span>
            <button type="button" className="primary-button roster-multi-done" onClick={() => setOpen(false)}>
              Selesai
            </button>
          </div>
        </div>
      )}

      {overLimit && (
        <p className="roster-help roster-quick-notice" role="status">
          Maksimal {maxCreateRows} jadwal per penyimpanan. Kurangi karyawan atau tanggal.
        </p>
      )}
    </div>
  );
}
