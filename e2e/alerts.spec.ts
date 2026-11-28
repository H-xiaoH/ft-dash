import { expect, test } from '@playwright/test'
import { connect, livePage, mockApi } from './support/fixtures'

test('an old notification preference never opens system dialogs, even with a stale heartbeat', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const calls: string[] = []
    Object.defineProperty(window, '__systemDialogs', { value: calls })
    Object.defineProperty(window, 'Notification', {
      value: class {
        static permission = 'granted'
        static requestPermission = async () => {
          calls.push('permission')
          return 'granted'
        }
        constructor() {
          calls.push('notification')
        }
      },
    })
    window.alert = () => {
      calls.push('alert')
    }
    window.confirm = () => {
      calls.push('confirm')
      return false
    }
    window.prompt = () => {
      calls.push('prompt')
      return null
    }
    if (typeof ServiceWorkerRegistration !== 'undefined') {
      ServiceWorkerRegistration.prototype.showNotification = async () => {
        calls.push('service-worker-notification')
      }
    }
    if (!localStorage.getItem('ftdash.settings.v2')) {
      localStorage.setItem(
        'ftdash.settings.v2',
        JSON.stringify({ notifications: true, locale: 'zh-CN' }),
      )
    }
  })
  await mockApi(page, { staleHeartbeat: true })
  await page.goto('/')
  await connect(page)
  await expect(page.locator('.shell')).toBeVisible()
  await expect(page.locator('.global-notices')).toContainText('心跳')
  await page.goto('/#/settings')
  await expect(livePage(page).getByRole('checkbox', { name: '心跳超时通知' })).toHaveCount(0)
  await expect(livePage(page).locator('.panel__title', { hasText: /^通知$/ })).toHaveCount(0)
  await page.waitForTimeout(2_000)
  expect(
    await page.evaluate(() => (window as unknown as { __systemDialogs: string[] }).__systemDialogs),
  ).toEqual([])
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('ftdash.settings.v2')!).notifications,
    ),
  ).toBeUndefined()
  await page.reload()
  await expect(page.locator('.shell')).toBeVisible()
  expect(
    await page.evaluate(() => (window as unknown as { __systemDialogs: string[] }).__systemDialogs),
  ).toEqual([])
})
