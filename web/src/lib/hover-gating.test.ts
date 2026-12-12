import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The hover gate (pointer-affordances): every hand-written hover style the
// app's own stylesheet declares applies only where the primary pointer can
// hover, so a coarse pointer never latches a hover state after a tap.
// Tailwind's `hover:` utilities already carry this gate; `styles.css` must
// match it, and this test is what keeps a later plain `:hover` from
// slipping outside the query.

const stylesheet = readFileSync(
  new URL('../styles.css', import.meta.url),
  'utf8',
)

type HoverRule = { selector: string; gated: boolean }

// Walks the sheet's blocks, remembering whether each open block sits inside
// a `(hover: hover)` query. Selector preludes are the only text this looks
// at; declarations, comments and at-rule statements are skipped, so a
// `background: url(a:b)` or a `/* :hover */` note can never be mistaken
// for a selector.
function hoverRules(css: string): HoverRule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: HoverRule[] = []
  const open: { hovers: boolean }[] = []
  let prelude = ''

  for (const character of source) {
    if (character === '{') {
      const head = prelude.trim()
      const isMedia = head.startsWith('@media')
      const isAtRule = head.startsWith('@')
      if (!isAtRule) {
        rules.push({
          selector: head,
          gated: open.some((block) => block.hovers),
        })
      }
      open.push({
        hovers:
          isMedia && !/\(hover:\s*none\)/.test(head)
            ? /\(hover:\s*hover\)/.test(head)
            : false,
      })
      prelude = ''
      continue
    }
    if (character === '}') {
      open.pop()
      prelude = ''
      continue
    }
    if (character === ';') {
      // An at-rule statement (`@import …;`) or a declaration inside a rule:
      // neither is a selector.
      prelude = ''
      continue
    }
    prelude += character
  }

  return rules.filter((rule) => rule.selector.includes(':hover'))
}

test('the sheet styles hover only where the pointer can hover', () => {
  const rules = hoverRules(stylesheet)
  const ungated = rules.filter((rule) => !rule.gated).map((r) => r.selector)

  assert.deepEqual(
    ungated,
    [],
    `hover styles declared outside @media (hover: hover): ${ungated.join(', ')}`,
  )
  assert.ok(
    rules.some((rule) => rule.selector === 'a:hover' && rule.gated),
    'the global link hover must stay gated inside @media (hover: hover)',
  )
})
