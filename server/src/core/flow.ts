import type { Stage } from './factory.ts'
import { inLanguage } from './i18n.ts'
import type { Localized } from './i18n.ts'

/**
 * How a task moves along the line of stages. The line stays a line: every stage is followed by the next one, and
 * the last by the review. Two conditions, each a sentence in the definition, bend it. A stage's `skip` says when
 * the task goes past that stage; its `gate` says when the task waits for the operator after it. The stages judge
 * them from what they found, in two parts of the report form that actor adds: the stage before judges a `skip`,
 * the stage itself its `gate`.
 */

/** The review: where a task goes after the last stage it runs. */
export const END = 'end'

/** The parts of the report form in which a stage says whether the next stage is skipped, and whether its own gate is open. */
export const SKIP = 'skip'
export const GATE = 'gate'

type Flowing = Pick<Stage, 'id' | 'skip' | 'gate' | 'check'>

/** The stage that follows in the line, if any. */
export const following = <S extends Flowing>(stages: S[], stage: Flowing): S | undefined => stages[stages.findIndex(entry => entry.id === stage.id) + 1]

/** Where a task goes after a stage: the next stage, or the one behind it when the next is skipped; `END` after the last. A stage that follows a skipped one runs, whatever its own `skip` says: nobody judged it. */
export function nextOf(stages: Flowing[], stage: Flowing, skipped: boolean): string {
  const next = following(stages, stage)
  return (next?.skip && skipped ? following(stages, next) : next)?.id ?? END
}

/**
 * Whether a task can go to review from this stage with no agent's stage in between; such a stage writes the pull
 * request. A check after it is in nobody's way: actor runs it, and it writes nothing.
 */
export function mayEnd(stages: Flowing[], stage: Flowing): boolean {
  const after = stages.slice(stages.findIndex(entry => entry.id === stage.id) + 1).filter(entry => !entry.check)
  return after.length === 0 || (after.length === 1 && Boolean(after[0].skip))
}

/** The two parts as JSON schema, where the line has such conditions; none when it has not. */
export function flowForms(stages: Flowing[]): Record<string, object> {
  const part = (description: string, flag: string, means: string) => ({
    type: 'object',
    description,
    properties: {
      [flag]: { type: 'boolean', description: means },
      reason: { type: 'string', description: 'What makes the condition hold or not, in a sentence, in the language of the request.' },
    },
    required: [flag, 'reason'],
    additionalProperties: false,
  })
  return {
    ...(stages.some(stage => stage.skip)
      ? {
          [SKIP]: part(
            'Whether the task goes past the next stage, for a stage that is told the next one has a condition.',
            'skip',
            'true when the condition holds: the next stage is not run.',
          ),
        }
      : {}),
    ...(stages.some(stage => stage.gate)
      ? {
          [GATE]: part(
            "Whether the operator has to read this stage's report before the task goes on, for a stage that is told it has a gate.",
            'open',
            "true when the gate's condition holds: the task then waits for the operator.",
          ),
        }
      : {}),
  }
}

/** What a stage is told when the stage after it has a condition for being skipped. */
export function skipInstructions(stages: Pick<Stage, 'id' | 'title' | 'skip' | 'gate' | 'check'>[], stage: Flowing): string | undefined {
  const next = following(stages, stage)
  return (
    next?.skip &&
    `The stage after this one, "${inLanguage(next.title, 'en')}", is skipped when this holds:\n\n${next.skip}\n\nJudge it by what this stage found and fill in the part \`${SKIP}\`. When you cannot tell, do not skip.`
  )
}

/** What a stage with a gate is told about it. */
export const gateInstructions = (stage: Flowing): string | undefined =>
  stage.gate &&
  `This stage has a gate: the operator reads its report before the task goes on when this holds:\n\n${stage.gate}\n\nJudge it by what this stage found and fill in the part \`${GATE}\`. When it holds, say in the report what the operator has to decide and what the choices are.`

/** What is wrong with a line's conditions, if anything. */
export function flowProblem(stages: Pick<Stage, 'id' | 'title' | 'skip' | 'gate' | 'check'>[]): Localized | undefined {
  // The stage before judges a `skip`, and the first stage has none before it.
  if (stages[0]?.skip)
    return {
      ja: `最初のワークフロー「${inLanguage(stages[0].title, 'ja')}」に skip は書けません。`,
      en: `The first workflow, "${inLanguage(stages[0].title, 'en')}", cannot have \`skip\`.`,
    }
  for (const [index, stage] of stages.entries()) {
    // Conditions are judged by an agent: a check judges none, neither its own gate nor the next stage's skip.
    if (stage.check && stage.gate)
      return {
        ja: `「${inLanguage(stage.title, 'ja')}」は Actor が走らせる検査なので、gate は書けません。`,
        en: `"${inLanguage(stage.title, 'en')}" is a check actor runs itself and cannot have \`gate\`.`,
      }
    if (stage.skip && stages[index - 1]?.check)
      return {
        ja: `「${inLanguage(stage.title, 'ja')}」の skip は、前の「${inLanguage(stages[index - 1].title, 'ja')}」が検査なので判断するエージェントがいません。`,
        en: `Nobody judges the \`skip\` of "${inLanguage(stage.title, 'en')}": the stage before it, "${inLanguage(stages[index - 1].title, 'en')}", is a check.`,
      }
    for (const key of ['skip', 'gate'] as const) {
      if ((stage[key]?.length ?? 0) > 500)
        return {
          ja: `「${inLanguage(stage.title, 'ja')}」の ${key} が長すぎます（500 字まで）。`,
          en: `The ${key} of "${inLanguage(stage.title, 'en')}" is too long (500 characters at most).`,
        }
    }
  }
  return undefined
}
