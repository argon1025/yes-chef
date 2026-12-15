import { createContext, useCallback, useContext, useEffect, useEffectEvent, useId, useState } from 'react';

// Invalid values entered are not written back to the original JSON. Each form determines its validity based on the
// remaining error count.
export const ProblemContext = createContext<(key: string, problem: boolean) => void>(() => {});

export function useProblems() {
  const [problems, setProblems] = useState<ReadonlySet<string>>(() => new Set());
  const report = useCallback((key: string, problem: boolean) => {
    setProblems((previous) => {
      if (previous.has(key) === problem) return previous;
      const next = new Set(previous);
      if (problem) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  return { report, count: problems.size };
}

// Input fields and nested forms only report to the form directly above them. Screen buttons also subscribe to the
// same result.
export function useProblem(problem: boolean, onChange?: (invalid: boolean) => void) {
  const report = useContext(ProblemContext);
  const key = useId();
  const notify = useEffectEvent((invalid: boolean) => onChange?.(invalid));
  useEffect(() => {
    report(key, problem);
    notify(problem);
  }, [key, problem, report]);
  useEffect(
    () => () => {
      report(key, false);
      notify(false);
    },
    [key, report],
  );
}
