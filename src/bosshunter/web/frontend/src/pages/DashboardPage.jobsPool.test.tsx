import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import DashboardPage from './DashboardPage'

function jsonResponse(body: unknown, ok = true) {
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 500,
    headers: { 'Content-Type': 'application/json' },
  })
}

function makeJob(id: string, index: number) {
  return {
    id,
    title: `测试岗位 ${index}`,
    company: `测试公司 ${index}`,
    salary: '150-200元/天',
    city: '广州',
    experience: '经验不限',
    education: '本科',
    recruitment_type: 'campus',
    jd: '岗位描述',
    score: 80,
    score_reason: '匹配',
    greeting: '招呼语',
    status: 'ready',
    source_platform: 'boss',
    hr_name: '',
    hr_title: '',
    hr_active: '刚刚活跃',
    company_size: '',
    company_industry: '',
    url: 'https://www.zhipin.com/job_detail/test.html',
    created_at: '2026-12-17 09:00:00',
  }
}

function stubDashboardFetch(deliverResponse: Record<string, unknown> = {}) {
  const allIds = ['j1', 'j2', 'j3', 'j4', 'j5']
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/workbench' && (!init?.method || init.method === 'GET')) {
      return jsonResponse({
        funnel: {}, funnel_today: {}, pending_confirmation: [], pending_greetings: [],
        send_errors: [], needs_resume: [], send_quota: {}, task: null, last_task: null,
      })
    }
    if (url.startsWith('/api/jobs/search') && url.includes('ids_only=1')) {
      return jsonResponse({ ids: allIds, total: allIds.length, all_total: allIds.length })
    }
    if (url.startsWith('/api/jobs/search')) {
      return jsonResponse({
        items: [makeJob('j1', 1), makeJob('j2', 2)],
        total: allIds.length,
        all_total: allIds.length,
      })
    }
    if (url.startsWith('/api/jobs?deleted=only')) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'X-Total-Count': '0' },
      })
    }
    if (url === '/api/workbench/deliver' && init?.method === 'POST') {
      return jsonResponse({
        id: 'delivery-task', mode: 'deliver', label: '确认投递', status: 'running',
        logs: [], stop_requested: false, queued_count: 2, already_queued_count: 0,
        skipped_count: 3, ...deliverResponse,
      })
    }
    if (url === '/api/jobs/soft-delete' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'))
      return jsonResponse({ affected_count: Array.isArray(body.job_ids) ? body.job_ids.length : 0 })
    }
    if (url === '/api/agent/state') return jsonResponse({ preferences: { blocked_companies: [] } })
    return jsonResponse({})
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('DashboardPage jobs pool select all', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('selects every job matching the current filters across pages and can cancel', async () => {
    const fetchMock = stubDashboardFetch()
    render(<DashboardPage view="jobs" />)

    fireEvent.click(await screen.findByRole('button', { name: '全选全部 5 条' }))
    expect(await screen.findByText('已全选当前筛选结果 5 条岗位。')).toBeTruthy()
    expect(screen.getByText('已选择 5 条')).toBeTruthy()
    const idsRequest = fetchMock.mock.calls.find(([url]) => String(url).includes('/api/jobs/search?') && String(url).includes('ids_only=1'))
    expect(idsRequest).toBeTruthy()
    expect(String(idsRequest?.[0])).toContain('limit=15')
    expect(String(idsRequest?.[0])).toContain('offset=0')

    fireEvent.click(screen.getByRole('button', { name: '取消全选' }))
    await waitFor(() => expect(screen.getByText('已选择 0 条')).toBeTruthy())
  })

  it('delivers only eligible jobs from a select-all selection and reports skipped jobs', async () => {
    const fetchMock = stubDashboardFetch()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<DashboardPage view="jobs" />)

    fireEvent.click(await screen.findByRole('button', { name: '全选全部 5 条' }))
    await screen.findByText('已全选当前筛选结果 5 条岗位。')
    fireEvent.click(screen.getByRole('button', { name: /BOSS 一键投递已选/ }))

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url, init]) => String(url) === '/api/workbench/deliver' && init?.method === 'POST')).toBe(true)
    })
    const deliverCall = fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/workbench/deliver' && init?.method === 'POST')
    expect(JSON.parse(String(deliverCall?.[1]?.body))).toEqual({
      job_ids: ['j1', 'j2', 'j3', 'j4', 'j5'],
      only_eligible: true,
    })
    expect(await screen.findByText(/已自动跳过 3 个不符合投递条件的岗位/)).toBeTruthy()
    expect(screen.getByText('已选择 0 条')).toBeTruthy()
  })

  it('moves every job selected across pages into the recycle bin in one batch', async () => {
    const fetchMock = stubDashboardFetch()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<DashboardPage view="jobs" />)

    fireEvent.click(await screen.findByRole('button', { name: '全选全部 5 条' }))
    await screen.findByText('已全选当前筛选结果 5 条岗位。')
    fireEvent.click(screen.getByRole('button', { name: '移入回收站' }))

    expect(await screen.findByText('已移入回收站 5 条岗位。')).toBeTruthy()
    const deleteCall = fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/jobs/soft-delete' && init?.method === 'POST')
    expect(JSON.parse(String(deleteCall?.[1]?.body))).toEqual({
      job_ids: ['j1', 'j2', 'j3', 'j4', 'j5'],
      confirmed: true,
    })
  })
})
