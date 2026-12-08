import { useMemo, useState } from "react";
import { UiIcon } from "../ui-icon";
import { rosterSlots, type RosterSlot } from "./roster-plan";
import { shiftLabels, type ShiftKey } from "./shifts";
import { formatDisplayDate, formatDisplayDateRange } from "./time";

export type RosterHistoryRow = {
  id: string;
  employee_id?: string;
  employee_name?: string;
  work_date?: string;
  action?: string;
  before_json?: string | null;
  after_json?: string | null;
  reason?: string;
  actor_type?: string;
  actor_id?: string;
  actor_name?: string | null;
  created_at?: string;
};

type Snapshot = {
  outletId?: string;
  slot: RosterSlot;
  start?: string;
  end?: string;
};

type ParsedHistoryItem = {
  row: RosterHistoryRow;
  action: "created" | "updated" | "deleted" | "swap";
  before: Snapshot | null;
  after: Snapshot | null;
  outletId: string;
};

type HistoryGroup = {
  key: string;
  action: ParsedHistoryItem["action"];
  employeeName: string;
  outletId: string;
  actorLabel: string;
  createdAt?: string;
  reason?: string;
  items: ParsedHistoryItem[];
};

export const ROSTER_HISTORY_VERBS: Record<string, string> = {
  created: "Jadwal dibuat",
  updated: "Jadwal diubah",
  deleted: "Jadwal dihapus",
  swap: "Pertukaran disetujui",
};

const ACTION_META: Record<ParsedHistoryItem["action"], { label: string; verb: string }> = {
  created: { label: "Dibuat", verb: ROSTER_HISTORY_VERBS.created },
  updated: { label: "Diubah", verb: ROSTER_HISTORY_VERBS.updated },
  deleted: { label: "Dihapus", verb: ROSTER_HISTORY_VERBS.deleted },
  swap: { label: "Pertukaran", verb: ROSTER_HISTORY_VERBS.swap },
};

const ACTOR_LABEL: Record<string, string> = {
  admin: "Admin",
  employee: "Karyawan",
  system: "Sistem",
};

const rosterAuditClock = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta",
});

export function RosterAuditTime({ value }: { value: string }) {
  const dateTime = value.includes(" ") ? `${value.replace(" ", "T")}Z` : value;
  const instant = new Date(dateTime);
  return Number.isFinite(instant.getTime())
    ? <time dateTime={dateTime}>{rosterAuditClock.format(instant)} WIB</time>
    : null;
}

function parseSnapshot(raw: unknown): Snapshot | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const kind = record.kind === "off" ? "off" : "work";
    const shiftKey = record.shiftKey === "shift2" || record.shiftKey === "shiftFull" ? record.shiftKey : "shift1";
    const slot: RosterSlot = kind === "off" ? "off" : shiftKey;
    return {
      outletId: typeof record.outletId === "string" ? record.outletId : undefined,
      slot,
      start: typeof record.start === "string" ? record.start : undefined,
      end: typeof record.end === "string" ? record.end : undefined,
    };
  } catch {
    return null;
  }
}

function normalizeAction(value: string | undefined): ParsedHistoryItem["action"] {
  if (value === "created" || value === "updated" || value === "deleted" || value === "swap") return value;
  return "updated";
}

function slotLabel(slot: RosterSlot, outletName?: string, customShiftName?: (outletId: string, shiftKey: ShiftKey) => string | undefined) {
  if (slot === "off") return "Libur";
  if (outletName && customShiftName) return customShiftName(outletName, slot) ?? shiftLabels[slot];
  return shiftLabels[slot];
}

function SlotBadge({
  snapshot,
  outletId,
  resolveShiftName,
}: {
  snapshot: Snapshot;
  outletId: string;
  resolveShiftName: (outletId: string, shiftKey: ShiftKey) => string | undefined;
}) {
  const label = snapshot.slot === "off"
    ? "Libur"
    : (outletId ? resolveShiftName(outletId, snapshot.slot) : undefined) ?? shiftLabels[snapshot.slot];
  const hours = snapshot.slot !== "off" && snapshot.start && snapshot.end ? ` · ${snapshot.start}–${snapshot.end}` : "";
  return (
    <span className="badge roster-slot-badge" data-slot={snapshot.slot}>
      {label}{hours}
    </span>
  );
}

function renderItemShift(
  item: ParsedHistoryItem,
  resolveShiftName: (outletId: string, shiftKey: ShiftKey) => string | undefined,
) {
  if (item.action === "updated" && item.before && item.after) {
    return (
      <div className="roster-history-transition">
        <SlotBadge snapshot={item.before} outletId={item.before.outletId ?? item.outletId} resolveShiftName={resolveShiftName} />
        <span aria-label="menjadi">→</span>
        <SlotBadge snapshot={item.after} outletId={item.after.outletId ?? item.outletId} resolveShiftName={resolveShiftName} />
      </div>
    );
  }
  const snap = item.action === "deleted" ? (item.before ?? item.after) : (item.after ?? item.before);
  if (!snap) return null;
  return <SlotBadge snapshot={snap} outletId={snap.outletId ?? item.outletId} resolveShiftName={resolveShiftName} />;
}

export function RosterHistoryPanel({
  history,
  loading,
  error,
  outletNamesById,
  resolveShiftName,
}: {
  history: RosterHistoryRow[] | undefined;
  loading: boolean;
  error: string;
  outletNamesById: ReadonlyMap<string, string>;
  resolveShiftName: (outletId: string, shiftKey: ShiftKey) => string | undefined;
}) {
  const [actionFilter, setActionFilter] = useState<"all" | ParsedHistoryItem["action"]>("all");
  const [search, setSearch] = useState("");
  const [groupedMode, setGroupedMode] = useState(true);

  const parsedItems = useMemo<ParsedHistoryItem[]>(() => {
    if (!history) return [];
    return history.map((row) => {
      const action = normalizeAction(row.action);
      const before = parseSnapshot(row.before_json);
      const after = parseSnapshot(row.after_json);
      const outletId = after?.outletId ?? before?.outletId ?? "";
      return { row, action, before, after, outletId };
    });
  }, [history]);

  const counts = useMemo(() => {
    const map = { all: parsedItems.length, created: 0, updated: 0, deleted: 0, swap: 0 };
    for (const item of parsedItems) map[item.action] += 1;
    return map;
  }, [parsedItems]);

  const normalizedQuery = search.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    return parsedItems.filter((item) => {
      if (actionFilter !== "all" && item.action !== actionFilter) return false;
      if (!normalizedQuery) return true;
      const name = (item.row.employee_name ?? "").toLowerCase();
      const outlet = (outletNamesById.get(item.outletId) ?? "").toLowerCase();
      const reason = (item.row.reason ?? "").toLowerCase();
      return name.includes(normalizedQuery) || outlet.includes(normalizedQuery) || reason.includes(normalizedQuery);
    });
  }, [parsedItems, actionFilter, normalizedQuery, outletNamesById]);

  const groups = useMemo<HistoryGroup[]>(() => {
    const result: HistoryGroup[] = [];
    const byKey = new Map<string, HistoryGroup>();
    for (const item of filteredItems) {
      const { row, action, outletId } = item;
      const defaultReason = ACTION_META[action].verb;
      const cleanReason = row.reason && row.reason !== defaultReason ? row.reason : "";
      const actorBase = ACTOR_LABEL[row.actor_type ?? ""] ?? row.actor_type ?? "Admin";
      const actorLabel = row.actor_name ? `${row.actor_name}` : actorBase;
      const groupKey = groupedMode
        ? [action, row.employee_id ?? row.employee_name ?? "", outletId, row.actor_type ?? "", row.actor_id ?? "", row.created_at ?? "", cleanReason].join("|")
        : row.id;
      let group = byKey.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          action,
          employeeName: row.employee_name ?? "Karyawan",
          outletId,
          actorLabel,
          createdAt: row.created_at,
          reason: cleanReason || undefined,
          items: [],
        };
        byKey.set(groupKey, group);
        result.push(group);
      }
      group.items.push(item);
    }
    return result;
  }, [filteredItems, groupedMode]);

  return (
    <section className="roster-card roster-secondary-card roster-history-card" aria-labelledby="roster-history-title">
      <header className="roster-history-header">
        <div>
          <h3 id="roster-history-title">Riwayat perubahan</h3>
          <p className="roster-help">
            {history ? `${filteredItems.length} dari ${history.length} catatan ditampilkan` : "Memuat catatan perubahan jadwal…"}
          </p>
        </div>
        {history && history.length > 0 && (
          <div className="roster-history-view-toggle" role="group" aria-label="Mode tampilan riwayat">
            <button type="button" className="roster-quick-pill" aria-pressed={groupedMode} onClick={() => setGroupedMode(true)}>
              Ringkas per aksi
            </button>
            <button type="button" className="roster-quick-pill" aria-pressed={!groupedMode} onClick={() => setGroupedMode(false)}>
              Per tanggal
            </button>
          </div>
        )}
      </header>

      {history && history.length > 0 && (
        <div className="roster-history-toolbar">
          <div className="roster-history-filters" role="group" aria-label="Filter jenis perubahan">
            <button type="button" className="roster-quick-pill" aria-pressed={actionFilter === "all"} onClick={() => setActionFilter("all")}>
              Semua ({counts.all})
            </button>
            {counts.created > 0 && (
              <button type="button" className="roster-quick-pill" aria-pressed={actionFilter === "created"} onClick={() => setActionFilter("created")}>
                Dibuat ({counts.created})
              </button>
            )}
            {counts.updated > 0 && (
              <button type="button" className="roster-quick-pill" aria-pressed={actionFilter === "updated"} onClick={() => setActionFilter("updated")}>
                Diubah ({counts.updated})
              </button>
            )}
            {counts.deleted > 0 && (
              <button type="button" className="roster-quick-pill" aria-pressed={actionFilter === "deleted"} onClick={() => setActionFilter("deleted")}>
                Dihapus ({counts.deleted})
              </button>
            )}
          </div>
          <input
            type="search"
            className="roster-history-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari karyawan atau outlet…"
            aria-label="Cari riwayat perubahan"
          />
        </div>
      )}

      {!history ? (
        loading && !error ? <p role="status" className="roster-help">Memuat riwayat…</p> : null
      ) : groups.length > 0 ? (
        <ul className="roster-history-list">
          {groups.map((group) => {
            const outletName = group.outletId ? outletNamesById.get(group.outletId) : undefined;
            const dates = group.items
              .map((entry) => entry.row.work_date ?? "")
              .filter(Boolean)
              .sort((a, b) => a.localeCompare(b));
            const isBatch = group.items.length > 1;
            const dateDisplay = dates.length > 1 && dates[0] !== dates[dates.length - 1]
              ? formatDisplayDateRange(dates[0], dates[dates.length - 1])
              : dates[0] ? formatDisplayDate(dates[0]) : "";

            // Summarize slot counts for batch items
            const slotSummaryCounts = new Map<RosterSlot, number>();
            if (isBatch) {
              for (const entry of group.items) {
                const snap = entry.action === "deleted" ? (entry.before ?? entry.after) : (entry.after ?? entry.before);
                if (snap) slotSummaryCounts.set(snap.slot, (slotSummaryCounts.get(snap.slot) ?? 0) + 1);
              }
            }

            return (
              <li key={group.key} className="roster-history-item" data-action={group.action}>
                <div className="roster-history-item-main">
                  <div className="roster-history-item-top">
                    <span className="roster-history-action-pill" data-action={group.action}>
                      {ACTION_META[group.action].label}
                    </span>
                    <strong className="roster-history-employee">{group.employeeName}</strong>
                    {outletName && <span className="roster-history-outlet">· {outletName}</span>}
                    {dateDisplay && (
                      <span className="roster-history-date">
                        {dateDisplay}
                        {isBatch && ` (${group.items.length} tanggal)`}
                      </span>
                    )}
                  </div>

                  <div className="roster-history-item-detail">
                    {!isBatch ? (
                      renderItemShift(group.items[0], resolveShiftName)
                    ) : (
                      <div className="roster-history-batch-badges">
                        {rosterSlots.map((slot) => {
                          const count = slotSummaryCounts.get(slot);
                          if (!count) return null;
                          const label = slot === "off"
                            ? "Libur"
                            : (group.outletId ? resolveShiftName(group.outletId, slot) : undefined) ?? slotLabel(slot);
                          return (
                            <span key={slot} className="badge roster-slot-badge" data-slot={slot}>
                              {label} · {count}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {group.reason && <span className="roster-history-reason">“{group.reason}”</span>}
                  </div>
                </div>

                <div className="roster-history-item-meta">
                  <span>{group.actorLabel}</span>
                  {group.createdAt && <RosterAuditTime value={group.createdAt} />}
                </div>

                {isBatch && (
                  <details className="roster-history-details">
                    <summary>
                      <span>Rincian {group.items.length} tanggal</span>
                      <UiIcon name="chevron-down" size={14} />
                    </summary>
                    <ul className="roster-history-sublist">
                      {[...group.items]
                        .sort((a, b) => (a.row.work_date ?? "").localeCompare(b.row.work_date ?? ""))
                        .map((entry) => (
                          <li key={entry.row.id}>
                            <time dateTime={entry.row.work_date}>{entry.row.work_date ? formatDisplayDate(entry.row.work_date) : "—"}</time>
                            {renderItemShift(entry, resolveShiftName)}
                          </li>
                        ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty-state">
          {history.length > 0 ? "Tidak ada riwayat yang cocok dengan filter." : "Belum ada perubahan pada periode ini."}
        </p>
      )}
    </section>
  );
}
