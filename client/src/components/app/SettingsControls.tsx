import React from 'react';
import { cn } from '../../lib/utils';

/**
 * Small controls shared by the household cards of Settings (units, Kiosk,
 * flyover): a switch, a segmented choice and a labelled slider. Plain inputs
 * inside a glass card, never glass themselves.
 */

export const Switch: React.FC<{
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
    disabled?: boolean;
}> = ({ checked, onChange, label, disabled }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        // The pill is 28px tall; the ::before stretches the touch area to 44px
        // on a phone or the wall tablet without changing how it looks.
        className={cn(
            "relative h-7 w-12 shrink-0 rounded-full transition-colors focus-circe-gold before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] disabled:cursor-not-allowed disabled:opacity-50",
            checked ? 'bg-primary' : 'border border-border bg-surface-2'
        )}
    >
        <span className={cn(
            'absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all',
            checked ? 'left-6' : 'left-1'
        )} />
    </button>
);

/** A label (and hint) with a switch on the right. */
export const SwitchRow: React.FC<{
    label: string;
    hint?: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    disabled?: boolean;
}> = ({ label, hint, checked, onChange, disabled }) => (
    <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
            <p className="text-caption font-medium text-foreground">{label}</p>
            {hint && <p className="mt-0.5 text-micro text-muted-foreground">{hint}</p>}
        </div>
        <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
);

export interface SegmentOption<T extends string> {
    value: T;
    label: string;
}

/** One choice among a few, as a row of pressed / unpressed buttons. */
export function Segmented<T extends string>({
    value, options, onChange, label, disabled, className, wrap = false,
}: {
    value: T;
    options: ReadonlyArray<SegmentOption<T>>;
    onChange: (value: T) => void;
    label: string;
    disabled?: boolean;
    className?: string;
    /** Let the buttons wrap onto several lines (long labels on a phone). */
    wrap?: boolean;
}) {
    return (
        <div
            role="group"
            aria-label={label}
            className={cn('flex gap-1 rounded-input border border-border p-0.5', wrap && 'flex-wrap', className)}
        >
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    aria-pressed={value === option.value}
                    disabled={disabled}
                    onClick={() => onChange(option.value)}
                    className={cn(
                        'min-w-[3rem] flex-1 whitespace-nowrap rounded px-2.5 py-1.5 text-caption transition-colors focus-circe-gold disabled:cursor-not-allowed',
                        value === option.value
                            ? 'bg-primary-soft font-semibold text-primary'
                            : 'text-muted-foreground hover:bg-surface-2/60 active:bg-surface-2'
                    )}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

/** A label with its choices, stacked on a phone, side by side on a wider card. */
export const FieldRow: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
    <div className="grid gap-1.5 sm:grid-cols-[minmax(0,11rem)_1fr] sm:items-center sm:gap-4">
        <div className="min-w-0">
            <p className="text-caption font-medium text-foreground">{label}</p>
            {hint && <p className="text-micro text-muted-foreground">{hint}</p>}
        </div>
        <div className="min-w-0">{children}</div>
    </div>
);

/** A slider with its label and the value as it reads ("1.5×", "500 ft"). */
export const RangeField: React.FC<{
    id: string;
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    display: string;
    onChange: (value: number) => void;
    hint?: string;
    disabled?: boolean;
}> = ({ id, label, value, min, max, step, display, onChange, hint, disabled }) => (
    <div>
        <div className="flex items-baseline justify-between gap-3">
            <label htmlFor={id} className="text-caption font-medium text-foreground">{label}</label>
            <span className="font-serif text-caption font-semibold tabular-nums text-hearth">{display}</span>
        </div>
        <input
            id={id}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(Number(event.target.value))}
            className="mt-2 h-2 w-full cursor-pointer accent-hearth disabled:cursor-not-allowed disabled:opacity-50"
        />
        {hint && <p className="mt-1 text-micro text-muted-foreground">{hint}</p>}
    </div>
);
