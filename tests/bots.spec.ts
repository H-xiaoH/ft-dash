import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import {
  ACTIVE_BOT_KEY,
  BOTS_KEY,
  BOTS_SESSION_KEY,
  botNameFromUrl,
  defaultBotName,
  parseBots,
  serializeBots,
  type Bot,
} from '@/lib/bots'
import { useSettingsStore } from '@/stores/settings'

const bot = (over: Partial<Bot> & { wsToken?: string } = {}): Bot => ({
  id: 'bot-1',
  name: 'main',
  baseUrl: 'https://ft.example/api/v1',
  username: 'trader',
  password: 'secret',
  lastUsedAt: null,
  ...over,
})

describe('bot helpers', () => {
  it.each([true, false])(
    'removes retired stream settings while preserving the remember=%s policy',
    (remember) => {
      localStorage.clear()
      sessionStorage.clear()
      setActivePinia(createPinia())
      localStorage.setItem(
        'ftdash.settings.v2',
        JSON.stringify({ websocket: true, streamAuth: 'ws_token', wsToken: 'settings-token' }),
      )
      localStorage.setItem(
        'ftdash.rememberCredentials.v2',
        JSON.stringify({ generation: null, enabled: remember }),
      )
      localStorage.setItem(BOTS_KEY, JSON.stringify([bot({ wsToken: 'local-token' })]))
      sessionStorage.setItem(BOTS_SESSION_KEY, JSON.stringify([bot({ wsToken: 'tab-token' })]))
      const settings = useSettingsStore()
      expect(settings.password).toBe('secret')
      expect(settings.remember).toBe(remember)
      expect(localStorage.getItem(BOTS_KEY)?.includes('"password":"secret"')).toBe(remember)
      expect(sessionStorage.getItem(BOTS_SESSION_KEY)).toContain('"password":"secret"')
      expect(localStorage.getItem(BOTS_KEY)).not.toContain('local-token')
      expect(sessionStorage.getItem(BOTS_SESSION_KEY)).not.toContain('tab-token')
      expect(localStorage.getItem('ftdash.settings.v2')).not.toContain('settings-token')
      expect(localStorage.getItem('ftdash.settings.v2')).not.toContain('websocket')
    },
  )

  it('drops a retired enabled notification preference without changing other settings', () => {
    localStorage.clear()
    sessionStorage.clear()
    setActivePinia(createPinia())
    localStorage.setItem(
      'ftdash.settings.v2',
      JSON.stringify({ notifications: true, locale: 'en', pollInterval: 12 }),
    )
    const settings = useSettingsStore()
    expect(settings).not.toHaveProperty('notifications')
    expect(localStorage.getItem('ftdash.settings.v2')).not.toContain('notifications')
    expect(settings.localePreference).toBe('en')
    expect(settings.pollIntervalSeconds).toBe(12)
  })

  it('derives a default name from the API host', () => {
    expect(botNameFromUrl('https://ft.example.com/hxiaoh/api/v1')).toBe('ft.example.com')
    expect(botNameFromUrl('ft.example.com')).toBe('ft.example.com')
    expect(botNameFromUrl('')).toBe('')
  })

  it('names an unnamed bot after its username, not after the host', () => {
    expect(defaultBotName('freqtrader', 'https://ft.example.com/api/v1')).toBe('freqtrader')
    expect(defaultBotName('  ricky  ', 'https://ft.example.com/api/v1')).toBe('ricky')
    // Only a record with no username at all falls back to the host.
    expect(defaultBotName('', 'https://ft.example.com/api/v1')).toBe('ft.example.com')
  })

  it('drops entries that carry no address or no username', () => {
    const parsed = parseBots([
      { baseUrl: 'https://a.example/api/v1', username: 'a' },
      { baseUrl: '', username: 'b' },
      { baseUrl: 'https://c.example/api/v1' },
      'nonsense',
    ])
    expect(parsed).toHaveLength(1)
    // A stored entry with no name is named after its username.
    expect(parsed[0].name).toBe('a')
  })

  it('writes passwords to storage only when asked to', () => {
    expect(serializeBots([bot()], false)[0].password).toBe('')
    expect(serializeBots([bot()], true)[0].password).toBe('secret')
  })

  it('does not write passwords to localStorage when remember is off', async () => {
    localStorage.clear()
    sessionStorage.clear()
    setActivePinia(createPinia())
    const settings = useSettingsStore()
    settings.addBot({
      name: 'main',
      baseUrl: 'https://a.example/api/v1',
      username: 'a',
      password: 'p',
    })

    await nextTick()
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('"password":"p"')
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('"wsToken":"stream-secret"')
    expect(localStorage.getItem('ftdash.settings.v2')).not.toContain('stream-secret')
    expect(sessionStorage.getItem(BOTS_SESSION_KEY)).toContain('"password":"p"')
    expect(sessionStorage.getItem(BOTS_SESSION_KEY)).not.toContain('stream-secret')

    settings.remember = true
    await nextTick()
    expect(localStorage.getItem(BOTS_KEY)).toContain('"password":"p"')
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('stream-secret')
  })
})

describe('bots store', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    setActivePinia(createPinia())
  })

  it('does not restore a tab password for a changed backend address', () => {
    localStorage.setItem(
      BOTS_KEY,
      JSON.stringify([
        bot({
          baseUrl: 'https://new.example/api/v1',
          password: '',
        }),
      ]),
    )
    sessionStorage.setItem(BOTS_SESSION_KEY, JSON.stringify([bot({ wsToken: 'old-token' })]))

    const settings = useSettingsStore()
    expect(settings.baseUrl).toBe('https://new.example/api/v1')
    expect(settings.password).toBe('')
    expect(settings).not.toHaveProperty('wsToken')
    settings.$dispose()
  })

  it('blocks stale persistence and drops old tab credentials after another tab clears data', () => {
    const first = useSettingsStore()
    first.addBot(bot())
    first.remember = true
    const oldLocalCopy = localStorage.getItem(BOTS_KEY)!
    const oldSettings = localStorage.getItem('ftdash.settings.v2')!
    const oldTabCopy = sessionStorage.getItem(BOTS_SESSION_KEY)!
    const second = useSettingsStore(createPinia())
    const localDataRevision = first.localDataRevision
    second.clearStoredData()

    first.persistBots()
    expect(localStorage.getItem(BOTS_KEY)).toBeNull()
    expect(first.isLocalDataRevisionCurrent(localDataRevision)).toBe(false)

    window.dispatchEvent(new StorageEvent('storage', { key: 'ftdash.dataGeneration.v1' }))
    expect(first.bots).toEqual([])
    expect(first.password).toBe('')
    expect(first.remember).toBe(false)
    localStorage.setItem(BOTS_KEY, oldLocalCopy)
    localStorage.setItem('ftdash.settings.v2', oldSettings)
    sessionStorage.setItem(BOTS_SESSION_KEY, oldTabCopy)
    const reopened = useSettingsStore(createPinia())
    expect(reopened.bots).toEqual([])
    expect(reopened.remember).toBe(false)
    first.$dispose()
    second.$dispose()
    reopened.$dispose()
  })

  it('persists a valid order without changing the active backend or credentials', () => {
    const settings = useSettingsStore()
    const first = settings.addBot({
      name: 'First',
      baseUrl: 'https://a.example',
      username: 'a',
      password: 'one',
    })
    const second = settings.addBot({
      name: 'Second',
      baseUrl: 'https://b.example',
      username: 'b',
      password: 'two',
    })
    settings.reorderBots([second.id, first.id])
    expect(settings.bots.map((bot) => bot.id)).toEqual([second.id, first.id])
    expect(settings.activeBotId).toBe(first.id)
    expect(settings.password).toBe('one')
    expect(JSON.parse(localStorage.getItem(BOTS_KEY)!).bots[0].id).toBe(second.id)
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('two')
    expect(JSON.parse(sessionStorage.getItem(BOTS_SESSION_KEY)!)[0].password).toBe('two')
    settings.reorderBots([first.id, first.id])
    settings.reorderBots([first.id, 'missing'])
    expect(settings.bots.map((bot) => bot.id)).toEqual([second.id, first.id])
  })

  it('keeps the password out of localStorage until the operator asks for it', async () => {
    const settings = useSettingsStore()
    settings.addBot({
      name: 'main',
      baseUrl: 'https://a.example/api/v1',
      username: 'a',
      password: 'p',
    })

    expect(localStorage.getItem(BOTS_KEY)).not.toContain('"password":"p"')
    expect(sessionStorage.getItem(BOTS_SESSION_KEY)).toContain('"password":"p"')

    settings.remember = true
    await nextTick()
    expect(localStorage.getItem(BOTS_KEY)).toContain('"password":"p"')
  })

  it('keeps another tab from restoring remembered credentials before its storage event', () => {
    const first = useSettingsStore()
    const main = first.addBot(bot({ wsToken: 'stream-secret' }))
    const side = first.addBot(bot({ baseUrl: 'https://other.example', password: 'other-secret' }))
    first.remember = true
    const second = useSettingsStore(createPinia())
    expect(second.remember).toBe(true)

    first.remember = false
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('stream-secret')
    second.setActiveBot(side.id)
    second.localePreference = 'en'
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('other-secret')
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('stream-secret')

    window.dispatchEvent(new StorageEvent('storage', { key: 'ftdash.rememberCredentials.v2' }))
    expect(second.remember).toBe(false)
    expect(first.activeBotId).toBe(main.id)
    expect(second.activeBotId).toBe(side.id)
    expect(second.password).toBe('other-secret')
    const reopened = useSettingsStore(createPinia())
    expect(reopened.remember).toBe(false)
    expect(reopened.activeBotId).toBe(side.id)
    first.$dispose()
    second.$dispose()
    reopened.$dispose()
  })

  it('invalidates an older PWA writer when the operator turns off remembered credentials', () => {
    const first = useSettingsStore()
    first.addBot(bot({ wsToken: 'stream-secret' }))
    first.remember = true
    const second = useSettingsStore(createPinia())
    const generationKey = 'ftdash.dataGeneration.v1'
    const oldGeneration = localStorage.getItem(generationKey)
    const legacyBots = localStorage.getItem(BOTS_KEY)!
    const oldRevision = second.localDataRevision

    first.remember = false
    // Older builds check this generation before each persist, without reading REMEMBER_KEY.
    expect(localStorage.getItem(generationKey)).not.toBe(oldGeneration)
    // A persist already in progress before revocation still has its old-generation payload.
    localStorage.setItem('ftdash.bots.v1', legacyBots)
    localStorage.setItem(
      'ftdash.settings.v1',
      JSON.stringify({ remember: true, wsToken: 'old-token' }),
    )
    window.dispatchEvent(new StorageEvent('storage', { key: 'ftdash.bots.v1' }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'ftdash.settings.v1' }))
    window.dispatchEvent(new StorageEvent('storage', { key: generationKey }))

    expect(localStorage.getItem(BOTS_KEY)).not.toContain('stream-secret')
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('"password":"secret"')
    expect(localStorage.getItem('ftdash.settings.v1')).toBeNull()
    expect(second.remember).toBe(false)
    expect(second.password).toBe('secret')
    expect(second.isLocalDataRevisionCurrent(oldRevision)).toBe(true)
    first.$dispose()
    second.$dispose()

    // A fresh tab also cleans up a stale write that finished when no newer tab was open.
    sessionStorage.clear()
    localStorage.setItem('ftdash.bots.v1', legacyBots)
    localStorage.setItem(
      'ftdash.settings.v1',
      JSON.stringify({ remember: true, wsToken: 'old-token' }),
    )
    const fresh = useSettingsStore(createPinia())
    expect(fresh.bots).toHaveLength(1)
    expect(fresh.needsPassword).toBe(true)
    expect(fresh.remember).toBe(false)
    expect(localStorage.getItem(BOTS_KEY)).not.toContain('stream-secret')
    expect(localStorage.getItem('ftdash.settings.v1')).toBeNull()
    fresh.$dispose()
  })

  it('keeps the initial selection in a tab even before that tab signs in', () => {
    const first = bot({ id: 'first', password: '' })
    const second = bot({ id: 'second', password: '', baseUrl: 'https://other.example' })
    localStorage.setItem(BOTS_KEY, JSON.stringify([first, second]))
    localStorage.setItem(ACTIVE_BOT_KEY, JSON.stringify(first.id))
    const original = useSettingsStore()
    expect(original.needsPassword).toBe(true)
    // Another tab changes the shared default, without touching this tab's sessionStorage.
    localStorage.setItem(ACTIVE_BOT_KEY, JSON.stringify(second.id))
    original.$dispose()
    const reloaded = useSettingsStore(createPinia())
    expect(reloaded.activeBotId).toBe(first.id)
    expect(reloaded.needsPassword).toBe(true)
    reloaded.$dispose()
  })

  it('keeps restored credentials in the tab even before a connection succeeds', () => {
    const original = useSettingsStore()
    original.addBot(bot({ wsToken: 'stream-secret' }))
    original.remember = true
    sessionStorage.clear()

    const restored = useSettingsStore(createPinia())
    expect(restored.password).toBe('secret')
    restored.remember = false

    const reloaded = useSettingsStore(createPinia())
    expect(reloaded.password).toBe('secret')
    expect(reloaded).not.toHaveProperty('wsToken')
    expect(reloaded.remember).toBe(false)
    original.$dispose()
    restored.$dispose()
    reloaded.$dispose()
  })

  it('migrates a previous saved backend and preferences once', () => {
    localStorage.setItem('ftdash.bots.v1', JSON.stringify([bot({ wsToken: 'stream-secret' })]))
    localStorage.setItem('ftdash.settings.v1', JSON.stringify({ remember: true, locale: 'en' }))

    const settings = useSettingsStore()
    expect(settings.remember).toBe(true)
    expect(settings.password).toBe('secret')
    expect(settings).not.toHaveProperty('wsToken')
    expect(settings.localePreference).toBe('en')
    expect(localStorage.getItem('ftdash.bots.v1')).toBeNull()
    expect(localStorage.getItem('ftdash.settings.v1')).toBeNull()

    settings.clearStoredData()
    localStorage.setItem('ftdash.bots.v1', JSON.stringify([bot()]))
    const reopened = useSettingsStore(createPinia())
    expect(reopened.bots).toEqual([])
    expect(localStorage.getItem('ftdash.bots.v1')).toBeNull()
    settings.$dispose()
    reopened.$dispose()
  })

  it('does not let an earlier build overwrite the backend list after a second revocation', () => {
    const settings = useSettingsStore()
    const first = settings.addBot(bot())
    settings.remember = true
    settings.remember = false
    settings.remember = true
    const generation = JSON.parse(localStorage.getItem('ftdash.dataGeneration.v1')!)
    settings.remember = false
    settings.$dispose()
    sessionStorage.clear()

    const staleBots = [bot({ id: 'removed', wsToken: 'stale-token' })]
    for (const payload of [{ generation, bots: staleBots }, staleBots]) {
      localStorage.setItem('ftdash.bots.v1', JSON.stringify(payload))
      localStorage.setItem('ftdash.settings.v1', JSON.stringify({ remember: true }))
      const reopened = useSettingsStore(createPinia())
      expect(reopened.bots.map((entry) => entry.id)).toEqual([first.id])
      expect(reopened.remember).toBe(false)
      expect(localStorage.getItem('ftdash.bots.v1')).toBeNull()
      expect(localStorage.getItem('ftdash.settings.v1')).toBeNull()
      reopened.$dispose()
    }
  })

  it('makes the first bot active and keeps the live credentials in step', () => {
    const settings = useSettingsStore()
    const first = settings.addBot({
      name: 'main',
      baseUrl: 'https://a.example/api/v1',
      username: 'a',
      password: 'p',
    })
    expect(settings.activeBotId).toBe(first.id)
    expect(settings.baseUrl).toBe('https://a.example/api/v1')
    expect(settings.username).toBe('a')

    // A second bot does not steal the selection on its own.
    const second = settings.addBot({
      name: 'side',
      baseUrl: 'https://b.example/api/v1',
      username: 'b',
      password: 'q',
    })
    expect(settings.activeBotId).toBe(first.id)

    settings.setActiveBot(second.id)
    expect(settings.baseUrl).toBe('https://b.example/api/v1')
    expect(settings.password).toBe('q')
    expect(settings.activeBotName).toBe('side')
  })

  it('falls back to the next bot when the active one is removed', () => {
    const settings = useSettingsStore()
    const first = settings.addBot({
      baseUrl: 'https://a.example/api/v1',
      username: 'a',
      password: 'p',
    })
    const second = settings.addBot({
      baseUrl: 'https://b.example/api/v1',
      username: 'b',
      password: 'q',
    })
    settings.setActiveBot(second.id)

    settings.removeBot(second.id)
    expect(settings.activeBotId).toBe(first.id)
    expect(settings.baseUrl).toBe('https://a.example/api/v1')

    // Removing the last one leaves no connection behind.
    settings.removeBot(first.id)
    expect(settings.bots).toHaveLength(0)
    expect(settings.activeBotId).toBe('')
    expect(settings.hasCredentials).toBe(false)
  })

  it('restores the remembered bot on the next visit', () => {
    const settings = useSettingsStore()
    settings.remember = true
    const first = settings.addBot({
      name: 'main',
      baseUrl: 'https://a.example/api/v1',
      username: 'a',
      password: 'p',
    })
    settings.addBot({ baseUrl: 'https://b.example/api/v1', username: 'b', password: 'q' })
    expect(JSON.parse(localStorage.getItem(ACTIVE_BOT_KEY) as string)).toBe(first.id)

    setActivePinia(createPinia())
    const reopened = useSettingsStore()
    expect(reopened.bots).toHaveLength(2)
    expect(reopened.activeBotId).toBe(first.id)
    expect(reopened.password).toBe('p')
  })

  it('clears persisted data and resets in-memory controls and region preferences', async () => {
    const settings = useSettingsStore()
    settings.addBot({
      name: 'main',
      baseUrl: 'https://a.example/api/v1',
      username: 'a',
      password: 'p',
    })
    settings.localePreference = 'en'
    settings.timezone = 'UTC'
    settings.allowControls = true
    settings.remember = true
    settings.controlsAcknowledged = true

    settings.clearStoredData()
    await nextTick()

    expect(settings.bots).toHaveLength(0)
    expect(settings.activeBotId).toBe('')
    expect(settings.baseUrl).toBe('')
    expect(settings.username).toBe('')
    expect(settings.password).toBe('')
    expect(settings).not.toHaveProperty('wsToken')
    expect(settings.localePreference).toBe('system')
    expect(settings.timezone).toBe('browser')
    expect(settings.allowControls).toBe(false)
    expect(settings.remember).toBe(false)
    expect(settings.controlsAcknowledged).toBe(false)
    expect(localStorage.getItem(BOTS_KEY)).toBeNull()
    expect(localStorage.getItem(ACTIVE_BOT_KEY)).toBeNull()
    expect(sessionStorage.getItem(BOTS_SESSION_KEY)).toBeNull()
  })
})
