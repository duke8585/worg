/** The drag handle of a sortable row (useSortDrag); styled by `.grip`, which stops touch scrolling on it. */
export function Grip(props: Record<string, unknown> & { label: string }) {
  const { label, ...rest } = props;
  return (
    <button type="button" className="grip ghost" aria-label={label} title="Drag to reorder" {...rest}>
      <svg viewBox="0 0 12 20" aria-hidden="true">
        {[4, 10, 16].map((y) => (
          <g key={y}>
            <circle cx="3.5" cy={y} r="1.6" />
            <circle cx="8.5" cy={y} r="1.6" />
          </g>
        ))}
      </svg>
    </button>
  );
}
