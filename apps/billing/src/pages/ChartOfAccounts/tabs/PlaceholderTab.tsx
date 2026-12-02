interface Props {
  title: string
  body: string
}

/** Honest placeholder for tabs that arrive in later rollout phases. */
export default function PlaceholderTab({ title, body }: Props) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6">
      <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
      <p className="mt-1 max-w-xl text-sm text-slate-500">{body}</p>
    </div>
  )
}
