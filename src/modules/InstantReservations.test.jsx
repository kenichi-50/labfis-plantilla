import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import InstantReservations from './InstantReservations'

it('actualiza los estados al vencer el horario y vuelve a la primera página al cambiar el día en Ecuador', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  const now = new Date('2026-12-22T04:58:59Z')
  vi.setSystemTime(now)
  const base = { inicio: '2026-12-22T04:00:00Z', fin: '2026-12-22T04:59:00Z' }
  const rows = [
    { ...base, id: '1', estado: 'PENDIENTE' },
    { ...base, id: '2', estado: 'ACTIVA', fin: now.toISOString() },
    { ...base, id: '3', estado: 'ACTIVA', liberado_en: now.toISOString() },
    { ...base, id: '4', estado: 'CANCELADA' },
  ]
  const api = { instantReservations: vi.fn(async date => date === '2026-12-21'
    ? { rows, total: 11 }
    : { rows: [], total: 0 }) }

  try {
    render(<InstantReservations api={api} />)
    expect((await screen.findByText('Pendiente de entrega')).className).toContain('instant-status-pending')
    expect(screen.getByText('Entregada').className).toContain('instant-status-complete')
    expect(screen.getByText('Devuelta').className).toContain('instant-status-complete')
    expect(screen.getByText('Cancelada').className).not.toContain('instant-status')
    expect(api.instantReservations).toHaveBeenCalledWith('2026-12-21', 1)

    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.getByText('Vencida sin entrega').className).toContain('instant-status-overdue')
    expect(screen.queryByText('Pendiente de entrega')).toBeNull()
    expect(api.instantReservations).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await screen.findByText('Página 2 de 2 · 11 reservas')
    expect(api.instantReservations).toHaveBeenLastCalledWith('2026-12-21', 2)

    act(() => { vi.advanceTimersByTime(60000) })
    await screen.findByText('Todavía no hay reservas inmediatas para hoy.')
    expect(api.instantReservations).toHaveBeenLastCalledWith('2026-12-22', 1)
  } finally {
    vi.useRealTimers()
  }
})
