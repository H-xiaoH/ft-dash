import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  describeError,
  FreqtradeApiClient,
  FreqtradeApiClient as FreqtradeApi,
  normalizeBaseUrl,
} from '@/data/freqtrade'

const credentials = {
  baseUrl: 'https://bot.example.com',
  username: 'apiuser',
  password: 'secret',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function tradeResponse(enter_tag?: unknown) {
  return {
    trade_id: 1,
    pair: 'BTC/USDT',
    base_currency: 'BTC',
    quote_currency: 'USDT',
    is_open: true,
    exchange: 'okx',
    amount: 1,
    stake_amount: 10,
    strategy: 's',
    fee_open: 0.001,
    open_date: '2026-11-16T00:00:00Z',
    open_timestamp: 1,
    open_rate: 10,
    open_trade_value: 10,
    enter_tag,
  }
}

describe('blacklist business errors', () => {
  it.each(['addBlacklist', 'deleteBlacklist'] as const)(
    'rejects errors in a successful %s response',
    async (method) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          jsonResponse({
            blacklist: [],
            errors: { '[': { error_msg: 'Invalid pattern' } },
          }),
        ),
      )
      const api = new FreqtradeApiClient(credentials)
      await expect(api[method](['['])).rejects.toMatchObject({
        kind: 'rejected',
        endpoint: '/blacklist',
      })
    },
  )
})

describe('normalizeBaseUrl', () => {
  it('adds the scheme and /api/v1 path', () => {
    expect(normalizeBaseUrl('bot.example.com')).toBe('https://bot.example.com/api/v1')
    expect(normalizeBaseUrl('https://bot.example.com/')).toBe('https://bot.example.com/api/v1')
    expect(normalizeBaseUrl('https://bot.example.com/api/v1/')).toBe(
      'https://bot.example.com/api/v1',
    )
    expect(normalizeBaseUrl('http://192.168.1.10:8080')).toBe('http://192.168.1.10:8080/api/v1')
  })

  it('keeps custom reverse-proxy paths and relative dev proxies', () => {
    expect(normalizeBaseUrl('https://bot.example.com/freqtrade')).toBe(
      'https://bot.example.com/freqtrade/api/v1',
    )
    expect(normalizeBaseUrl('/ft-api')).toBe('/ft-api')
    expect(normalizeBaseUrl('   ')).toBe('')
  })
})

describe('FreqtradeApi', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('refuses an empty base url', () => {
    expect(() => new FreqtradeApi({ ...credentials, baseUrl: '  ' })).toThrow(ApiError)
  })

  it('sends basic auth and serialises query parameters', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ trades: [], trades_count: 0, offset: 100, total_trades: 0 }),
    )
    const api = new FreqtradeApi(credentials)
    await api.trades({ limit: 50, offset: 100 })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://bot.example.com/api/v1/trades?limit=50&offset=100')
    const headers = init.headers as Record<string, string>
    expect(headers.Authorization).toBe(`Basic ${btoa('apiuser:secret')}`)
    expect(init.credentials).toBe('omit')
  })

  it('requests recent closed trades by close time rather than trade id', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ trades: [], trades_count: 0, offset: 0, total_trades: 0 }),
    )
    const api = new FreqtradeApi(credentials)
    await api.trades({ limit: 300, order_by_id: false })
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      'https://bot.example.com/api/v1/trades?limit=300&order_by_id=false',
    )
  })

  it('drops empty query values and repeats array values', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(jsonResponse({ blacklist: [] }))
    const api = new FreqtradeApi(credentials)
    await api.deleteBlacklist(['BTC/.*', 'ETH/.*'])

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.method).toBe('DELETE')
    expect(url).toContain('pairs_to_delete=BTC%2F.*&pairs_to_delete=ETH%2F.*')
  })

  it('uses an explicitly supplied bearer token for REST calls', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'pong' }))
    const api = new FreqtradeApi(credentials)
    api.transport.setBearerToken('jwt-token')
    await api.ping()

    const [, secondInit] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((secondInit.headers as Record<string, string>).Authorization).toBe('Bearer jwt-token')
  })

  it('retries once with basic auth when the cached bearer is rejected', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ detail: 'Could not validate credentials' }, 401))
      .mockResolvedValueOnce(jsonResponse({ status: 'pong' }))
    const api = new FreqtradeApi(credentials)
    api.transport.setBearerToken('stale-token')
    await expect(api.ping()).resolves.toEqual({ status: 'pong' })

    const [, retryInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect((retryInit.headers as Record<string, string>).Authorization).toBe(
      `Basic ${btoa('apiuser:secret')}`,
    )
  })

  it('does not retry forever when both bearer and basic are rejected', async () => {
    const fetchMock = vi.mocked(fetch)
    fetchMock
      // A fresh Response per call: a body can only be read once.
      .mockImplementation(() => Promise.resolve(jsonResponse({ detail: 'Unauthorized' }, 401)))
    const api = new FreqtradeApi(credentials)
    api.transport.setBearerToken('stale-token')
    await expect(api.ping()).rejects.toMatchObject({ kind: 'auth' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('maps 401 responses to an auth error', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ detail: 'Incorrect username or password' }, 401),
    )
    const api = new FreqtradeApi(credentials)
    await expect(api.ping()).rejects.toMatchObject({ kind: 'auth', status: 401 })
  })

  it('maps transport failures to a cors/unreachable hint', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const api = new FreqtradeApi(credentials)
    await expect(api.ping()).rejects.toMatchObject({ kind: 'cors' })
  })

  it('times out slow requests', async () => {
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const api = new FreqtradeApi(credentials)
    await expect(api.request('/status', { timeoutMs: 10 })).rejects.toMatchObject({
      kind: 'timeout',
    })
  })

  it('covers a response body stall with the same request timeout', async () => {
    let requestSignal: AbortSignal | undefined
    vi.mocked(fetch).mockImplementationOnce((_input, init) => {
      requestSignal = init?.signal as AbortSignal
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () =>
          new Promise<string>((_resolve, reject) => {
            requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason))
          }),
      } as Response)
    })
    const api = new FreqtradeApiClient(credentials)

    await expect(api.request('/status', { timeoutMs: 10 })).rejects.toMatchObject({
      kind: 'timeout',
    })
  })

  it('classifies an external abort while reading the response body', async () => {
    const abort = new AbortController()
    let requestSignal: AbortSignal | undefined
    vi.mocked(fetch).mockImplementationOnce((_input, init) => {
      requestSignal = init?.signal as AbortSignal
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () =>
          new Promise<string>((_resolve, reject) => {
            requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason))
          }),
      } as Response)
    })
    const api = new FreqtradeApiClient(credentials)
    const pending = api.request('/status', { signal: abort.signal, timeoutMs: 1_000 })

    abort.abort()

    await expect(pending).rejects.toMatchObject({ kind: 'aborted' })
  })

  it('retains endpoint, status and detail on current-contract HTTP errors', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ detail: 'schema mismatch' }, 500))
    const api = new FreqtradeApiClient(credentials)

    await expect(api.request('/status')).rejects.toMatchObject({
      kind: 'http',
      status: 500,
      detail: 'schema mismatch',
      url: 'https://bot.example.com/api/v1/status',
    })
  })

  it("surfaces the bot's own `error` message, not a bare status", async () => {
    // A stopped trader answers /count with this, and "HTTP 502" alone says nothing.
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ error: 'Error querying /api/v1/count: trader is not running' }, 502),
    )
    const api = new FreqtradeApiClient(credentials)

    await expect(api.count()).rejects.toMatchObject({
      kind: 'http',
      status: 502,
      detail: 'Error querying /api/v1/count: trader is not running',
    })
  })

  it.each([42, false, {}, []].map((enter_tag) => ({ enter_tag })))(
    'rejects invalid trade enter_tag $enter_tag at the API boundary',
    async ({ enter_tag }) => {
      const trade = tradeResponse(enter_tag)
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse([trade]))
      const api = new FreqtradeApiClient(credentials)
      await expect(api.status()).rejects.toMatchObject({
        kind: 'parse',
        detail: 'response[0].enter_tag: expected a string or null',
      })
    },
  )

  it.each(['signal', '', null, undefined].map((enter_tag) => ({ enter_tag })))(
    'accepts nullable or omitted trade enter_tag $enter_tag',
    async ({ enter_tag }) => {
      vi.mocked(fetch).mockResolvedValueOnce(jsonResponse([tradeResponse(enter_tag)]))
      const api = new FreqtradeApiClient(credentials)
      const trades = await api.status()
      expect(trades[0]?.enter_tag).toBe(enter_tag)
    },
  )

  it('validates enter_tag in closed-trade pages too', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        trades: [tradeResponse(42)],
        trades_count: 1,
        offset: 0,
        total_trades: 1,
      }),
    )
    const api = new FreqtradeApiClient(credentials)
    await expect(api.trades()).rejects.toMatchObject({
      kind: 'parse',
      detail: 'response.trades[0].enter_tag: expected a string or null',
    })
  })

  it('accepts daily rows whose fiat side is null', async () => {
    // A bot with no fiat converter answers null here; the app never reads it.
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        data: [
          {
            date: '2026-10-24',
            abs_profit: 1.5,
            rel_profit: 0.015,
            starting_balance: 100,
            fiat_value: null,
            trade_count: 3,
          },
        ],
        fiat_display_currency: null,
        stake_currency: 'USDT',
      }),
    )
    const api = new FreqtradeApiClient(credentials)

    const daily = await api.daily(60)
    expect(daily.data[0]?.fiat_value).toBeNull()
    expect(daily.data[0]?.abs_profit).toBe(1.5)
  })

  it('still rejects a daily row that is missing what the chart draws', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        data: [{ date: '2026-10-24', rel_profit: 0.01, starting_balance: 100, trade_count: 1 }],
        fiat_display_currency: null,
        stake_currency: 'USDT',
      }),
    )
    const api = new FreqtradeApiClient(credentials)

    // `abs_profit` is the bar height: without it there is nothing to draw.
    await expect(api.daily(60)).rejects.toMatchObject({ kind: 'parse' })
  })

  it('accepts a health response with no heartbeat yet', async () => {
    // A stopped bot reports null here; rejecting it failed the whole core group.
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        last_process: null,
        last_process_ts: null,
        bot_start: '2026-10-29T21:29:15.745930Z',
        bot_start_ts: 1793309355,
        bot_startup: '2026-10-29T21:30:45.365973Z',
        bot_startup_ts: 1793309445,
      }),
    )
    const api = new FreqtradeApiClient(credentials)

    await expect(api.health()).resolves.toMatchObject({
      last_process: null,
      last_process_ts: null,
    })
  })

  it('surfaces FastAPI validation detail', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ detail: [{ msg: 'field required', type: 'value_error' }] }, 422),
    )
    const api = new FreqtradeApi(credentials)
    await expect(api.forceExit({ tradeid: 1 })).rejects.toMatchObject({
      kind: 'http',
      detail: 'field required',
      status: 422,
    })
  })

  it('parses the current pair candles datetime field', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        strategy: 'SampleStrategy',
        pair: 'BTC/USDT',
        timeframe: '5m',
        timeframe_ms: 300_000,
        columns: ['date', 'open', 'high', 'low', 'close', 'volume'],
        data: [['2026-10-25T00:00:00+00:00', 100, 101, 99, 100.5, 12]],
        length: 1,
        buy_signals: 0,
        sell_signals: 0,
        last_analyzed: '2026-10-25T00:05:00+00:00',
        last_analyzed_ts: 1792886700,
      }),
    )
    const api = new FreqtradeApiClient(credentials)

    const response = await api.pairCandles('BTC/USDT', '5m', 180, [
      'date',
      'open',
      'high',
      'low',
      'close',
      'volume',
    ])

    expect(response.last_analyzed).toBe('2026-10-25T00:05:00+00:00')
    expect(response.data).toHaveLength(1)
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
    expect(init.method).toBe('POST')
  })
})

describe('describeError', () => {
  it('maps each error kind to a translation key', () => {
    expect(describeError(new ApiError('auth', 'nope')).key).toBe('errors.auth')
    expect(describeError(new ApiError('cors', 'blocked')).key).toBe('errors.cors')
    expect(describeError(new ApiError('http', 'boom', { status: 500 })).key).toBe('errors.http')
    expect(describeError(new Error('whatever')).key).toBe('errors.unknown')
  })

  it('explains a missing endpoint and an out-of-state bot in plain language', () => {
    expect(describeError(new ApiError('http', 'Not Found', { status: 404 })).key).toBe(
      'errors.notFound',
    )
    expect(
      describeError(
        new ApiError('http', 'Bot is not in the correct state.', {
          status: 502,
          detail: 'Bot is not in the correct state.',
        }),
      ).key,
    ).toBe('errors.notInState')
  })
})
