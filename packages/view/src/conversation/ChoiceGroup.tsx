import { useId } from 'react';
import { Button } from '../ui';

interface ChoiceGroupProps {
  label: string;
  options: string[];
  mode: 'toggle' | 'radio' | 'checkbox';
  selected(index: number): boolean;
  choose(index: number): void;
}

/** Short answer options and composition fields share sizing and focus feedback. */
export function ChoiceGroup({ label, options, mode, selected, choose }: ChoiceGroupProps) {
  const id = useId();
  return (
    <div className="td-options" role="group" aria-label={label}>
      {options.map((option, index) =>
        mode === 'toggle' ? (
          <Button key={index} aria-pressed={selected(index)} onClick={() => choose(index)}>
            {option}
          </Button>
        ) : (
          <label className="w-btn" key={index}>
            <input className="sr-only" name={id} type={mode} checked={selected(index)} onChange={() => choose(index)} />
            {option}
          </label>
        ),
      )}
    </div>
  );
}
