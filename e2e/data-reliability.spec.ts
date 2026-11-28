import { expect, test } from '@playwright/test'
import {
  API_BASE,
  connect,
  enableWriteAccess,
  livePage,
  mockApi,
  RESPONSES,
} from './support/fixtures'

test('outdated balance warning clears when valid responses return', async ({ page }) => {
  await mockApi(page)
  let invalid = false
  await page.route(`${API_BASE}/balance`, async (route) => {
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
      json: invalid ? { unexpected: true } : RESPONSES.balance,
    })
  })
  const sockets: string[] = []
  page.on('websocket', (socket) => sockets.push(socket.url()))
  await page.goto('/')
  await connect(page)
  await expect(page.locator('.shell')).toBeVisible()
  invalid = true
  const warning = page.locator('.global-notices .v-alert', { hasText: '部分数据未能更新' })
  await expect(warning).toContainText('持仓与余额')
  await expect(warning).toContainText('可能已过期')
  invalid = false
  await expect(warning).toHaveCount(0)
  expect(sockets).toEqual([])
})

test('a rejected blacklist addition shows failure and keeps the input', async ({ page }) => {
  await mockApi(page)
  await page.route(`${API_BASE}/blacklist`, async (route) => {
    const errors =
      route.request().method() === 'POST' ? { '[': { error_msg: 'Invalid pattern' } } : {}
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
      json: { blacklist: [], errors },
    })
  })
  await page.goto('/')
  await connect(page)
  await enableWriteAccess(page)
  await page.goto('/#/market')
  await livePage(page)
    .getByRole('button', { name: /^黑名单/ })
    .click()
  const input = livePage(page).getByPlaceholder('正则或交易对名，如 BTC/.*')
  await input.fill('[')
  await livePage(page).getByRole('button', { name: '加入黑名单', exact: true }).click()
  await expect(page.locator('.v-snackbar--active', { hasText: '操作失败' })).toBeVisible()
  await expect(input).toHaveValue('[')
  await expect(page.locator('.v-snackbar--active', { hasText: '指令已发送' })).toHaveCount(0)
})
