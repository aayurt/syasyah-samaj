import SearchBox from '../../../../components/SearchBox'

interface Props {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  resultCount?: number
}

/** COA-labelled wrapper around the shared search box. */
export default function AccountSearch({
  value,
  onChange,
  placeholder = 'Search code, name or heading…',
  resultCount,
}: Props) {
  return (
    <div className="flex items-center gap-3">
      <SearchBox value={value} onChange={onChange} placeholder={placeholder} />
      {typeof resultCount === 'number' && (
        <span className="text-xs text-slate-500" aria-live="polite">
          {resultCount} {resultCount === 1 ? 'account' : 'accounts'}
        </span>
      )}
    </div>
  )
}
