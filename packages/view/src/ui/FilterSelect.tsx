import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

interface FilterOption {
  value: string;
  label: string;
  count?: number;
}

interface Props {
  label: string;
  value: string;
  showCount?: boolean;
  icon?: ReactNode;
  options: FilterOption[];
  onChange(value: string): void;
}

export function FilterSelect({ label, value, showCount, icon, options, onChange }: Props) {
  const selected = options.find((option) => option.value === value);
  return (
    <label className="w-filter" data-filtered={!!value || undefined}>
      {icon}
      <span>
        {selected?.label}
        {showCount && value && selected?.count !== undefined && ' · ' + selected.count}
      </span>
      <ChevronDown size={13} />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(({ value, label, count }) => (
          <option key={value} value={value} disabled={count === 0 && !!value}>
            {label}
            {count !== undefined && ' (' + count + ')'}
          </option>
        ))}
      </select>
    </label>
  );
}
