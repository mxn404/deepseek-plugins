import { describe, expect, it } from 'vitest'
import { parseSkillMarkdown } from '../src/skill.ts'

describe('parseSkillMarkdown', () => {
  it('parses name, description, and body', () => {
    const result = parseSkillMarkdown('---\nname: hello-world\ndescription: Say hello.\n---\n\n# Hello\n\nBody.\n')
    expect(result).toEqual({
      ok: true,
      skill: {
        name: 'hello-world',
        description: 'Say hello.',
        invocation: { modelInvocable: true, userInvocable: true },
        content: '# Hello\n\nBody.',
      },
    })
  })

  it('preserves whenToUse and metadata', () => {
    const result = parseSkillMarkdown([
      '---',
      'name: hello-world',
      'description: Say hello.',
      'whenToUse: When greeting someone.',
      'metadata:',
      '  owner: test',
      '---',
      'Body.',
    ].join('\n'))
    expect(result.ok && result.skill.whenToUse).toBe('When greeting someone.')
    expect(result.ok && result.skill.metadata).toEqual({ owner: 'test' })
  })

  it('handles a UTF-8 BOM and CRLF line endings', () => {
    const result = parseSkillMarkdown('\uFEFF---\r\nname: crlf-skill\r\ndescription: CRLF.\r\n---\r\nBody.\r\n')
    expect(result.ok && result.skill.name).toBe('crlf-skill')
    expect(result.ok && result.skill.content).toBe('Body.')
  })

  it('maps disable-model-invocation: true to modelInvocable false', () => {
    const result = parseSkillMarkdown('---\nname: user-only\ndescription: Only by user.\ndisable-model-invocation: true\n---\nBody.')
    expect(result.ok && result.skill.invocation).toEqual({ modelInvocable: false, userInvocable: true })
  })

  it('maps user-invocable: false to userInvocable false', () => {
    const result = parseSkillMarkdown('---\nname: model-only\ndescription: Only by model.\nuser-invocable: false\n---\nBody.')
    expect(result.ok && result.skill.invocation).toEqual({ modelInvocable: true, userInvocable: false })
  })

  it.each([
    ['true', true], ['yes', true], ['on', true], ['1', true],
    ['false', false], ['no', false], ['off', false], ['0', false],
  ])('accepts the strict boolean spelling %s', (spelling, expected) => {
    const result = parseSkillMarkdown(`---\nname: bool-skill\ndescription: Bool.\ndisable-model-invocation: ${spelling}\n---\nBody.`)
    expect(result.ok && result.skill.invocation.modelInvocable).toBe(!expected)
  })

  it.each([
    ['missing frontmatter', 'just a body'],
    ['unclosed frontmatter', '---\nname: broken\ndescription: Broken.'],
    ['invalid YAML', '---\nname: [broken\ndescription: Broken.\n---\nBody.'],
    ['array frontmatter', '---\n- name\n- description\n---\nBody.'],
    ['missing name', '---\ndescription: No name.\n---\nBody.'],
    ['missing description', '---\nname: no-description\n---\nBody.'],
    ['invalid name', '---\nname: Not_Snake\ndescription: Bad name.\n---\nBody.'],
    ['invalid invocation boolean', '---\nname: bad-bool\ndescription: Bad.\ndisable-model-invocation: sometimes\n---\nBody.'],
    ['legacy invocation key', '---\nname: legacy\ndescription: Legacy.\ndisableModelInvocation: true\n---\nBody.'],
  ])('rejects %s', (_label, raw) => {
    const result = parseSkillMarkdown(raw)
    expect(result.ok).toBe(false)
  })
})
