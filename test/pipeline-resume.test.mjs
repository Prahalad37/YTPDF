import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { JobStore } from '../dist-electron/electron/jobs/store.js'
import { PipelineManager } from '../dist-electron/electron/jobs/pipeline.js'
import { canTransition } from '../dist-electron/electron/jobs/state.js'

const SAMPLE_VIDEO = path.join(tmpdir(), 'ytpdf-pipeline-resume-sample.mp4')

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const value = await fn()
    if (value) return value
    await sleep(30)
  }
  throw new Error(`timeout waiting for ${label}`)
}

function makeRecord(overrides) {
  const now = new Date().toISOString()
  return {
    id: 'job-1',
    request: { kind: 'local', filePath: SAMPLE_VIDEO },
    createdAt: now,
    updatedAt: now,
    state: 'queued',
    fallbackRequired: false,
    progress: { stage: 'queued', message: 'Queued', percent: 0 },
    frames: [],
    skippedBlank: 0,
    skippedDuplicate: 0,
    logs: [],
    ...overrides,
  }
}

describe('job state recovery', () => {
  it('allows queued jobs to fail on restart', () => {
    assert.equal(canTransition('queued', 'failed'), true)
  })
})

describe('JobStore student state', () => {
  it('does not let a stale pipeline save clobber quiz progress', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-student-'))
    const store = new JobStore(dir)
    await store.init()
    await store.save(
      makeRecord({
        id: 'stu-job',
        state: 'done',
        progress: { stage: 'done', message: 'Complete', percent: 100 },
        studentStateJson: JSON.stringify({
          version: 1,
          bookmarkedQuestionIds: [],
          solvedQuestionIds: [],
        }),
      }),
    )

    const stale = await store.get('stu-job')
    assert.ok(stale)
    await store.patchStudentState(
      'stu-job',
      JSON.stringify({
        version: 1,
        bookmarkedQuestionIds: ['q1'],
        solvedQuestionIds: ['q1'],
      }),
    )

    stale.title = 'renamed'
    stale.updatedAt = new Date().toISOString()
    await store.save(stale)

    const after = await store.get('stu-job')
    assert.equal(after?.title, 'renamed')
    assert.deepEqual(JSON.parse(after?.studentStateJson ?? '{}').bookmarkedQuestionIds, ['q1'])
    await rm(dir, { recursive: true, force: true })
  })
})

describe('PipelineManager pause/resume and restart', () => {
  before(() => {
    const result = spawnSync(
      'ffmpeg',
      ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15:duration=16', '-pix_fmt', 'yuv420p', SAMPLE_VIDEO],
      { encoding: 'utf8' },
    )
    if (result.status !== 0) {
      throw new Error(`ffmpeg failed to create sample video: ${result.stderr}`)
    }
  })

  after(async () => {
    await rm(SAMPLE_VIDEO, { force: true })
  })

  it('starts even when a paused or queued job is stored', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-init-'))
    const store = new JobStore(dir)
    await store.init()
    await store.save(
      makeRecord({
        id: 'paused-job',
        state: 'paused',
        progress: { stage: 'paused', message: 'Paused at filtering', percent: 72 },
      }),
    )
    await store.save(
      makeRecord({
        id: 'queued-job',
        state: 'queued',
      }),
    )

    const pipeline = new PipelineManager(store)
    await pipeline.init()

    const paused = await store.get('paused-job')
    const queued = await store.get('queued-job')
    assert.equal(paused?.state, 'paused')
    assert.equal(queued?.state, 'failed')
    await rm(dir, { recursive: true, force: true })
  })

  it('resumes a local job paused at filtering and finishes the PDF', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-resume-'))
    const store = new JobStore(dir)
    const pipeline = new PipelineManager(store)
    await pipeline.init()

    const { jobId } = await pipeline.analyzeLocal({
      filePath: SAMPLE_VIDEO,
      extractionPreset: 'full_lecture',
      advancedCapture: { fpsIntervalSeconds: 1, cooldownSeconds: 0, changeThreshold: 0.01 },
    })

    await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      return job?.state === 'extracting' ? job : null
    }, 15000, 'extracting')

    assert.equal(await pipeline.pause(jobId), true)
    const paused = await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      if (job?.state === 'paused') return job
      if (job && ['done', 'failed'].includes(job.state)) return job
      return null
    }, 20000, 'paused')

    assert.equal(paused.state, 'paused')
    assert.match(paused.progress.message, /Paused at filtering/)

    assert.equal(await pipeline.resume(jobId), true)
    await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      return job && job.state !== 'paused' ? job : null
    }, 10000, 'leave paused')

    const final = await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      return job && ['done', 'failed', 'cancelled'].includes(job.state) ? job : null
    }, 30000, 'resume completion')

    assert.equal(final.state, 'done', final.error?.message ?? final.progress.message)
    assert.ok(final.frames.length > 0)
    assert.ok(final.pdfPath)
    await rm(dir, { recursive: true, force: true })
  })

  it('resumes a local job paused at building_pdf without dropping frames', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-resume-pdf-'))
    const store = new JobStore(dir)
    const pipeline = new PipelineManager(store)
    await pipeline.init()

    const { jobId } = await pipeline.analyzeLocal({
      filePath: SAMPLE_VIDEO,
      extractionPreset: 'full_lecture',
      advancedCapture: { fpsIntervalSeconds: 1, cooldownSeconds: 0, changeThreshold: 0.01 },
    })

    await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      return job?.state === 'filtering' ? job : null
    }, 15000, 'filtering')

    assert.equal(await pipeline.pause(jobId), true)
    const paused = await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      if (job?.state === 'paused') return job
      if (job && ['done', 'failed'].includes(job.state)) return job
      return null
    }, 20000, 'paused')

    assert.equal(paused.state, 'paused')
    assert.match(paused.progress.message, /Paused at building_pdf/)
    const framesBefore = paused.frames.length
    assert.ok(framesBefore > 0)

    assert.equal(await pipeline.resume(jobId), true)
    await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      return job && job.state !== 'paused' ? job : null
    }, 10000, 'leave paused')

    const final = await waitFor(async () => {
      const job = await pipeline.getStatus(jobId)
      return job && ['done', 'failed', 'cancelled'].includes(job.state) ? job : null
    }, 30000, 'resume completion')

    assert.equal(final.state, 'done', final.error?.message ?? final.progress.message)
    assert.equal(final.frames.length, framesBefore)
    assert.ok(final.pdfPath)
    await rm(dir, { recursive: true, force: true })
  })
})
