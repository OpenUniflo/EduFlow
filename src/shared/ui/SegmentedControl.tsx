import type { CSSProperties, ReactNode } from "react";
import "./ui.css";

export type SegmentedOption<T extends string = string> = {
  value: T;
  label: string;
  icon?: ReactNode;
  description?: string;
};

export type SegmentedControlProps<T extends string = string> = {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  /** Card layout (label + description) instead of the compact pill layout. */
  cards?: boolean;
  className?: string;
};

/** Token-only segmented / radio group used by settings surfaces. */
export function SegmentedControl<T extends string>({ label, value, options, onChange, cards = false, className = "" }: SegmentedControlProps<T>) {
  const selected = Math.max(0, options.findIndex(option => option.value === value));
  return (
    <div
      className={`ef-ui-seg${cards ? " ef-ui-seg--cards" : ""} ${className}`.trim()}
      role="radiogroup"
      aria-label={label}
      style={{
        gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))`,
        "--segment-count": Math.max(1, options.length),
        "--segment-offset": `${100 * selected}%`
      } as CSSProperties}
      onKeyDown={event => {
        const count = options.length;
        if (!count) return;
        const index = event.key === "Home" ? 0 : event.key === "End" ? count - 1
          : ["ArrowLeft", "ArrowUp"].includes(event.key) ? (selected + count - 1) % count
          : ["ArrowRight", "ArrowDown"].includes(event.key) ? (selected + 1) % count : -1;
        if (index < 0) return;
        event.preventDefault();
        event.currentTarget.querySelectorAll("button")[index]?.focus();
        if (selected !== index) onChange(options[index].value);
      }}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          tabIndex={index === selected ? 0 : -1}
          aria-checked={value === option.value}
          className="ef-ui-seg-option"
          onClick={() => { if (value !== option.value) onChange(option.value); }}
        >
          {option.icon}
          <span className="ef-ui-seg-label">{option.label}</span>
          {option.description ? <span className="ef-ui-seg-description">{option.description}</span> : null}
        </button>
      ))}
    </div>
  );
}
