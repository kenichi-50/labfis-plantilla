import { useState } from 'react'
import { Search } from 'lucide-react'
import { useRequest } from '../lib/useRequest'

export function useCatalogPage(load, revision) {
  const [query, setQuery] = useState({ search: '', page: 1 })
  const request = useRequest(() => load(query), [load, query, revision])
  return {
    request, ...query,
    applySearch: search => setQuery({ search, page: 1 }),
    goToPage: page => setQuery(current => ({ ...current, page })),
  }
}

export function CatalogSearch({ activeSearch, label, placeholder, onSearch }) {
  const [value, setValue] = useState(activeSearch)
  return <form className="gestion-catalog-search" onSubmit={event => { event.preventDefault(); onSearch(value.trim()) }}>
    <label>{label}<input type="search" maxLength={200} value={value} placeholder={placeholder} onChange={event => setValue(event.target.value)} /></label>
    <button type="submit" className="secondary"><Search size={16} /> Buscar</button>
    {(value || activeSearch) && <button type="button" className="secondary" onClick={() => { setValue(''); onSearch('') }}>Limpiar</button>}
  </form>
}

export function GestionPager({ page, total, pageSize, label, onPage }) {
  const last = total == null ? null : Math.max(1, Math.ceil(total / pageSize))
  return <div className="reservas-pagination">
    <span aria-live="polite">Página {page}{last !== null && page <= last ? ` de ${last} · ${total} ${label}` : ''}</span>
    <div><button type="button" className="secondary small" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</button>
      <button type="button" className="secondary small" disabled={last === null || page >= last} onClick={() => onPage(page + 1)}>Siguiente</button></div>
  </div>
}
