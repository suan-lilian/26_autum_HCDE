import { AXES, AXIS_META, type Axis } from '../types'

export default function AxisPicker({ value, onChange }: { value: Axis | null; onChange: (a: Axis | null) => void }) {
  return (
    <div className="axis-picker">
      {AXES.map((a) => (
        <button
          type="button"
          key={a}
          title={AXIS_META[a].hint}
          className={value === a ? 'on' : ''}
          style={{ '--axis': AXIS_META[a].color } as React.CSSProperties}
          onClick={() => onChange(value === a ? null : a)}
        >
          {AXIS_META[a].label}
        </button>
      ))}
    </div>
  )
}
