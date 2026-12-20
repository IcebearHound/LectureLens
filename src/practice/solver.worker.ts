import { solveRegex, type MachineResult } from './regex'
import { buildTable, type ParseMode, type Table } from './grammar'
import { solveBlock, type Block } from './block'
import type { Activity } from '../model'

export type Exercise = {
  kind: Activity
  source: string
  mode: ParseMode
  outputs: string
  registers: number
  word: string
  order?: 'items' | 'columns'
}
export type Solution = { machine: MachineResult } | { table: Table } | { block: Block } | { error: string }

// Large subset constructions and LR(1) families should never lock up the reader.
self.onmessage = (message: MessageEvent<Exercise>) => {
  const { kind, source, mode, outputs, registers } = message.data
  try {
    const result: Solution =
      kind === 'regex'
        ? { machine: solveRegex(source) }
        : kind === 'block'
          ? { block: solveBlock(source, outputs, registers) }
          : { table: buildTable(source, mode, message.data.order) }
    self.postMessage(result)
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : '请检查输入格式。' })
  }
}
