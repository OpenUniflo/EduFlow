import "./ui.css";

export type SegmentedOption<T extends string = string> = {
  value: T;
  label: string;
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
  return (
    <div
      className={`ef-ui-seg${cards ? " ef-ui-seg--cards" : ""} ${className}`.trim()}
      role="radiogroup"
      aria-label={label}
      style={cards ? { gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className="ef-ui-seg-option"
          tabIndex={value === option.value || (!options.some(item => item.value === value) && options[0] === option) ? 0 : -1}
          onKeyDown={event => {
            const step = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 :
              ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
            if (!step && event.key !== "Home" && event.key !== "End") return;
            event.preventDefault();
            const index = step ? (options.indexOf(option) + step + options.length) % options.length :
              event.key === "Home" ? 0 : options.length - 1;
            event.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
            onChange(options[index].value);
          }}
          onClick={() => onChange(option.value)}
        >
          <span className="ef-ui-seg-label">{option.label}</span>
          {option.description ? <span className="ef-ui-seg-description">{option.description}</span> : null}
        </button>
      ))}
    </div>
  );
}
