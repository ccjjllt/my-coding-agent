import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_WEB_FETCH_BYTES,
  WebFetchTool,
  fetchPublicHttpUrl,
  isBlockedHostname,
  validatePublicHttpUrl,
} from './WebFetchTool.mjs'
import {
  MAX_WEB_SEARCH_QUERY_CHARS,
  MAX_WEB_SEARCH_RESULTS,
  WebSearchTool,
  parseDuckDuckGoResults,
} from './WebSearchTool.mjs'

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }]

describe('WebFetchTool hardening', () => {
  it('rejects non-http and local/private URLs before fetching', async () => {
    let called = false
    const fetch = async () => {
      called = true
      return new Response('unexpected')
    }

    const fileResult = await WebFetchTool.call({ url: 'file:///etc/passwd' }, { fetch, dnsLookup: publicDns })
    const localResult = await WebFetchTool.call({ url: 'http://127.0.0.1:8080/secret' }, { fetch, dnsLookup: publicDns })

    assert.equal(fileResult.isError, true)
    assert.equal(localResult.isError, true)
    assert.equal(fileResult.metadata.rejected, true)
    assert.equal(localResult.metadata.rejected, true)
    assert.equal(called, false)
  })

  it('rejects public hostnames that resolve to private addresses', async () => {
    const result = await WebFetchTool.call(
      { url: 'https://example.test/page' },
      {
        fetch: async () => new Response('unexpected'),
        dnsLookup: async () => [{ address: '10.0.0.5', family: 4 }],
      },
    )

    assert.equal(result.isError, true)
    assert.match(result.output, /private address/)
  })

  it('validates every redirect target before following it', async () => {
    const calls = []
    const fetch = async (url) => {
      calls.push(url)
      return new Response('', {
        status: 302,
        headers: { location: 'http://localhost/admin' },
      })
    }

    await assert.rejects(
      fetchPublicHttpUrl(new URL('https://example.test/start'), { fetchImpl: fetch, lookup: publicDns }),
      /local and private network hosts/,
    )
    assert.deepEqual(calls, ['https://example.test/start'])
  })

  it('bounds response reads and reports truncation metadata', async () => {
    const body = 'x'.repeat(MAX_WEB_FETCH_BYTES + 1024)
    const result = await WebFetchTool.call(
      { url: 'https://example.test/large' },
      {
        fetch: async () => new Response(body, { headers: { 'content-type': 'text/plain' } }),
        dnsLookup: publicDns,
      },
    )

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.bytesRead, MAX_WEB_FETCH_BYTES)
    assert.equal(result.metadata.responseTruncated, true)
    assert.equal(result.metadata.maxBytes, MAX_WEB_FETCH_BYTES)
  })

  it('strips credentials from accepted URLs', () => {
    const validation = validatePublicHttpUrl('https://user:pass@example.test/path')

    assert.equal(validation.ok, true)
    assert.equal(validation.url.href, 'https://example.test/path')
  })

  it('does not treat ordinary hostnames starting with private IPv6 prefixes as private addresses', () => {
    assert.equal(isBlockedHostname('fc-docs.example'), false)
    assert.equal(isBlockedHostname('fdn.example'), false)
    assert.equal(isBlockedHostname('fd00::1'), true)
  })
})

describe('WebSearchTool hardening', () => {
  it('rejects empty and oversized queries before fetching', async () => {
    let called = false
    const context = {
      fetch: async () => {
        called = true
        return new Response('unexpected')
      },
      dnsLookup: publicDns,
    }

    const empty = await WebSearchTool.call({ query: '   ' }, context)
    const huge = await WebSearchTool.call({ query: 'x'.repeat(MAX_WEB_SEARCH_QUERY_CHARS + 1) }, context)

    assert.equal(empty.isError, true)
    assert.equal(huge.isError, true)
    assert.equal(empty.metadata.rejected, true)
    assert.equal(huge.metadata.rejected, true)
    assert.equal(called, false)
  })

  it('parses DuckDuckGo results, decodes uddg URLs, and filters unsafe result URLs', () => {
    const html = [
      resultHtml('/l/?uddg=https%3A%2F%2Fexample.com%2Fone', 'One &amp; Title', 'One snippet'),
      resultHtml('/l/?uddg=http%3A%2F%2F127.0.0.1%2Fadmin', 'Local', 'Private snippet'),
      resultHtml('https://docs.example.com/two', 'Two', 'Two snippet'),
    ].join('\n')

    const results = parseDuckDuckGoResults(html, 10)

    assert.deepEqual(results.map(r => r.url), ['https://example.com/one', 'https://docs.example.com/two'])
    assert.equal(results[0].title, 'One & Title')
  })

  it('clamps max_results and returns bounded metadata', async () => {
    const html = Array.from({ length: MAX_WEB_SEARCH_RESULTS + 5 }, (_, i) =>
      resultHtml(`/l/?uddg=https%3A%2F%2Fexample.com%2F${i}`, `Title ${i}`, `Snippet ${i}`),
    ).join('\n')

    const result = await WebSearchTool.call(
      { query: 'agent hardening', max_results: MAX_WEB_SEARCH_RESULTS + 100 },
      {
        fetch: async () => new Response(html, { headers: { 'content-type': 'text/html' } }),
        dnsLookup: publicDns,
      },
    )

    assert.equal(result.isError || false, false)
    assert.equal(result.metadata.maxResults, MAX_WEB_SEARCH_RESULTS)
    assert.equal(result.metadata.count, MAX_WEB_SEARCH_RESULTS)
    assert.match(result.output, /1\. Title 0/)
    assert.doesNotMatch(result.output, /Title 10/)
  })

  it('returns an aborted result when the parent signal is already cancelled', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))

    const result = await WebSearchTool.call({ query: 'anything' }, { signal: controller.signal, fetch: async () => new Response('') })

    assert.equal(result.isError, true)
    assert.equal(result.metadata.aborted, true)
    assert.match(result.output, /cancelled/)
  })
})

function resultHtml(url, title, snippet) {
  return `<a class="result__a" href="${url}">${title}</a><a class="result__snippet">${snippet}</a>`
}
