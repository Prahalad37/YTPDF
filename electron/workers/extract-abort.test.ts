import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { extractFrames } from './extract.js'

const execFileAsync = promisify(execFile)

async function makeVideo(dir: string): Promise<string> {
  const videoPath = path.join(dir, 'clip.mp4')
  await execFileAsync('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=2:size=320x240:rate=10',
    '-pix_fmt',
    'yuv420p',
    videoPath,
  ])
  return videoPath
}

test('extractFrames rejects immediately when the signal is already aborted', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-extract-abort-'))
  try {
    const videoPath = await makeVideo(dir)
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(
      () =>
        extractFrames({
          ffmpegPath: 'ffmpeg',
          videoPath,
          outDir: dir,
          fpsIntervalSeconds: 1,
          stage: 'extracting',
          onLog: async () => undefined,
          signal: ac.signal,
        }),
      /cancelled/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
