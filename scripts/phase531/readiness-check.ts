import { getPayload } from 'payload'
import config from '../../src/payload.config'
import { computeClosingReadiness } from '../../src/utilities/closingReadiness'

async function main() {
  const payload = await getPayload({ config })
  const all = await payload.find({
    collection: 'tenants',
    limit: 200,
    depth: 0,
    overrideAccess: true,
  })
  for (const parent of (all.docs as any[]).filter((t) => t.parent == null)) {
    const report = await computeClosingReadiness(payload, { parentId: parent.id })
    console.log(
      JSON.stringify({
        tenant: parent.id,
        code: parent.code,
        ready: report.ready,
        mixedModel: report.mixedModel,
        entities: report.entities.map((e: any) => ({
          entityId: e.tenantId,
          role: e.role,
          ready: e.ready,
          blockers: e.blockers.map((b: any) => (typeof b === 'string' ? b : b.code)),
        })),
      }),
    )
  }
  await payload.db.destroy?.()
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
