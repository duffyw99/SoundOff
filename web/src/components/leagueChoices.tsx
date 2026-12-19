import type { Pacing, ThemeStyle } from '@soundoff/shared';
import { Field } from './ui';

export const PACING_CHOICES: Record<Pacing, { label: string; explain: string }> = {
  steady: {
    label: 'Steady pacing',
    explain:
      'Ending a phase early changes nothing else: every other date stays where the schedule put it.',
  },
  dynamic: {
    label: 'Dynamic pacing',
    explain:
      'Ending a phase early moves everything after it earlier by the time saved, so the league finishes sooner.',
  },
};

export const THEME_STYLE_CHOICES: Record<ThemeStyle, { label: string; explain: string }> = {
  admin: {
    label: 'Admins choose every theme',
    explain: 'Admins set the theme for each round.',
  },
  kingOfTheHill: {
    label: 'King of the Hill',
    explain:
      'Admins set rounds 1 and 2. After that, the winner of each round sets the theme two rounds later.',
  },
};

interface ChoiceProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Shown instead of the usual explanation, for example when the setting is locked. */
  lockedNote?: string;
}

function ChoiceField<T extends string>({
  label,
  choices,
  value,
  onChange,
  disabled,
  lockedNote,
}: ChoiceProps<T> & { label: string; choices: Record<T, { label: string; explain: string }> }) {
  return (
    <Field label={label} hint={lockedNote ?? choices[value].explain}>
      {(props) => (
        <select
          {...props}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as T)}
        >
          {(Object.keys(choices) as T[]).map((key) => (
            <option key={key} value={key}>
              {choices[key].label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export const PacingField = (props: ChoiceProps<Pacing>) => (
  <ChoiceField label="Pacing" choices={PACING_CHOICES} {...props} />
);

export const ThemeStyleField = (props: ChoiceProps<ThemeStyle>) => (
  <ChoiceField label="Who picks the themes" choices={THEME_STYLE_CHOICES} {...props} />
);
