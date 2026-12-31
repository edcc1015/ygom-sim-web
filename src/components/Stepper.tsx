import { Icon } from './Icon'
export function Stepper(props: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; suffix?: string; ariaLabel?: string }) {
  const { value, min, max, step = 1 } = props
  const clamp = (v: number) => Math.max(min, Math.min(max, v))
  return (
    <div className="stepper" role="group" aria-label={props.ariaLabel}>
      <button type="button" aria-label="减少" disabled={value <= min} onClick={() => props.onChange(clamp(value - step))}><Icon name="minus" size={16} /></button>
      <span className="val">{value}{props.suffix ?? ''}</span>
      <button type="button" aria-label="增加" disabled={value >= max} onClick={() => props.onChange(clamp(value + step))}><Icon name="plus" size={16} /></button>
    </div>
  )
}

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={props.checked} aria-label={props.label} onClick={() => props.onChange(!props.checked)} />
  )
}
