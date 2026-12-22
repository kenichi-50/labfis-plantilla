import { useId, useRef, useState } from 'react'
import { ScanBarcode } from 'lucide-react'
import './equipmentLabelInput.css'

import EquipmentCodeCombobox from './EquipmentCodeCombobox'
import ReservationQrScanner from './ReservationQrScanner'

export function matchesEquipmentLabel(value, expected) {
  return value.trim().toLowerCase() === expected.trim().toLowerCase()
}

export default function EquipmentLabelInput({
  value, onChange, disabled = false, onScan, onEnter, autoFocus = true, maxLength = 80, label = 'Código de la etiqueta',
  codes, placeholder = 'Ej.: LAB-001', hint = 'Escribe el código de inventario con el teclado o escanea la etiqueta.',
}) {
  const fieldId = useId()
  const instructions = `${fieldId}-hint`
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

  const inputProps = {
    id: fieldId, autoFocus, value, disabled: disabled || camera, maxLength,
    autoComplete: 'off', autoCapitalize: 'characters', spellCheck: false, placeholder,
    'aria-describedby': instructions,
  }

  return <>
    <div className="equipment-label-field">
      <label htmlFor={fieldId}>{label}</label>
      {codes ? <EquipmentCodeCombobox codes={codes} inputProps={inputProps} onChange={onChange} />
        : <input {...inputProps} onChange={event => onChange(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); onEnter?.(value) }
        }} />}
    </div>
    <p className="hint" id={instructions}>{hint}</p>
    {!camera && <button type="button" className="secondary small" disabled={disabled} onClick={() => setCamera(true)}><ScanBarcode size={16} /> Escanear etiqueta</button>}
    {camera && <ReservationQrScanner inventory onRead={readCode} onClose={() => setCamera(false)} />}
  </>
}
