import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import type { Credentials, FreqtradeApiClient } from '@/data/freqtrade'
import {
  BotSessionController,
  HEARTBEAT_STALE_MS,
  type BotSessionSnapshot,
  type ConnectionState,
  type ErrorDescription,
  type ResourceName,
} from '@/data/freqtrade/session'
import { parseTimestamp } from '@/lib/format'
import { countTradeOutcomes } from '@/lib/stats'
import type { DeleteLockPayload, PairCandlesResponse } from '@/lib/types'
import { useSettingsStore } from './settings'

export type { ConnectionState }
export { HEARTBEAT_STALE_MS }

export const useBotStore = defineStore('bot', () => {
  const settings = useSettingsStore()

  const session = shallowRef<BotSessionController | null>(null)
  const connection = computed<ConnectionState>(() => session.value?.state.connection ?? 'idle')
  const errorKey = computed<ErrorDescription | null>(() => session.value?.state.errorKey ?? null)
  const latencyMs = computed<number | null>({
    get: () => session.value?.state.latencyMs ?? null,
    set: (value) => {
      if (session.value) session.value.state.latencyMs = value
    },
  })
  const lastFetchAt = computed<number | null>({
    get: () => session.value?.state.lastFetchAt ?? null,
    set: (value) => {
      if (session.value) session.value.state.lastFetchAt = value
    },
  })
  const refreshing = computed(() => session.value?.state.refreshing ?? false)
  const actionPending = computed(() => session.value?.state.actionPending ?? null)
  const snapshotStale = computed(() => session.value?.state.snapshotStale ?? false)
  const connectionRevision = ref(0)

  const showConfig = computed(() => session.value?.state.data.showConfig ?? null)
  const health = computed(() => session.value?.state.data.health ?? null)
  const resourceErrors = computed<Partial<Record<ResourceName, ErrorDescription | null>>>(
    () => session.value?.state.resourceErrors ?? {},
  )
  const healthRequestFailed = computed(() => Boolean(session.value?.state.resourceErrors.health))
  const sysinfo = computed(() => session.value?.state.data.sysinfo ?? null)
  const balance = computed(() => session.value?.state.data.balance ?? null)
  const profit = computed(() => session.value?.state.data.profit ?? null)
  const openTrades = computed(() => session.value?.state.data.openTrades ?? [])
  const count = computed(() => session.value?.state.data.count ?? null)
  const trades = computed(() => session.value?.state.data.trades ?? [])
  const tradeStats = computed(() => session.value?.state.data.tradeStats ?? null)
  const performanceStats = computed(() => session.value?.state.data.performance ?? [])
  const daily = computed(() => session.value?.state.data.daily ?? null)
  const weekly = computed(() => session.value?.state.data.weekly ?? null)
  const historicBalance = computed(() => session.value?.state.data.historicBalance ?? null)
  const monthly = computed(() => session.value?.state.data.monthly ?? null)
  const whitelist = computed(() => session.value?.state.data.whitelist ?? null)
  const blacklist = computed(() => session.value?.state.data.blacklist ?? null)
  const locks = computed(() => session.value?.state.data.locks ?? null)
  const logs = computed(() => session.value?.state.data.logs ?? null)
  const candleCache = computed(() => session.value?.state.data.candleCache ?? {})

  let lifecycleToken = 0
  let waitingForFirstOnline = false

  const snapshots = new Map<string, BotSessionSnapshot>()

  const stakeCurrency = computed(() => showConfig.value?.stake_currency ?? 'USDT')
  const fiatCurrency = computed(() => balance.value?.symbol ?? 'USD')
  const isLiveAccount = computed(() => showConfig.value?.dry_run === false)
  const investmentWallet = computed(() => {
    const walletCurrency = showConfig.value?.proxy_coin || balance.value?.stake
    return balance.value?.currencies.find(
      (wallet) => !wallet.is_position && wallet.currency === walletCurrency,
    )
  })
  const availableBalance = computed(() => investmentWallet.value?.bot_owned ?? null)
  const availableBalanceCurrency = computed(() =>
    availableBalance.value === null ? '' : (investmentWallet.value?.currency ?? ''),
  )
  const positionValue = computed(() =>
    (balance.value?.currencies ?? [])
      .filter((currency) => currency.is_position)
      .reduce((sum, currency) => sum + (currency.est_stake ?? 0), 0),
  )
  const tradeOutcomes = computed(() => countTradeOutcomes(tradeStats.value))
  const winRate = computed(() => {
    const outcomes = tradeOutcomes.value
    if (!outcomes) return null
    const decided = outcomes.wins + outcomes.losses
    return decided > 0 ? (outcomes.wins / decided) * 100 : null
  })
  const heartbeatTimestamp = computed(() => {
    const timestamp = health.value?.last_process_ts ?? health.value?.last_process ?? null
    return parseTimestamp(timestamp)
  })
  const heartbeatNow = ref(Date.now())
  watch(
    [heartbeatTimestamp, connection],
    ([timestamp, state], _, onCleanup) => {
      heartbeatNow.value = Date.now()
      if (timestamp === null || state === 'idle' || state === 'unauthorized') return
      const timer = setInterval(() => (heartbeatNow.value = Date.now()), 1_000)
      onCleanup(() => clearInterval(timer))
    },
    { flush: 'sync' },
  )
  const heartbeatAgeMs = computed(() =>
    heartbeatTimestamp.value === null ? null : heartbeatNow.value - heartbeatTimestamp.value,
  )
  const closedTrades = computed(() => trades.value.filter((trade) => !trade.is_open))
  const closedByRecency = computed(() =>
    [...closedTrades.value].sort((a, b) => (b.close_timestamp ?? 0) - (a.close_timestamp ?? 0)),
  )
  const tradesByPair = computed(() => {
    const map = new Map<string, typeof trades.value>()
    for (const trade of trades.value) {
      const list = map.get(trade.pair) ?? []
      list.push(trade)
      map.set(trade.pair, list)
    }
    return map
  })
  const activeBotName = computed(() => settings.activeBotName)
  const writesAllowed = computed(
    () =>
      settings.writesEnabled &&
      connection.value === 'online' &&
      showConfig.value?.state !== 'stopped' &&
      !snapshotStale.value &&
      session.value?.state.coreReady === true &&
      session.value?.state.tradesReady === true &&
      actionPending.value === null,
  )
  const canResume = computed(
    () =>
      writesAllowed.value ||
      (settings.writesEnabled &&
        connection.value === 'online' &&
        session.value?.state.configReady === true &&
        showConfig.value?.state === 'stopped' &&
        actionPending.value === null),
  )
  const canDeleteLocks = computed(
    () => writesAllowed.value && session.value?.state.locksReady === true,
  )

  function createSession(
    botId = settings.activeBotId,
    credentials = currentCredentials(),
  ): BotSessionController {
    return new BotSessionController({
      botId,
      credentials,
      pollIntervalSeconds: settings.pollIntervalSeconds,
    })
  }

  function currentCredentials(): Credentials {
    return {
      baseUrl: settings.baseUrl,
      username: settings.username,
      password: settings.password,
    }
  }

  function ensureSession(): BotSessionController {
    if (!session.value) session.value = createSession()
    return session.value
  }

  function applyConfigMetadata() {
    const botName = showConfig.value?.bot_name
    if (typeof botName === 'string' && botName) document.title = `FT Dash · ${botName}`
  }

  // --- data loading --------------------------------------------------------

  function refreshAll() {
    return ensureSession().refreshAll()
  }

  function refreshCore() {
    return ensureSession().refreshCore()
  }

  function refreshSystem() {
    return ensureSession()
      .refreshSystem()
      .then((result) => {
        applyConfigMetadata()
        return result
      })
  }

  function resetData() {
    ensureSession().resetData()
  }

  function startPolling() {
    ensureSession().startPolling()
  }

  watch(
    () => settings.pollIntervalSeconds,
    (seconds) => session.value?.setPollingInterval(seconds),
  )

  function stopPolling() {
    session.value?.stopPolling()
  }

  // --- connection lifecycle ------------------------------------------------

  function isCurrentLifecycle(token: number): boolean {
    return token === lifecycleToken
  }

  async function connectForLifecycle(token: number): Promise<boolean> {
    const localDataRevision = settings.localDataRevision
    if (!isCurrentLifecycle(token) || !settings.isLocalDataRevisionCurrent(localDataRevision))
      return false
    if (!settings.baseUrl || !settings.username || !settings.password) {
      return false
    }
    const current = ensureSession()
    const ok = await current.connect()
    if (
      !isCurrentLifecycle(token) ||
      current !== session.value ||
      !settings.isLocalDataRevisionCurrent(localDataRevision)
    )
      return false
    if (!ok) {
      /*
       * The API answered and only the bot was not ready — a restarting trader answers 5xx.
       * Polling from here is what lets the page heal on its own; a rejected password would
       * only hammer the API, so that case stays a manual retry.
       */
      if (current.state.data.showConfig && current.state.connection === 'unreachable') {
        waitingForFirstOnline = true
        startPolling()
      }
      return false
    }
    activateConnection()
    startPolling()
    return true
  }

  function activateConnection() {
    waitingForFirstOnline = false
    settings.persistBots()
    applyConfigMetadata()
  }

  function stopLifecycle() {
    waitingForFirstOnline = false
    stopPolling()
    session.value?.stop()
  }

  async function connect(): Promise<boolean> {
    if (
      actionPending.value !== null ||
      !settings.isLocalDataRevisionCurrent(settings.localDataRevision)
    )
      return false
    const token = ++lifecycleToken
    stopLifecycle()
    const current = ensureSession()
    if (current.state.botId !== settings.activeBotId) {
      current.setBot(settings.activeBotId, currentCredentials())
    } else if (current.updateCredentials(currentCredentials())) {
      snapshots.delete(settings.activeBotId)
      connectionRevision.value += 1
    }
    return connectForLifecycle(token)
  }

  async function switchBotForLifecycle(id: string, token: number): Promise<boolean> {
    if (!settings.isLocalDataRevisionCurrent(settings.localDataRevision)) return false
    const previous = settings.activeBotId
    if (previous) snapshots.set(previous, ensureSession().captureSnapshot())
    stopLifecycle()
    settings.setActiveBot(id)
    const current = ensureSession()
    current.setBot(id, currentCredentials(), snapshots.get(id))
    return connectForLifecycle(token)
  }

  async function switchBot(id: string): Promise<boolean> {
    if (id === settings.activeBotId) return true
    if (actionPending.value !== null) return false
    const token = ++lifecycleToken
    return switchBotForLifecycle(id, token)
  }

  async function removeBot(id: string): Promise<boolean> {
    if (id !== settings.activeBotId) {
      settings.removeBot(id)
      snapshots.delete(id)
      return true
    }
    if (actionPending.value !== null) return false
    const next = settings.bots.find((entry) => entry.id !== id)
    if (!next) {
      ++lifecycleToken
      stopLifecycle()
      settings.removeBot(id)
      snapshots.delete(id)
      resetData()
      return true
    }

    const token = ++lifecycleToken
    const switched = await switchBotForLifecycle(next.id, token)
    if (!switched) {
      if (!isCurrentLifecycle(token)) return false
      await switchBotForLifecycle(id, token)
      return false
    }
    if (!isCurrentLifecycle(token)) return false
    settings.removeBot(id)
    snapshots.delete(id)
    return true
  }

  function autoConnect() {
    if (!settings.hasCredentials) return Promise.resolve(false)
    return connect()
  }

  function cleanup() {
    lifecycleToken += 1
    stopLifecycle()
    session.value?.cleanup()
    session.value = null
    snapshots.clear()
    if (typeof document !== 'undefined') document.title = 'FT Dash'
  }

  watch(() => settings.localDataRevision, cleanup, { flush: 'sync' })

  watch(connection, (state) => {
    if (
      state === 'online' &&
      waitingForFirstOnline &&
      settings.isLocalDataRevisionCurrent(settings.localDataRevision)
    )
      activateConnection()
  })

  // --- write actions -------------------------------------------------------

  function runAction<T>(
    name: string,
    task: (client: FreqtradeApiClient) => Promise<T>,
    allowed = writesAllowed.value,
  ) {
    if (!allowed || !settings.isLocalDataRevisionCurrent(settings.localDataRevision))
      return Promise.resolve(null)
    const token = lifecycleToken
    const localDataRevision = settings.localDataRevision
    return ensureSession()
      .runAction(name, task)
      .then((result) => {
        if (!isCurrentLifecycle(token) || !settings.isLocalDataRevisionCurrent(localDataRevision))
          return null
        return result
      })
  }

  function clearCandleWarning(): void {
    session.value?.clearCandleWarning()
  }

  function fetchCandles(
    pair: string,
    timeframe: string,
    limit = 180,
  ): Promise<PairCandlesResponse | null> {
    return ensureSession().fetchCandles(pair, timeframe, limit, [
      'date',
      'open',
      'high',
      'low',
      'close',
      'volume',
    ])
  }

  return {
    // state
    connection,
    connectionRevision,
    errorKey,
    latencyMs,
    lastFetchAt,
    refreshing,
    actionPending,
    showConfig,
    health,
    healthRequestFailed,
    resourceErrors,
    sysinfo,
    balance,
    profit,
    openTrades,
    count,
    trades,
    tradeStats,
    performance: performanceStats,
    daily,
    weekly,
    monthly,
    historicBalance,
    whitelist,
    blacklist,
    locks,
    logs,
    candleCache,
    // getters
    stakeCurrency,
    fiatCurrency,
    availableBalance,
    availableBalanceCurrency,
    positionValue,
    winRate,
    tradeOutcomes,
    isLiveAccount,
    heartbeatAgeMs,
    closedTrades,
    closedByRecency,
    tradesByPair,
    writesAllowed,
    canResume,
    canDeleteLocks,
    activeBotName,
    labelWithBot: (label: string) =>
      activeBotName.value ? `${label} · ${activeBotName.value}` : label,
    // lifecycle
    connect,
    autoConnect,
    switchBot,
    removeBot,
    refreshAll,
    refreshHistoricBalance: () => ensureSession().refreshHistoricBalance(),
    refreshCore,
    refreshSystem,
    resetData,
    startPolling,
    stopPolling,
    cleanup,
    pollIntervalSeconds: computed(() => settings.pollIntervalSeconds),
    clearCandleWarning,
    fetchCandles,
    forceExit: (tradeid: number | string, ordertype: 'market' | 'limit' = 'market') =>
      runAction('forceExit', (api) => api.forceExit({ tradeid, ordertype })),
    start: () => runAction('start', (api) => api.start(), canResume.value),
    stop: () => runAction('stop', (api) => api.stop()),
    pauseEntries: () => runAction('pause', (api) => api.pause()),
    reloadConfig: () => runAction('reloadConfig', (api) => api.reloadConfig()),
    addBlacklist: (pairs: string[]) => runAction('blacklistAdd', (api) => api.addBlacklist(pairs)),
    deleteBlacklist: (pairs: string[]) =>
      runAction('blacklistDelete', (api) => api.deleteBlacklist(pairs)),
    deleteLock: (payload: DeleteLockPayload) =>
      runAction(
        'lockDelete',
        (api) => api.deleteLock(payload),
        canDeleteLocks.value &&
          Boolean(
            locks.value?.locks.some(
              (lock) => lock.active && lock.id === payload.lockid && lock.pair === payload.pair,
            ),
          ),
      ),
  }
})
