import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { filterFramesSmart } from './filters.js'

const WIDTH = 640
const HEIGHT = 360

type TestPng = {
  width: number
  height: number
  data: Buffer
}

function fillRect(
  png: TestPng,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: [number, number, number],
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= png.width || y >= png.height) continue
      const idx = (png.width * y + x) << 2
      png.data[idx] = rgb[0]
      png.data[idx + 1] = rgb[1]
      png.data[idx + 2] = rgb[2]
      png.data[idx + 3] = 255
    }
  }
}

function makeSlidePng(titleBarY: number, bodyY: number): Buffer {
  const png = new PNG({ width: WIDTH, height: HEIGHT })
  fillRect(png, 0, 0, WIDTH, HEIGHT, [255, 255, 255])
  fillRect(png, 36, titleBarY, 280, 18, [20, 20, 20])
  fillRect(png, 36, titleBarY + 28, 420, 3, [20, 20, 20])
  fillRect(png, 48, bodyY, 240, 12, [30, 30, 30])
  fillRect(png, 48, bodyY + 28, 200, 12, [30, 30, 30])
  fillRect(png, 48, bodyY + 56, 220, 12, [30, 30, 30])
  return PNG.sync.write(png)
}

function makeBlankPng(): Buffer {
  const png = new PNG({ width: WIDTH, height: HEIGHT })
  fillRect(png, 0, 0, WIDTH, HEIGHT, [255, 255, 255])
  return PNG.sync.write(png)
}

async function writeFrames(dir: string, frames: Buffer[]): Promise<string[]> {
  const files: string[] = []
  for (const [i, bytes] of frames.entries()) {
    const file = path.join(dir, `frame_${String(i + 1).padStart(6, '0')}.png`)
    await writeFile(file, bytes)
    files.push(file)
  }
  return files
}

test('keeps later lecture slides that share a template but change text layout', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-filter-'))
  try {
    const slideA = makeSlidePng(28, 90)
    const slideB = makeSlidePng(48, 130)
    const files = await writeFrames(dir, [slideA, slideA, slideA, slideB, slideB, slideB])
    const result = await filterFramesSmart(files, {
      changeThreshold: 0.004,
      cooldownSeconds: 2,
    })
    const accepted = result.kept.filter((k) => k.accepted)
    assert.equal(accepted.length, 2)
    assert.equal(accepted[0]?.file, files[0])
    assert.equal(accepted[1]?.file, files[3])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('still drops consecutive identical slides as duplicates', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-filter-'))
  try {
    const slide = makeSlidePng(28, 90)
    const files = await writeFrames(dir, [slide, slide, slide])
    const result = await filterFramesSmart(files, {
      changeThreshold: 0.004,
      cooldownSeconds: 0,
    })
    const accepted = result.kept.filter((k) => k.accepted)
    assert.equal(accepted.length, 1)
    assert.equal(result.skippedDuplicate, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('still drops near-uniform blank frames', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ytpdf-filter-'))
  try {
    const files = await writeFrames(dir, [makeBlankPng(), makeSlidePng(28, 90)])
    const result = await filterFramesSmart(files, {
      changeThreshold: 0.004,
      cooldownSeconds: 0,
    })
    const accepted = result.kept.filter((k) => k.accepted)
    assert.equal(result.skippedBlank, 1)
    assert.equal(accepted.length, 1)
    assert.equal(accepted[0]?.file, files[1])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
