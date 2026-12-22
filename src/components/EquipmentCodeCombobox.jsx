import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export default function EquipmentCodeCombobox({ codes, inputProps, onChange }) {
  const { id, value, disabled } = inputProps
  const listId = `${id}-options`
  const input = useRef(null)
  const activeOption = useRef(null)
  const [mode, setMode] = useState(null)
  const [activeIndex, setActiveIndex] = useState(-1)
  const query = value.trim().toLowerCase()
  const options = mode === 'filter' ? codes.filter(code => code.toLowerCase().includes(query)) : codes
  const expanded = Boolean(mode) && !disabled
  const active = expanded ? options[activeIndex] : undefined

  useEffect(() => {
    activeOption.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  function close() {
    setMode(null)
    setActiveIndex(-1)
  }

  function select(code) {
    onChange(code)
    close()
    input.current?.focus()
  }

  function handleKey(event) {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault()
        if (!expanded) setMode('all')
        if (!options.length) return
        const step = event.key === 'ArrowDown' ? 1 : -1
        const next = activeIndex < 0 ? (step === 1 ? 0 : options.length - 1) : activeIndex + step
        setActiveIndex(Math.max(0, Math.min(options.length - 1, next)))
        break
      }
      case 'Enter':
        if (active !== undefined) {
          event.preventDefault()
          select(active)
        }
        break
      case 'Escape':
        if (expanded) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
        break
    }
  }

  return <div className="equipment-code-combobox" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close()
  }}>
    <div className="equipment-code-bar" data-expanded={expanded}>
      <input {...inputProps} ref={input} role="combobox" aria-autocomplete="list"
        aria-expanded={expanded} aria-controls={listId} aria-activedescendant={active === undefined ? undefined : `${listId}-${activeIndex}`}
        onChange={event => {
          onChange(event.target.value)
          setMode('filter')
          setActiveIndex(-1)
        }} onKeyDown={handleKey} />
      <button type="button" className="equipment-label-picker" tabIndex={-1}
        aria-label={expanded ? 'Ocultar unidades disponibles' : 'Mostrar unidades disponibles'}
        aria-expanded={expanded} aria-controls={listId} disabled={disabled}
        onClick={() => {
          input.current?.focus()
          if (expanded) close()
          else setMode('all')
        }}>
        <ChevronDown size={20} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
    <ul id={listId} className="equipment-code-options" role="listbox" aria-label="Unidades disponibles" hidden={!expanded}>
      {expanded && options.map((code, index) => <li key={code} id={`${listId}-${index}`} role="option"
        aria-selected={index === activeIndex} ref={index === activeIndex ? activeOption : null}
        onMouseDown={event => event.preventDefault()} onClick={() => select(code)}>
        <span>{code}</span>
        {code.trim().toLowerCase() === query && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
      </li>)}
      {expanded && !options.length && <li role="option" aria-selected="false" aria-disabled="true">No hay códigos que coincidan.</li>}
    </ul>
  </div>
}
