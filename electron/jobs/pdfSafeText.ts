/**
 * pdf-lib StandardFonts encode text as WinAnsi. Code points outside that set
 * throw during drawText and abort study-PDF generation.
 *
 * WinAnsi matches Windows-1252: ASCII, Latin-1, and a small extra punctuation set.
 */
const WIN_ANSI_EXTRA_CODE_POINTS = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160,
  0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
])

const WIN_ANSI_REPLACEMENT = '?'

function isWinAnsiCodePoint(cp: number): boolean {
  if (cp >= 0x20 && cp <= 0x7e) return true
  if (cp >= 0xa0 && cp <= 0xff) return true
  return WIN_ANSI_EXTRA_CODE_POINTS.has(cp)
}

/** Replace characters Helvetica cannot encode so PDF export can finish. */
export function toPdfWinAnsiText(input: string): string {
  let out = ''
  for (const ch of input) {
    const cp = ch.codePointAt(0)
    if (cp === undefined) continue
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      out += ' '
      continue
    }
    out += isWinAnsiCodePoint(cp) ? ch : WIN_ANSI_REPLACEMENT
  }
  return out
}
