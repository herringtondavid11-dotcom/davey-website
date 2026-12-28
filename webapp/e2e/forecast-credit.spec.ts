import { expect, test } from '@playwright/test'
import { mockBackend, watchConsole } from './mock'

test('forecast: 3/6/12 month cash and net worth, what-ifs change the path', async ({ page }) => {
  const problems = watchConsole(page)
  await mockBackend(page, { signedIn: true })
  await page.goto('/app/forecast')
  await expect(page.getByRole('heading', { level: 1, name: 'Forecast' })).toBeVisible()
  await expect(page.getByRole('figure', { name: /Cash and net worth over 12 months/ })).toBeVisible()
  await expect(page.getByTestId('forecast-summary')).toContainText('In 12 months')
  const cash12 = await page.getByTestId('forecast-cash').locator('.stat-value').innerText()
  await page.getByRole('button', { name: '3 mo' }).click()
  await expect(page.getByTestId('forecast-summary')).toContainText('In 3 months')
  await page.getByRole('button', { name: '12 mo' }).click()
  await expect(page.getByTestId('forecast-cash').locator('.stat-value')).toHaveText(cash12)

  await page.getByLabel('Spending cut').fill('400')
  await expect(page.getByTestId('forecast-cash').locator('.stat-value')).not.toHaveText(cash12)
  const afterCut = await page.getByTestId('forecast-cash').locator('.stat-value').innerText()
  await page.getByLabel('Extra debt payment').fill('300')
  await expect(page.getByTestId('forecast-cash').locator('.stat-value')).not.toHaveText(afterCut)
  await expect(page.getByRole('heading', { name: 'Debt payoff' })).toBeVisible()
  expect(problems).toEqual([])
})

test('credit cards: pay-to targets, hidden cards, and a missing limit', async ({ page }) => {
  const problems = watchConsole(page)
  await mockBackend(page, { signedIn: true, noLimitCard: true, hiddenCard: true })
  await page.goto('/app/credit-cards')
  await expect(page.locator('.util-hero')).toContainText('25%')
  await expect(page.locator('.util-hero')).toContainText('Good (under 30%)')
  await expect(page.locator('.util-hero')).toContainText('Pay to 30%')
  await expect(page.locator('.util-hero')).toContainText('Pay to 10%')
  await expect(page.getByText('Old Store Card')).toHaveCount(0)
  await expect(page.getByText('1 card missing a limit.')).toBeVisible()

  const amex = page.locator('.card-line').filter({ hasText: 'Blue Cash Everyday' })
  await expect(amex).toContainText('57%')
  await expect(amex).toContainText('$1,600.00')
  await expect(amex).toContainText('$2,800.00')

  const store = page.locator('.card-line').filter({ hasText: 'Store Card' })
  await expect(store.getByLabel('Add limit')).toBeVisible()
  await store.getByLabel('Add limit').fill('2000')
  await store.getByRole('button', { name: 'Save' }).click()
  await expect(store).toContainText('20%')
  await expect(page.getByText('1 card missing a limit.')).toHaveCount(0)
  expect(problems).toEqual([])
})
