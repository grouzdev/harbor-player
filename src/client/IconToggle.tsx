import { type ReactNode } from "react";

export function IconToggle({
  checked,
  onCheckedChange,
  icon,
  icons,
  label,
  offLabel,
  onLabel,
  disabled = false,
  className = "",
  keyboardShortcut,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  offLabel: string;
  onLabel: string;
  disabled?: boolean;
  className?: string;
  keyboardShortcut?: string;
} & (
  | { icon: ReactNode; icons?: never; label?: never }
  | { icon?: never; icons: readonly [ReactNode, ReactNode]; label: string }
)) {
  const stateLabel = checked ? onLabel : offLabel;
  return (
    <button
      type="button"
      className={`icon-toggle ${icons ? "icon-toggle--two-icons " : ""}${checked ? "is-on" : "is-off"} ${className}`}
      aria-label={label ?? stateLabel}
      aria-pressed={checked}
      aria-keyshortcuts={keyboardShortcut}
      disabled={disabled}
      title={
        keyboardShortcut ? `${stateLabel} (${keyboardShortcut})` : stateLabel
      }
      onClick={() => onCheckedChange(!checked)}
    >
      <span className="icon-toggle-thumb" aria-hidden="true">
        {icon}
      </span>
      {icons && (
        <span className="icon-toggle-options" aria-hidden="true">
          <span>{icons[0]}</span>
          <span>{icons[1]}</span>
        </span>
      )}
    </button>
  );
}
