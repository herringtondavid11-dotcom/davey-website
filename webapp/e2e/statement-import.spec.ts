import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mockBackend, watchConsole } from './mock'

const dir = dirname(fileURLToPath(import.meta.url))
const checking = readFileSync(join(dir, '../src/lib/__fixtures__/chase-checking.csv'))

test('import: drop a Chase CSV, auto-match, skip recorded rows, undo the batch', async ({ page }) => {
  const problems = watchConsole(page)
  await mockBackend(page, { signedIn: true })
  await page.route('**/storage/v1/**', async (route) => {
    const url = route.request().url()
    if (url.includes('/object/list/')) return route.fulfill({ status: 200, body: '[]', contentType: 'application/json' })
    if (route.request().method() === 'POST') return route.fulfill({ status: 200, body: JSON.stringify({ Key: 'ok' }) })
    return route.fulfill({ status: 200, body: '[]', contentType: 'application/json' })
  })
  await page.goto('/app/import')
  await expect(page.getByRole('heading', { name: 'Import' })).toBeVisible()
  await page.getByLabel('Statement files').setInputFiles({
    name: 'Chase-checking-0000.csv',
    mimeType: 'text/csv',
    buffer: checking,
  })
  await expect(page.getByTestId('import-summary')).toContainText('added')
  await expect(page.getByTestId('import-summary')).toContainText('already recorded')
  await expect(page.getByTestId('import-summary')).toContainText('need a look')
  const first = await page.getByTestId('import-summary').innerText()
  await page.getByLabel('Statement files').setInputFiles({
    name: 'Chase-checking-0000.csv',
    mimeType: 'text/csv',
    buffer: checking,
  })
  await expect(page.getByTestId('import-summary')).toContainText('0 added')
  await page.getByRole('button', { name: 'Undo' }).first().click()
  await expect(page.getByText('Undone').first()).toBeVisible()
  expect(first).toMatch(/\d+ added/)
  expect(problems).toEqual([])
})
