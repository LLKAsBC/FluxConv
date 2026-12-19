import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";

export interface SelectOptionItem {
  value: string;
  label: string;
  hint?: string;
}

export interface SelectOptionGroup {
  label?: string;
  options: SelectOptionItem[];
}

interface CustomSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  groups: SelectOptionGroup[];
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * 统一跨平台下拉选择器：
 * - 桌面端展示紧凑精致浮层；
 * - 手机端展示自适应底栏/居中卡片，彻底替代 Android WebView 丑陋且字体过大的原生深灰弹窗。
 */
export const CustomSelect: React.FC<CustomSelectProps> = ({
  id,
  value,
  onChange,
  groups,
  placeholder = "请选择...",
  title = "选择选项",
  disabled = false,
  className = "",
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const selectedLabel = useMemo(() => {
    for (const grp of groups) {
      const found = grp.options.find((o) => o.value === value);
      if (found) return found.label;
    }
    return placeholder;
  }, [groups, value, placeholder]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[36px] w-full items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 text-left text-xs font-medium text-fg transition hover:border-accent/70 disabled:opacity-50 sm:text-[13px]"
      >
        <span className="min-w-0 flex-1 truncate">{selectedLabel}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-fg-muted transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3 backdrop-blur-xs md:items-center"
          onClick={() => setOpen(false)}
        >
          <div
            role="listbox"
            aria-label={title}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl md:rounded-xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-border px-3.5 py-2.5">
              <span className="text-xs font-semibold text-fg">{title}</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="关闭选项"
                className="rounded-lg p-1 text-fg-muted hover:bg-surface-elevated hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5">
              {groups.map((grp, gi) => (
                <div key={grp.label || gi} className={gi > 0 ? "mt-2" : ""}>
                  {grp.label && (
                    <div className="px-2.5 py-1 text-[11px] font-semibold tracking-wide text-fg-muted">
                      {grp.label}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    {grp.options.map((opt) => {
                      const active = opt.value === value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            onChange(opt.value);
                            setOpen(false);
                          }}
                          className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                            active
                              ? "bg-accent/15 text-accent"
                              : "text-fg hover:bg-surface-elevated"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium leading-snug">{opt.label}</div>
                            {opt.hint && (
                              <div className="mt-0.5 text-[11px] leading-snug text-fg-muted">
                                {opt.hint}
                              </div>
                            )}
                          </div>
                          {active && <Check className="h-4 w-4 shrink-0 text-accent" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
