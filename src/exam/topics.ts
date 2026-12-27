import goalsText from '../../materials/compiler-goals.tsv?raw'
import { readGoals } from './goals'

export const goals = readGoals(goalsText)

export function goalInRange(code: string, start: number, end: number) {
  return goals.find((g) => g.anchors.some((a) => a.code === code && start <= a.page && a.page <= end))
}

export const chapterOne = [
  { label: '全章清单', cue: '从三道题入手：默画流程图、转后缀式、写汇编。' },
  { label: 'T 形图与自举', cue: '连续编译两次，分清哪台机器运行编译器。' },
  { label: '语言与运算符', cue: '辨认正规式、左值和运算符的结合方向。' },
  { label: '汇编程序', cue: '从声明到写回，区分 MOV 取值和 LEA 取地址。' },
  { label: '中间表示', cue: '对比后缀式、树、DAG 与三地址代码。' },
  { label: '中缀转后缀', cue: '四道例题加一道综合题，逐步核对括号和幂的右结合。' },
  { label: '三元式与四元式', cue: '逐行对照负号、临时名和指令位置。' },
  { label: '编译流程图', cue: '默画五个阶段、六个输入输出标注和两侧的公共管理。' },
  { label: '阶段、遍与前后端', cue: '区分功能和扫描次数，核对三道课后题。' },
  { label: '逻辑、集合与可达性', cue: '由邻接矩阵复算两步通路和回路。' },
]

export function chapterFocus(page: number) {
  if (page === 127) return 1
  if (page === 44) return 6
  const at = [11, 19, 50, 94, 98, 102, 109, 123, 127, 140].findIndex((end) => page <= end)
  return page >= 9 && at >= 0 ? at + 1 : 0
}
