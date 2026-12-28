import { expect, test } from '@playwright/test'
import { EMAIL, GOOD_CODE, PASSWORD, completeTwoStep, mockBackend } from './mock'

test('a user without an authenticator signs in with a password only', async ({ page }) => {
  await mockBackend(page, { mfa: 'none' })
  await page.goto('/app/login')
  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Authenticator code' })).toHaveCount(0)
})

test('an enrolled user must enter an authenticator code after the password', async ({ page }) => {
  await mockBackend(page, { mfa: 'verified' })
  await page.goto('/app/login')
  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Authenticator code' })).toBeVisible()
  await page.getByLabel('Code').fill('000000')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('alert')).toContainText("didn't match")
  await completeTwoStep(page)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
})

test('Settings can turn on an authenticator, including when an unfinished factor is left over', async ({ page }) => {
  await mockBackend(page, { signedIn: true, mfa: 'none', hiddenStaleFactor: true })
  await page.goto('/app/settings')
  await expect(page.getByText('Optional. An authenticator app asks for a code after your password.')).toBeVisible()
  await page.getByRole('button', { name: 'Turn on' }).click()
  await expect(page.getByRole('img', { name: 'QR code for the authenticator app' })).toBeVisible()
  await page.getByLabel('Authenticator code').fill(GOOD_CODE)
  await page.getByRole('button', { name: 'Verify and turn on' }).click()
  await expect(page.getByText('2-step verification is on.')).toBeVisible()
})

test('Settings can turn 2-step verification off', async ({ page }) => {
  await mockBackend(page, { signedIn: true, mfa: 'verified', backup: false })
  await page.goto('/app/settings')
  page.once('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.getByText('2-step verification is off.')).toBeVisible()
})

test('Profile points to Settings for password and 2-step verification', async ({ page }) => {
  await mockBackend(page, { signedIn: true })
  await page.goto('/app/profile')
  await expect(page.getByText('Password and 2-step verification are in')).toBeVisible()
})
