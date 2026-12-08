import { test, expect, type Page } from '@playwright/test'
import ExcelJS from 'exceljs'

/**
 * Every report must offer a real Excel download, and the file it produces must be a
 * usable workbook — not a renamed CSV.
 *
 * The reports themselves are covered by reports.spec.ts. This spec is about the export
 * contract that a finance team actually relies on: pick the report, click Excel, open the
 * file, and have the identifier columns still read `0012` rather than `12`.
 */

/** Reports that always render, so the export bar is present regardless of seeded data. */
const ROUTES = ['/app/reports/balance-sheet', '/app/trial-balance', '/app/reports/pnl']

const settle = async (page: Page) => {
  await expect(page.getByRole('button', { name: /Collapse sidebar/i })).toBeVisible({ timeout: 90_000 })
  let previous = -1
  for (let i = 0; i < 30; i += 1) {
    const length = await page.evaluate(() => (document.querySelector('main')?.innerText ?? '').length)
    if (length > 200 && length === previous) return
    previous = length
    await page.waitForTimeout(400)
  }
}

async function downloadExcel(page: Page, path: string) {
  await page.goto(path)
  await settle(page)

  const button = page.getByTestId('export-excel')
  await expect(button, `${path} has no Excel export`).toBeVisible()

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    button.click(),
  ])

  expect(download.suggestedFilename()).toMatch(/\.xlsx$/)

  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(chunk as Buffer)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(Buffer.concat(chunks))
  return { wb, name: download.suggestedFilename() }
}

for (const route of ROUTES) {
  test(`${route} exports a real .xlsx workbook`, async ({ page }) => {
    const { wb, name } = await downloadExcel(page, route)

    expect(name, 'the download must be named .xlsx').toMatch(/\.xlsx$/)
    expect(wb.worksheets.length, 'a workbook needs at least one sheet').toBeGreaterThan(0)

    const data = wb.worksheets[0]
    // Header row + at least the title/meta block.
    expect(data.rowCount).toBeGreaterThan(1)

    // No cell may have been reinterpreted as a Date — BS dates are text by design.
    data.eachRow((row) => {
      row.eachCell((cell) => {
        expect(cell.value instanceof Date, 'a BS date was written as a Date object').toBe(false)
      })
    })

    // Any value that looks like a code must be a string cell, so Excel cannot strip a
    // leading zero or round a 12-digit number.
    data.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === 'string' && /^\d{4,}$/.test(cell.value)) {
          expect(cell.numFmt, `code cell ${cell.address} is not text`).toBe('@')
        }
      })
    })
  })
}

test('Excel export writes a _Reference sheet when the report has codes', async ({ page }) => {
  const { wb } = await downloadExcel(page, '/app/reports/balance-sheet')

  const ref = wb.getWorksheet('_Reference')
  // A chart of accounts always has codes, so the balance sheet must carry references.
  expect(ref, 'balance sheet Excel export has no _Reference sheet').toBeTruthy()
  expect(ref!.rowCount).toBeGreaterThan(1)
  expect(ref!.getRow(1).getCell(1).value).toBe('Code')
})
