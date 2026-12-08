import SearchBox from '../../../../components/SearchBox'
import { useT } from '../../../../lib/i18n'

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
  placeholder,
  resultCount,
}: Props) {
  const t = useT()
  return (
    <div className="flex items-center gap-3">
      <SearchBox
        value={value}
        onChange={onChange}
        placeholder={placeholder ?? t('coa.searchPlaceholder', 'Search code, name or heading…')}
      />
      {typeof resultCount === 'number' && (
        <span className="text-xs text-slate-500" aria-live="polite">
          {resultCount}{' '}
          {resultCount === 1 ? t('coa.accountSingular', 'account') : t('coa.accountPlural', 'accounts')}
        </span>
      )}
    </div>
  )
}
