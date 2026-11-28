import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { i18n } from '@/i18n'

/**
 * The connection banner no longer offers a retry: the poll keeps asking by itself, and only a
 * rejected password needs the operator to do something. The text has to say so.
 */
const { rawBot } = vi.hoisted(() => ({
  rawBot: {
    connection: 'unreachable',
    errorKey: null as { key: string; params?: Record<string, unknown> } | null,
    heartbeatAgeMs: null as number | null,
    resourceErrors: {} as Record<string, { key: string } | null>,
  },
}))

const { reactive } = await import('vue')
const bot = reactive(rawBot)
vi.mock('@/stores/bot', () => ({ useBotStore: () => bot, HEARTBEAT_STALE_MS: 30_000 }))
vi.mock('@/pwa', () => ({ updateAvailable: ref(false), applyPwaUpdate: vi.fn() }))

const { updateAvailable, applyPwaUpdate } = await import('@/pwa')
const GlobalNotices = (await import('@/components/GlobalNotices.vue')).default

describe('GlobalNotices', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    Object.assign(bot, {
      connection: 'unreachable',
      errorKey: null,
      heartbeatAgeMs: null,
      resourceErrors: {},
    })
    updateAvailable.value = false
    vi.clearAllMocks()
  })

  const mountNotices = () => mount(GlobalNotices, { global: { plugins: [i18n] } })

  it('says a lost connection retries on its own, with no button to press', () => {
    const wrapper = mountNotices()

    expect(wrapper.text()).toContain('Retrying automatically')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })

  it('still warns when an online backend heartbeat exceeds 30 seconds', () => {
    bot.connection = 'online'
    bot.heartbeatAgeMs = 30_001
    const wrapper = mountNotices()
    expect(wrapper.findAll('.v-alert')).toHaveLength(1)
    expect(wrapper.find('.text-warning').exists()).toBe(true)
    expect(wrapper.text()).toContain(i18n.global.t('notices.heartbeatTitle'))
    expect(wrapper.text()).toContain(i18n.global.t('system.lagging'))
  })

  it('shows the informational update after the heartbeat warning and applies it on click', async () => {
    bot.connection = 'online'
    bot.heartbeatAgeMs = 30_001
    updateAvailable.value = true
    const wrapper = mountNotices()
    const [warning, update] = wrapper.findAll('.v-alert')

    expect(warning.classes()).toContain('text-warning')
    expect(update.classes()).toContain('text-info')
    expect(update.text()).toContain('The page will reload after updating.')
    expect(applyPwaUpdate).not.toHaveBeenCalled()
    await update.get('button').trigger('click')
    expect(applyPwaUpdate).toHaveBeenCalledOnce()
  })

  it('only displays the update notice before reaching the main interface', () => {
    updateAvailable.value = true
    const wrapper = mount(GlobalNotices, {
      props: { standalone: true },
      global: { plugins: [i18n] },
    })

    expect(wrapper.findAll('.v-alert')).toHaveLength(1)
    expect(wrapper.get('.v-alert').classes()).toContain('text-info')
  })

  it('says nothing about a rejected session, which goes back to the sign-in form', () => {
    bot.connection = 'unauthorized'
    const wrapper = mountNotices()

    // The connect screen carries this one; an error banner over a dead shell helped nobody.
    expect(wrapper.find('.global-notices').exists()).toBe(false)
  })

  it('warns when historic equity is denied while the rest of the backend remains online', () => {
    bot.connection = 'online'
    bot.resourceErrors = { historicBalance: { key: 'errors.auth' } }
    const wrapper = mountNotices()
    expect(wrapper.text()).toContain('Historic equity')
    expect(wrapper.text()).toContain('may be out of date')
  })

  it('warns about outdated figures when an online resource has failed', async () => {
    bot.connection = 'online'
    bot.resourceErrors = { core: { key: 'errors.parse' }, analytics: { key: 'errors.notFound' } }
    const wrapper = mountNotices()
    expect(wrapper.text()).toContain('may be out of date')
    expect(wrapper.text()).toContain('Positions and balances')
    expect(wrapper.text()).toContain('Statistics')
    bot.resourceErrors = {}
    await wrapper.setProps({ standalone: false })
    expect(wrapper.find('.global-notices').exists()).toBe(false)
  })
})
