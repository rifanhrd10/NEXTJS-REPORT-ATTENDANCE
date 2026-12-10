"use client";

import { useState, type InputHTMLAttributes } from "react";
import { UiIcon } from "./ui-icon";

/** Password or PIN input with an accessible visibility toggle button. */
export function PasswordInput({
  toggleLabel = "kata sandi",
  className,
  disabled,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  toggleLabel?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <span className="password-field">
      <input
        {...props}
        disabled={disabled}
        type={visible ? "text" : "password"}
        className={className ? `password-field-input ${className}` : "password-field-input"}
      />
      <button
        type="button"
        className="password-toggle"
        disabled={disabled}
        aria-pressed={visible}
        aria-label={visible ? `Sembunyikan ${toggleLabel}` : `Lihat ${toggleLabel}`}
        title={visible ? `Sembunyikan ${toggleLabel}` : `Lihat ${toggleLabel}`}
        onClick={() => setVisible((current) => !current)}
      >
        <UiIcon name={visible ? "eye-off" : "eye"} size={18} />
      </button>
    </span>
  );
}
