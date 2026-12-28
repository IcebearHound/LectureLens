import { normalizeScripts } from './formulaDetection.ts'

// Read the notation, not KaTeX's duplicated visual/accessibility text. Keep
// case, indices and primes distinct. A structural role is not a subject definition.
const greek = new Map<string, string>()
const names =
  'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'
names.split(' ').forEach((name, i) => {
  const letter = 'αβγδεζηθικλμνξοπρστυφχψω'[i]
  greek.set(name, letter)
  greek.set(name[0].toUpperCase() + name.slice(1), letter.toUpperCase())
})
function notation(text: string) {
  return normalizeScripts(text)
    .replace(/\\([{}])/g, '$1')
    .replace(/V_([nt])\b/g, (_, letter: string) => 'V_' + letter.toUpperCase())
    .replace(/\\(?:begin|end|tag|label|text\w*|operatorname|color)\s*\{[^{}]*\}/g, ' ')
    .replace(/\\(?:mathrm|mathbf|mathit|mathcal|mathbb|boldsymbol)\s*\{([^{}]*)\}/g, '$1')
    .replace(
      /\\([a-zA-Z]+)/g,
      (_, name: string) =>
        greek.get(name.replace(/^var/, '')) ||
        (
          {
            sum: '∑',
            prod: '∏',
            int: '∫',
            partial: '∂',
            to: '→',
            rightarrow: '→',
            prime: '′',
            bar: '¯',
            hat: 'ˆ',
          } as Record<string, string>
        )[name] ||
        ' ',
    )
    .replace(/_\s*\{([^{}]+)\}/g, '_{$1}')
    .replace(/_\{([a-zA-Zα-ωΑ-Ω]|\d+)\}/g, '_$1')
    .replace(/([¯ˆ])\s*\{?([a-zA-Zα-ωΑ-Ω])\}?/g, '$1$2')
    .replace(/\$/g, '')
    .replace(/'/g, '′')
}

const identifier = /[¯ˆ]?(?:FIRST|FOLLOW|[A-Za-zΑ-Ωα-ω])(?:_(?:\{[^{}]{1,32}\}|\d+|[A-Za-zΑ-Ωα-ω]))?′*/gu
const functions =
  /\b(?:sin|cos|tan|cot|sqrt|arcsin|arccos|arctan|log|ln|lim|exp|max|min|argmax|argmin|det|mod|rank|sup|inf)\b/g
const escape = (s: string) => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
function meaning(name: string, text: string) {
  const key = escape(name)
  const definition = new RegExp(
    '(?<![A-Za-zΑ-Ωα-ω_])' +
      key +
      '(?![A-Za-zΑ-Ωα-ω_0-9])\\s*(?:表示|指的是|代表|是指|定义为|为|是|[：:]|\\b(?:is|denotes|represents)\\s+)\\s*([^，。；,;\\n]{1,72})',
  ).exec(text)
  if (definition) return definition[1].trim().replace(/[.。]$/, '')
  const named = new RegExp(
    '(?:^|[，。；,;\\n])\\s*(?:其中|设|已知|令)?([\\u4e00-\\u9fff]{1,12})\\s*(?:记作|记为|用|[（(])\\s*' +
      key +
      '(?:[）)]|表示|(?=[，。；,;\\n]|$))',
  ).exec(text)
  if (named) return named[1]
  // Common patterns like “特征向量是 x^(i)” and “得到斜率 k=…” give
  // the quantity before the symbol instead of after it.
  return new RegExp(
    '(特征向量|类别标签|拉格朗日函数|乘子|标签|权重|偏置|斜率|截距|空串|终结符|开始符号|状态集|样本数|概率|质量|速度|半径|时间|距离|温度|电压|电流|电阻)(?:是|为|记作|记为)?\\s*' +
      key +
      '(?![A-Za-zΑ-Ωα-ω_0-9])',
  ).exec(text)?.[1]
}

export type Gloss = { name: string; description: string; source: string }
export function formulaGloss(
  source: string,
  context: string,
  glossary?: (key: string) => string | undefined,
) {
  const formula = notation(source).replace(functions, ' ')
  const tight = formula.replace(/[\s{}*·×]/g, '').replace(/[。；，,;.]+$/, '')
  let text = notation(context.slice(0, 16000))
  // “F、m 和 a 分别表示合力、质量和加速度” is three definitions only if both lists agree.
  const paired =
    /([A-Za-zΑ-Ωα-ω](?:[、和与，,][A-Za-zΑ-Ωα-ω]){1,30})分别(?:表示|代表|为|是)([^。；;\n]{1,120})/g
  for (const [, names, values] of text.replace(/[ \t]/g, '').matchAll(paired)) {
    const keys = names.split(/[、和与，,]/)
    const descriptions = values.split(/[、和与，,]/)
    if (keys.length === descriptions.length && descriptions.every(Boolean))
      text += '\n' + keys.map((key, i) => key + '：' + descriptions[i]).join('\n')
  }
  const symbols = new Set<string>()
  const indices = new Set<string>()
  for (const [name] of formula.matchAll(identifier)) {
    symbols.add(name)
    const sub = name.split('_')[1]
    if (sub) {
      for (const [index] of sub.matchAll(/[A-Za-zΑ-Ωα-ω]/gu)) {
        indices.add(index)
        symbols.add(index)
      }
    }
  }
  const grammar = /文法|产生式|非终结符|终结符/.test(text) || /V_N,V_T,P,S|[>〉]→/.test(tight)
  if (grammar)
    for (const [name] of formula.matchAll(/[<〈]\s*[\u4e00-\u9fff]{1,12}\s*[>〉]/g))
      symbols.add(name.trim().replace(/\s/g, ''))
  const standard: Record<string, string> = {}
  const roles: Record<string, string> = {}
  if (/支持向量机|SVM|分类超平面|硬间隔|SMO\s*算法/i.test(text)) {
    Object.assign(roles, {
      ω: '分类超平面的法向量，决定分类方向',
      w: '分类超平面的法向量',
      b: '分类函数的偏置，决定超平面的偏移',
      x: '样本的特征向量',
      y: '样本的类别标签',
      α: '与样本约束对应的拉格朗日乘子',
      i: '样本编号',
      j: '另一个样本编号',
      K: '核函数或核矩阵',
    })
    if (/拉格朗日函数/.test(text)) roles.L = '拉格朗日函数'
    if (/m\s*个(?:训练)?样本/.test(text)) roles.m = '训练样本总数'
  }
  if (/归约|表达式文法/.test(text) && /乘法|乘号|因子/.test(text))
    Object.assign(roles, {
      i: '代表标识符的终结符',
      E: '表达式',
      T: '项，先处理乘除',
      F: '因子，如标识符或括号内的表达式',
    })
  if (/空串|文法|字母表|终结符/.test(text))
    Object.assign(roles, { ε: '空串，不包含任何符号', Σ: '字母表，包含允许使用的符号' })
  if (/斜率|横坐标|纵坐标/.test(text))
    Object.assign(roles, {
      k: '直线的斜率，横坐标增加一个单位时纵坐标的改变量',
      x: '横坐标',
      y: '纵坐标',
      P: '坐标点',
    })
  if (/^.+\^T/.test(tight) && /向量|矩阵|转置/.test(text)) roles.T = '转置，把行和列互换'
  let summary = ''
  const weighted = /^([A-Za-z])=([A-Za-z])([A-Za-z])\+\(1-\2\)([A-Za-z])$/.exec(tight)
  if (
    /^[a-z01()|*ε]+$/.test(formula.replace(/\s/g, '')) &&
    /\|/.test(formula) &&
    (/正规式|正则表达式|正规表达式/.test(text) || /\)\*/.test(formula))
  ) {
    for (const name of symbols) {
      roles[name] = name === 'ε' ? '空串，不消耗输入字符' : '字母表中的字符，匹配输入里的一个 ' + name
    }
    summary =
      '竖线表示任选一项，相邻的部分按顺序匹配。' +
      (formula.includes('*') ? '星号表示前一项或括号内的整体可以重复零次或多次。' : '')
  } else if (weighted && /率|概率|权重/.test(text)) {
    const [, out, weight, left, right] = weighted
    const target = /对([\u4e00-\u9fff]{2,12})的影响/.exec(text)?.[1] || '两种情况的加权平均值'
    roles[out] = target
    roles[weight] = '第一项的权重，另一项的权重是 1 − ' + weight
    roles[left] = '第一种情况对应的值'
    roles[right] = '第二种情况对应的值'
    summary =
      '将 ' +
      left +
      ' 和 ' +
      right +
      ' 分别乘以权重 ' +
      weight +
      ' 和 1 − ' +
      weight +
      '，再相加得到 ' +
      out +
      '。'
  } else if (/^E=mc\^?2$/.test(tight)) {
    summary = '按质能关系，静能等于质量乘以光速的平方。'
    Object.assign(standard, { E: '静能', m: '物体的静质量', c: '真空中的光速' })
  } else if (tight === 'F=ma') {
    summary = '按牛顿第二定律，合力等于质量乘以加速度。'
    Object.assign(standard, { F: '物体所受的合力', m: '物体的质量', a: '物体的加速度' })
  } else if (/^y=[akm]x[+-]b$/.test(tight)) {
    summary = '一次函数中，斜率决定直线的倾斜程度，常数项决定纵截距。'
    Object.assign(standard, {
      y: '函数值',
      x: '自变量',
      [tight[2]]: '斜率，x 每增加 1 时 y 的变化量',
      b: '常数项，带符号的常数项是纵截距',
    })
  } else if (/^M=\([A-Z],Σ,[δf],[a-z]_?0,[A-Z]\)$/.test(tight)) {
    summary = '这个五元组描述了有限自动机如何读入符号并在状态之间转移。'
    const [states, alphabet, delta, start, end] = tight.slice(3, -1).split(',')
    Object.assign(standard, {
      M: '有限自动机',
      [states]: '状态集合',
      [alphabet]: '输入字母表',
      [delta]: '状态转移函数',
      [start]: '初始状态',
      [end]: '接受状态集合',
    })
  }
  if (grammar && (/^(G(_\d+)?($|=)|L\(G|V_[NT]|[PS]=)/.test(tight) || tight.includes('→'))) {
    const tuple = /^(G(?:_\d+)?)=\(V_N,V_T,P,S\)$/.exec(tight)
    const example = /G_\d+/.test(tight) || /[<〈]/.test(tight) || /^V_[NT]=/.test(tight)
    const definitions = new Map<string, string>()
    // Use assignments from this slide for its numbered grammar, not for the
    // independent example that can occur in a dictionary definition.
    if (example) {
      for (const m of text.matchAll(/(?:^|[;\n])\s*(V_N|V_T|S)\s*=\s*([^;\n。]{1,90})/g)) {
        if (!definitions.has(m[1])) definitions.set(m[1], m[2].trim())
      }
    }
    const detail = (key: string) => (definitions.has(key) ? '，本例为 ' + definitions.get(key) : '')
    Object.assign(standard, {
      G: '文法，规定能生成哪些串',
      V_N: '非终结符集合，可继续展开' + detail('V_N'),
      V_T: '终结符集合，组成最终的串' + detail('V_T'),
      P: '产生式集合，规定替换规则',
      S: '开始符号，推导的起点' + detail('S'),
    })
    if (symbols.has('V_N')) standard.N = '下标 N 指非终结符'
    if (symbols.has('V_T')) standard.T = '下标 T 指终结符'
    for (const name of symbols) {
      if (/^G_\d+$/.test(name))
        standard[name] = '文法 G，下标 ' + name.slice(2) + ' 是编号'
      if (/^[<〈]/.test(name)) {
        const start = definitions.get('S')?.replace(/\s/g, '') === name
        standard[name] = start
          ? '文法的开始符号，也是非终结符，可按产生式展开'
          : '尖括号中的名称表示一个非终结符，可按产生式继续替换'
      }
    }
    if (tuple)
      summary = '这个四元组定义了一套文法。从 S 出发，按 P 中的规则展开非终结符，直到只剩终结符。'
    else if (/^L\(G(?:_\d+)?\)$/.test(tight)) {
      standard.L = '语言，指这个文法所能生成的全部终结符串的集合'
      const definition = /L\(G(?:_\d+)?\)\s*(?:表示|为|是)\s*([^。\n；]{1,70})/.exec(text)
      summary = '括号里是文法，整个式子表示它生成的语言。' + (definition?'本例表示'+definition[1]+'。':'')
    } else if (tight.includes('→')) {
      const [left, right] = tight.replace(/^P=/, '').split('→')
      if (left && right) {
        summary =
          '箭头表示可将 ' +
          left +
          ' 替换为 ' +
          right +
          '。' +
          (/[|∣]/.test(right) ? '竖线分隔可选的替换方式。' : '')
        if (right.startsWith(left)) summary += '右部以自身开头，这是左递归。'
        else if (right.endsWith(left)) summary += '右部以自身结尾，这是右递归。'
        for (const name of symbols) {
          if (/^[a-z]$/.test(name)) roles[name] = '终结符，生成的串中会保留字符 ' + name
          if (/^[A-Z]$/.test(name) && name === left && name !== 'S')
            roles[name] = '产生式左部的非终结符，可以用箭头右边的串替换'
        }
      }
    }
  }
  const parts = tight.split('=')
  const sum = /([∑∏])_([A-Za-zΑ-Ωα-ω])=([0-9]+)\^([A-Za-zΑ-Ωα-ω]|[0-9]+)/.exec(tight)
  const rows: Gloss[] = []
  let conflict = false
  for (const name of symbols) {
    const [base, sub] = name.split('_')
    const explicit = meaning(name, text)
    const known = glossary?.(name)
    const label = base.replace(/^[¯ˆ]/, '')
    const family = (sub || label !== base) && (meaning(label, text) || glossary?.(label))
    const note =
      (name.startsWith('¯')
        ? '，横线常用来表示平均值'
        : name.startsWith('ˆ')
          ? '，帽号常用来表示估计值'
          : '') + (sub ? '，下标为 ' + sub.replace(/[{}]/g, '') : '')
    const add = (description: string, source: string) => rows.push({ name, description, source })
    if (explicit || known || family) {
      if (standard[name]) conflict = true
      add(explicit || known || family + note, explicit || !known ? '上下文' : '术语库')
    } else if (standard[name]) add(standard[name], standard[name].includes('本例为') ? '上下文' : '常用记法')
    else if (sum && name === sum[2])
      add((sum[1] === '∑' ? '求和' : '连乘') + '下标，从 ' + sum[3] + ' 取到 ' + sum[4], '式中作用')
    else if (sum && name === sum[4]) add((sum[1] === '∑' ? '求和' : '连乘') + '的上限', '式中作用')
    else if (roles[label]) add(roles[label] + note, '结合语境推断')
    else if (name === 'i' && /第\s*i\s*个样本/.test(text)) add('样本编号', '上下文')
    else if (indices.has(name)) add('下标，用来区分不同的项或分量', '式中作用')
    else if (name === 'π') add('通常表示圆周率，约为 3.14159', '常用记法')
    else if (sub) add(base + ' 中下标为 ' + sub.replace(/[{}]/g, '') + ' 的项或分量', '式中作用')
    else if (parts.length > 1 && parts[0] === name) add('等式左边的量，右边给出它的表达式', '式中作用')
    else if (new RegExp(escape(name) + '\\(').test(tight)) add('括号前的符号，通常表示函数或映射', '式中作用')
    else if (tight.includes('^(' + name + ')')) add('括号中的上标，通常用于区分样本或迭代次数', '式中作用')
    else if (tight.includes('^' + name)) add('指数，决定底数的幂次', '式中作用')
    else if (tight.includes('→') && /文法|产生式/.test(text)) {
      add(
        /^[A-Z]/.test(name)
          ? '文法中的符号，大写字母通常表示非终结符'
          : name === 'ε'
            ? '空串'
            : '文法中的符号，小写字母通常表示终结符',
        '常用记法',
      )
    } else if (/^[a-zA-ZΑ-Ωα-ω]$/.test(name) && parts.length === 2 && parts[1].includes(name))
      add('用来计算 ' + parts[0] + ' 的量，具体含义需核对', '式中作用')
    else add('当前文字未说明具体含义', '待确认')
  }
  if (conflict) summary = ''
  if (!summary && sum)
    summary =
      '将下标 ' +
      sum[2] +
      ' 从 ' +
      sum[3] +
      ' 取到 ' +
      sum[4] +
      '，把各项依次' +
      (sum[1] === '∑' ? '相加。' : '相乘。')
  return { rows, summary }
}
