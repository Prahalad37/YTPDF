import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { PipelineManager } from './manager.js'
import { JobStore } from './store.js'
import type { JobRecord } from './types.js'

const execFileAsync = promisify(execFile)
const TERMINAL = new Set(['done', 'failed', 'cancelled', 'fallback_required'])

async function makeVideo(dir: string): Promise<string> {
  const videoPath = path.join(dir, 'lecture.mp4')
  await execFileAsync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=20:size=640x360:rate=10',
    '-pix_fmt',
    'yuv420p',
    videoPath,
  ])
  return videoPath
}

async function waitFor(
  pipeline: PipelineManager,
  jobId: string,
  predicate: (job: JobRecord) => boolean,
  timeoutMs = 20_000,
): Promise<JobRecord> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const job = await pipeline.getStatus(jobId)
    if (job && predicate(job)) return job
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  const last = await pipeline.getStatus(jobId)
  throw new Error(`Timed out waiting for job ${jobId}; last state=${last?.state ?? 'missing'}`)
}

test('cancelling a local job during filtering leaves it cancelled', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-cancel-filter-'))
  const store = new JobStore(path.join(dir, 'store'))
  try {
    await store.init()
    const pipeline = new PipelineManager(store)
    const videoPath = await makeVideo(dir)
    const { jobId } = await pipeline.analyzeLocal({
      filePath: videoPath,
      extractionPreset: 'mcq_hunter',
    })

    await waitFor(
      pipeline,
      jobId,
      (job) => job.state === 'filtering' || job.state === 'building_pdf' || TERMINAL.has(job.state),
    )
    const beforeCancel = await pipeline.getStatus(jobId)
    assert.ok(
      beforeCancel?.state === 'filtering' || beforeCancel?.state === 'building_pdf',
      `expected filtering or building_pdf, got ${beforeCancel?.state}`,
    )
    assert.equal(await pipeline.cancel(jobId), true)

    const finalJob = await waitFor(pipeline, jobId, (job) => TERMINAL.has(job.state))
    assert.equal(finalJob.state, 'cancelled')
    assert.equal(finalJob.pdfPath, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('cancelling a local job immediately after start leaves it cancelled', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-cancel-start-'))
  const store = new JobStore(path.join(dir, 'store'))
  try {
    await store.init()
    const pipeline = new PipelineManager(store)
    const videoPath = await makeVideo(dir)
    const { jobId } = await pipeline.analyzeLocal({
      filePath: videoPath,
      extractionPreset: 'mcq_hunter',
    })

    assert.equal(await pipeline.cancel(jobId), true)
    const finalJob = await waitFor(pipeline, jobId, (job) => TERMINAL.has(job.state))
    assert.equal(finalJob.state, 'cancelled')
    assert.equal(finalJob.pdfPath, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
