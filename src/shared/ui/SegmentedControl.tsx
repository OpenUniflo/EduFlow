import type { CSSProperties, ReactNode } from "react";
import "./ui.css";

export type SegmentedOption<T extends string = string> = {
  value: T;
  label: string;
  description?: string;
  icon?: ReactNode;
};

export type SegmentedControlProps<T extends string = string> = {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  /** Card layout (label + description) instead of the compact pill layout. */
  cards?: boolean;
  sliding?: boolean;
  className?: string;
};

/** Token-only segmented / radio group used by settings surfaces. */
export function SegmentedControl<T extends string>({ label, value, options, onChange, cards = false, sliding = false, className = "" }: SegmentedControlProps<T>) {
  const index = options.findIndex(item => item.value === value);
  const slide = sliding && !cards && index >= 0;
  return (
    <div
      className={`ef-ui-seg${cards ? " ef-ui-seg--cards" : slide ? " ef-ui-seg--sliding" : ""} ${className}`.trim()}
      role="radiogroup"
      aria-label={label}
      style={cards || slide ? {
        "--segment-count": options.length, "--segment-offset": (index * 100) + "%",
        gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))`
      } as CSSProperties : undefined}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className="ef-ui-seg-option"
          tabIndex={value === option.value || (index < 0 && options[0] === option) ? 0 : -1}
          onKeyDown={event => {
            const step = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 :
              ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
            if (!step && event.key !== "Home" && event.key !== "End") return;
            event.preventDefault();
            const index = step ? (options.indexOf(option) + step + options.length) % options.length :
              event.key === "Home" ? 0 : options.length - 1;
            event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
            if (options[index].value !== value) onChange(options[index].value);
          }}
          onClick={() => { if (option.value !== value) onChange(option.value); }}
        >
          {option.icon}
          <span className="ef-ui-seg-label">{option.label}</span>
          {option.description ? <span className="ef-ui-seg-description">{option.description}</span> : null}
        </button>
      ))}
    </div>
  );
}
