import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import DatePicker from './DatePicker'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-22T15:00:00Z')) })
afterEach(() => { cleanup(); vi.useRealTimers() })
describe('calendario de reservas', () => {
  it('bloquea las fechas pasadas y permite seleccionar hoy', () => {
    const change = vi.fn()
    render(<DatePicker value="" onChange={change} />)
    fireEvent.click(screen.getByRole('button', { name: 'Abrir calendario de reservas' }))
    expect(screen.getByRole('button', { name: '22 de noviembre de 2026' }).disabled).toBe(false)
    expect(screen.getByRole('button', { name: '21 de noviembre de 2026' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '22 de noviembre de 2026' }))
    expect(change).toHaveBeenCalledWith('2026-11-22')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('navega por meses sin retroceder a meses pasados', () => {
    const change = vi.fn()
    render(<DatePicker value="" onChange={change} />)
    fireEvent.click(screen.getByRole('button', { name: 'Abrir calendario de reservas' }))
    expect(screen.getByRole('button', { name: 'Mes anterior' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }))
    expect(screen.getByText('diciembre de 2026')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '15 de diciembre de 2026' }))
    expect(change).toHaveBeenCalledWith('2026-12-15')
  })
  it('admite escritura, navegación con teclado y cierre con Escape', () => {
    const change = vi.fn()
    render(<DatePicker value="" onChange={change} />)
    fireEvent.change(screen.getByLabelText('Fecha'), { target: { value: '24/11/2026' } })
    expect(change).toHaveBeenCalledWith('2026-11-24')
    fireEvent.keyDown(screen.getByLabelText('Fecha'), { key: 'ArrowDown' })
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('button', { name: '22 de noviembre de 2026' }), { key: 'ArrowRight' })
    expect(document.activeElement.getAttribute('aria-label')).toBe('23 de noviembre de 2026')
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
