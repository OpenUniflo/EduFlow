import type { CSSProperties, ReactNode } from "react";
import "./ui.css";

/** Shared keyboard policy for single-selection groups and auto-activating tabs. */
export function selectionIndex(key:string,current:number,count:number) {
  if(key==="Home")return 0;
  if(key==="End")return count-1;
  if(key==="ArrowRight" || key==="ArrowDown")return (current+1)%count;
  if(key==="ArrowLeft" || key==="ArrowUp")return (current-1+count)%count;
}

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
            const index = selectionIndex(event.key,options.indexOf(option),options.length);
            if(index===undefined)return;
            event.preventDefault();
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
