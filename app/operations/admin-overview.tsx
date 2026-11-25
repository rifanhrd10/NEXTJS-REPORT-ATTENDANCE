import { useId } from "react";
import type { ReactNode } from "react";
import { UiIcon } from "../ui-icon";
import type { UiIconName } from "../ui-icon";

export function AdminOverview({ eyebrow = "Ringkasan", title, meta, actions, children }: {
  eyebrow?: string;
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="panel admin-overview" aria-labelledby={titleId}>
      <header className="admin-overview-header">
        <div>
          <span className="admin-overview-eyebrow">{eyebrow}</span>
          <h2 className="section-heading" id={titleId}>{title}</h2>
          {meta && <div className="admin-overview-meta">{meta}</div>}
        </div>
        {actions && <div className="admin-overview-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function AdminRefreshButton({ label, loading, onClick }: {
  label: string;
  loading: boolean;
  onClick: () => void;
}) {
  return (
    <button className="secondary-button admin-refresh" type="button" aria-label={label} title={label} disabled={loading} onClick={onClick}>
      <UiIcon name="refresh" size={16} />
      <span>{loading ? "Memperbarui…" : "Perbarui"}</span>
    </button>
  );
}

export function AdminMetric({ label, value, icon, tone = "blue", description, onClick }: {
  label: string;
  value: number;
  icon: UiIconName;
  tone?: "blue" | "warn" | "danger" | "good";
  description?: string;
  onClick?: () => void;
}) {
  const content = <>
    <span className={`admin-metric-icon admin-metric-icon--${tone}`}><UiIcon name={icon} size={18} /></span>
    <span className="admin-metric-copy"><strong>{label}</strong>{description && <small>{description}</small>}</span>
    <b>{value}</b>
  </>;
  return onClick
    ? <button className="admin-metric" type="button" onClick={onClick}>{content}<UiIcon name="chevron-right" size={17} /></button>
    : <article className="admin-metric">{content}</article>;
}
