import assert from 'node:assert/strict'
import test from 'node:test'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { toPdfWinAnsiText } from '../dist-electron/electron/jobs/pdfSafeText.js'

test('toPdfWinAnsiText keeps WinAnsi labels and replaces unsupported characters', () => {
  assert.equal(toPdfWinAnsiText('Video study — lecture'), 'Video study — lecture')
  assert.equal(toPdfWinAnsiText('Video study — café'), 'Video study — café')
  assert.equal(toPdfWinAnsiText('Video study — 讲座'), 'Video study — ??')
  assert.equal(toPdfWinAnsiText('Video study — тест'), 'Video study — ????')
  assert.equal(toPdfWinAnsiText('Video study — 日本語'), 'Video study — ???')
})

test('Helvetica can draw a sanitized non-Latin PDF header', async () => {
  const raw = 'Video study — 讲座'
  await assert.rejects(async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const page = doc.addPage()
    page.drawText(raw, { x: 50, y: 700, size: 10, font })
  }, /WinAnsi cannot encode/)

  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage()
  page.drawText(toPdfWinAnsiText(raw), { x: 50, y: 700, size: 10, font })
  const bytes = await doc.save()
  assert.ok(bytes.byteLength > 0)
})
