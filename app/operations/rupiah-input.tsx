import { useLayoutEffect, useRef } from "react";

const rupiahDigits = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const MAX_RUPIAH = 1_000_000_000;

export function RupiahInput({ value, onChange, min = 0, required = true, disabled, placeholder }: {
  value: string;
  onChange: (digits: string) => void;
  min?: number;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    ref.current?.setCustomValidity(value && (Number(value) < min || Number(value) > MAX_RUPIAH)
      ? `Masukkan nominal Rp ${rupiahDigits.format(min)}–Rp ${rupiahDigits.format(MAX_RUPIAH)}.` : "");
  }, [min, ref, value]);

  return <span className="rupiah-entry">
    <span aria-hidden="true">Rp</span>
    <input ref={ref} type="text" inputMode="numeric" required={required} disabled={disabled} placeholder={placeholder}
      value={value === "" ? "" : rupiahDigits.format(Number(value))}
      onKeyDown={(event) => { if (event.key === "." || event.key === ",") event.preventDefault(); }}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text").trim();
        if (!/^(?:Rp\s*)?(?:\d+|\d{1,3}(?:\.\d{3})+)$/i.test(text)) event.preventDefault();
      }}
      onChange={(event) => {
        const input = event.currentTarget;
        const text = input.value.trim().replace(/^Rp\s*/i, "");
        if (!/^[\d.]*$/.test(text)) return;
        const untrimmed = text.replaceAll(".", "");
        if (untrimmed.length > 10) return;
        const next = untrimmed.replace(/^0+(?=\d)/, "");
        const digitsAfterCaret = input.value.slice(input.selectionEnd ?? input.value.length).replace(/\D/g, "").length;
        const formatted = next === "" ? "" : rupiahDigits.format(Number(next));
        let caret = formatted.length;
        for (let left = digitsAfterCaret; caret > 0 && left > 0; caret--) {
          if (formatted[caret - 1] !== ".") left--;
        }
        if ((event.nativeEvent as InputEvent).inputType === "deleteContentBackward" && formatted[caret - 1] === ".") caret--;
        input.value = formatted;
        input.setSelectionRange(caret, caret);
        onChange(next);
      }}/>
  </span>;
}
