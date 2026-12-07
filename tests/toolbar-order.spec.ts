import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import MarketPairLists from '@/components/market/MarketPairLists.vue'
import LogsView from '@/views/LogsView.vue'
import StatsView from '@/views/StatsView.vue'
import SystemView from '@/views/SystemView.vue'

const { rawBot } = vi.hoisted(() => ({
  rawBot: {
    stakeCurrency: 'USDT',
    performance: [],
    closedTrades: [],
    profit: null,
    count: null,
    openTrades: [],
    showConfig: null,
    availableBalance: null,
    availableBalanceCurrency: 'USDT',
    balance: null,
    positionValue: null,
    tradeOutcomes: null,
    winRate: null,
    logs: null,
    health: null,
    sysinfo: null,
    heartbeatAgeMs: null,
    healthRequestFailed: false,
    latencyMs: null,
    pollIntervalSeconds: 5,
    lastFetchAt: null,
    writesAllowed: false,
    canResume: false,
    actionPending: null as string | null,
    labelWithBot: (label: string) => label,
    stop: () => Promise.resolve(true),
    pauseEntries: () => Promise.resolve(true),
    start: () => Promise.resolve(true),
    reloadConfig: () => Promise.resolve(true),
  },
}))

vi.mock('@/stores/bot', () => ({
  useBotStore: () => reactive(rawBot),
  HEARTBEAT_STALE_MS: 60_000,
}))

function precedes(a: Element, b: Element) {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

async function statsRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/stats', name: 'stats', component: { template: '<div />' } }],
  })
  await router.push('/stats')
  await router.isReady()
  return router
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('toolbar and panel order', () => {
  it('puts search left of sort in the pair-performance panel', async () => {
    const wrapper = mount(StatsView, {
      global: { plugins: [i18n, await statsRouter()] },
    })
    const search = wrapper.get('.panel__actions .search-control').element
    const sort = wrapper.get('.panel__actions .sort-group').element
    expect(precedes(search, sort)).toBe(true)
    wrapper.unmount()
  })

  it('puts search left of the positions-only switch in the pair lists', () => {
    const wrapper = mount(MarketPairLists, {
      global: { plugins: [i18n] },
      props: {
        whitelist: ['AAA/USDT'],
        blacklist: [],
        blacklistErrors: false,
        locks: [],
        lockCount: 0,
        openPairs: new Set<string>(),
        profitByPair: new Map<string, number>(),
        selectedPair: 'AAA/USDT',
        stakeCurrency: 'USDT',
        writesAllowed: false,
        canDeleteLocks: false,
        actionPending: null,
        blacklistInput: '',
      },
    })
    const search = wrapper.get('.panel__actions .search-control').element
    const toggle = wrapper.get('.panel__actions .v-switch').element
    expect(precedes(search, toggle)).toBe(true)
    wrapper.unmount()
  })

  it('puts search left of the level filter in the logs panel', () => {
    const wrapper = mount(LogsView, { global: { plugins: [i18n] } })
    const search = wrapper.get('.panel__actions .search-control').element
    const filter = wrapper.get('.panel__actions .filter-menu').element
    expect(precedes(search, filter)).toBe(true)
    wrapper.unmount()
  })

  it('shows config before health in the system grid', () => {
    const wrapper = mount(SystemView, { global: { plugins: [i18n] } })
    const titles = wrapper.findAll('.grid-2 .panel__title').map((title) => title.text())
    expect(titles).toEqual([
      i18n.global.t('system.config'),
      i18n.global.t('system.health'),
      i18n.global.t('system.connection'),
    ])
    wrapper.unmount()
  })
})
