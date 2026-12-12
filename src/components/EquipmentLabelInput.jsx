import { useId, useRef, useState } from 'react'
import { ScanBarcode } from 'lucide-react'

import ReservationQrScanner from './ReservationQrScanner'

export function matchesEquipmentLabel(value, expected) {
  return value.trim().toLowerCase() === expected.trim().toLowerCase()
}

export default function EquipmentLabelInput({
  value, onChange, disabled = false, onScan, onEnter, autoFocus = true, maxLength = 80, label = 'Código de la etiqueta',
  placeholder = 'Ej.: LAB-001', hint = 'Escribe el código de inventario con el teclado o escanea la etiqueta.',
}) {
  const instructions = useId()
  const [camera, setCamera] = useState(false)
  const change = useRef(onChange)
  change.current = onChange
  const scan = useRef(onScan)
  scan.current = onScan
  const readCode = useRef(code => {
    const value = code.trim()
    change.current(value)
    scan.current?.(value)
    setCamera(false)
  }).current

  return <>
    <label>{label}<input autoFocus={autoFocus} value={value} disabled={disabled || camera} maxLength={maxLength} autoComplete="off" autoCapitalize="characters" spellCheck={false}
      placeholder={placeholder} aria-describedby={instructions}
      onChange={event => onChange(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onEnter?.(value) } }} /></label>
    <p className="hint" id={instructions}>{hint}</p>
    {!camera && <button type="button" className="secondary small" disabled={disabled} onClick={() => setCamera(true)}><ScanBarcode size={16} /> Escanear etiqueta</button>}
    {camera && <ReservationQrScanner inventory onRead={readCode} onClose={() => setCamera(false)} />}
  </>
}
