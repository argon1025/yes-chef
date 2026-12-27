// The perimeter is 100 units. Concentric dashes bend around corners without shortening
// on a narrow edge. Each layer fades out one unit earlier at both ends.
const lengths = Array.from({ length: 17 }, (_, i) => 34 - i * 2);

function highlight(center: number) {
  return lengths.map((length) => (
    <rect
      key={length}
      width="100%"
      height="100%"
      pathLength="100"
      strokeDasharray={`0 ${center - length / 2} ${length} ${100 - center - length / 2}`}
    />
  ));
}

const highlights = (
  <>
    <g>{highlight(18)}</g>
    <g>{highlight(68)}</g>
  </>
);

export function BorderGlow() {
  return (
    <svg className="w-border-glow" aria-hidden="true" fill="none" strokeWidth="1.6">
      {highlights}
    </svg>
  );
}
