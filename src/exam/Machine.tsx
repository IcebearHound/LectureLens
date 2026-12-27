import { useState } from 'react'

const instructions = [
  [
    '声明',
    '未指定',
    '未指定',
    '先在静态数据区为三个变量各留 4 字节，共 12 字节。a 和 b 写入初值，c 的问号表示不指定初值，不能假定为 0。',
  ],
  ['mov eax, a', '10', '未指定', '按目的在左、源在右的约定，把 a 存储单元中的值复制到 EAX，a 本身不变。'],
  [
    'add eax, b',
    '30',
    '未指定',
    '读取 b 的 20，与 EAX 里的 10 相加。双地址加法覆盖第一个操作数，所以这时只有 EAX 得到 30。',
  ],
  [
    'mov c, eax',
    '30',
    '30',
    '把 EAX 写回 c，a、b 仍是 10 和 20。若改写成 mov eax, c，反而会用未指定的内容覆盖答案。',
  ],
]

export function Assembly() {
  const [i, choose] = useState(0)
  return (
    <section>
      <p>
        按 P127 的条件，在静态数据区声明三个 32 位量，a、b 分别为 10、20，c 不指定初值。再在代码区把 a+b
        的结果存入 c。下面沿用 P65 的指令记法。
      </p>
      <pre>
        {'.data\n  a DWORD 10\n  b DWORD 20\n  c DWORD ?\n.code\n'}
        {instructions.slice(1).map(([op], n) => (
          <span key={op} className={i === n + 1 ? 'current-op' : ''}>
            {'  ' + op + '\n'}
          </span>
        ))}
      </pre>
      <p>逐行选择执行位置，检查结果究竟在哪一处。</p>
      <table className="exam-code-table">
        <thead>
          <tr>
            <th>执行到</th>
            <th>EAX</th>
            <th>内存 c</th>
          </tr>
        </thead>
        <tbody>
          {instructions.map(([op, reg, mem], n) => (
            <tr className={n === i ? 'selected' : ''} key={op}>
              <td>
                <button onClick={() => choose(n)} aria-pressed={i === n}>
                  {op}
                </button>
              </td>
              <td>{reg}</td>
              <td>{mem}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="phase-detail" aria-live="polite">
        {instructions[i][3]}
      </p>
      <p className="exam-pitfall">
        <b>常见失分：</b>声明写成 BYTE 会把位宽改成 8 位；普通 MOV 不能直接在两个内存操作数之间复制；只算到
        ADD 还没有写回。
      </p>
      <details className="exam-more">
        <summary>放回 32 位汇编程序框架</summary>
        <p>
          模型和栈由伪指令设定。声明写在 .data，执行指令写在过程里。这里用 cVal 表示题目中的
          c，避开同名的汇编器关键字。
        </p>
        <pre>
          {
            '.386\n.model flat, stdcall\n.stack 4096\nExitProcess PROTO, dwExitCode:DWORD\n\n.data\n  a DWORD 10\n  b DWORD 20\n  cVal DWORD ?\n\n.code\nmain PROC\n  mov eax, a\n  add eax, b\n  mov cVal, eax\n  invoke ExitProcess, 0\nmain ENDP\nEND main'
          }
        </pre>
      </details>
      <h2>取值、取地址和寻址方式</h2>
      <p>给定 EBX=100，地址 104 处的 32 位数为 7。先计算有效地址 100+4=104，再看指令是否读取那个位置。</p>
      <table>
        <thead>
          <tr>
            <th>指令</th>
            <th>EAX</th>
            <th>原因</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>MOV EAX, 4</td>
            <td>4</td>
            <td>立即数本身</td>
          </tr>
          <tr>
            <td>MOV EAX, EBX</td>
            <td>100</td>
            <td>寄存器中的值</td>
          </tr>
          <tr>
            <td>MOV EAX, [EBX+4]</td>
            <td>7</td>
            <td>读内存里的值</td>
          </tr>
          <tr>
            <td>LEA EAX, [EBX+4]</td>
            <td>104</td>
            <td>只算地址</td>
          </tr>
        </tbody>
      </table>
      <h2>栈帧里的形参和局部量</h2>
      <p>
        按课件内存模型，静态数据在固定区域，堆由低地址向高地址扩展，栈反向生长。一次过程调用的形参、返回信息和局部量可在栈帧中定位。ESP
        指向栈顶，EBP 常作稳定的帧基址。
      </p>
      <p>
        32 位压栈举例：ESP 原为 1000，<code>PUSH EAX</code> 先使 ESP 变为 996，再写入 4 字节。随后{' '}
        <code>POP EBX</code> 先取值，ESP 回到 1000。编译器不能把变化中的栈顶当成不动的基址。
      </p>
      <details className="exam-more">
        <summary>整数运算、转移与寄存器的易错点</summary>
        <ul>
          <li>
            SUB 做减法，INC / DEC 加减 1，NEG 取相反数，NOT 按位取反。SHL 左移低位补 0，SHR 右移高位补 0。AND
            掩码可取出指定位，XOR 相同位得 0。
          </li>
          <li>
            32 位单操作数 MUL、IMUL 分别处理无符号和有符号乘法，隐含 EAX，完整积在 EDX:EAX。两操作数{' '}
            <code>IMUL EAX, EBX</code> 则把截取到目的宽度的积写回 EAX。
          </li>
          <li>
            用 32 位 IDIV 计算 −17 ÷ 5：把 −17 放进 EAX，CDQ 符号扩展到 EDX:EAX，再对装有 5 的寄存器做
            IDIV。商向零截断为 −3，余数为 −2；检验 −3 × 5 − 2 = −17。无符号 DIV 若被除数仅有 32 位，先把高半
            EDX 清零。
          </li>
          <li>
            CMP 依照“目的减源”改标志，不保存差。相等用 JE；有符号小于用 JL，无符号低于用 JB。32 位全 1 对
            1，按有符号比较是 −1 &lt; 1，按无符号比较却更大。JMP 不检查标志。
          </li>
          <li>
            按本章模型，ECX 常用于循环，ESI、EDI 常作源、目的变址寄存器，EIP 指向要执行的指令，EFLAGS
            保存比较等操作产生的状态。
          </li>
        </ul>
      </details>
      <details className="exam-more">
        <summary>背景：目标代码形式、指令集与浮点栈</summary>
        <p>
          绝对代码的地址已确定；可重定位代码需结合装入位置等信息完成重定位；汇编代码还要经过汇编。x86
          是复杂指令集的典型例子，ARM 是精简指令集的典型例子。不能仅按单条指令的复杂度判断程序速度。
        </p>
        <p>
          本章的 x87 例子使用浮点寄存器栈。把 2 和 3 依次压入，此时 ST(0) 为 3、ST(1) 为
          2；用带弹栈的加法合并后，栈顶为 5。追踪时先看源、目的，再看是否弹栈。
        </p>
      </details>
    </section>
  )
}

const codeRows = [
  [
    '$1 = -c',
    '(@, c, −, $1)',
    '(@, c, −)',
    '单目负号只吃一个操作数，第二个参数位留空。三元式的结果由位置 (0) 引用。',
  ],
  ['$2 = b * $1', '(*, b, $1, $2)', '(*, b, (0))', '左乘积依赖第 0 行。这里引用的是 −c，不是 c 本身。'],
  [
    '$3 = -c',
    '(@, c, −, $3)',
    '(@, c, −)',
    '再次出现 −c。题目若问原始表示，应分开写两次，不能先把它优化掉。',
  ],
  [
    '$4 = b * $3',
    '(*, b, $3, $4)',
    '(*, b, (2))',
    '第二个乘积引用第 2 行。引用 (0) 会提前复用第一处的负值。',
  ],
  [
    '$5 = $2 + $4',
    '(+, $2, $4, $5)',
    '(+, (1), (3))',
    '相加的是两个乘积，三元式引用 (1) 和 (3)，不是两次取负的 (0) 和 (2)。',
  ],
  [
    'a = $5',
    '(=, $5, −, a)',
    '(=, a, (4))',
    '四元式最后一个域是目的。按本章三元式的赋值约定，首个参数是目的 a，第二个参数引用第 4 行的值。',
  ],
]
export function Triples() {
  const [row, focus] = useState(0)
  return (
    <section>
      <p>
        以 <code>a = b * -c + b * -c</code> 为例。先在纸上写出未优化的三地址代码。双目计算通常是{' '}
        <code>x = y op z</code>，三处地址分别是结果和两个输入；运算符不算地址。
      </p>
      <p>
        四元式按 <code>(op, arg1, arg2, result)</code>{' '}
        排列。三元式省去结果域，后续用括号中的行号引用结果。点行号看每步的依赖。
      </p>
      <table className="exam-code-table">
        <thead>
          <tr>
            <th>行</th>
            <th>四元式</th>
            <th>三元式</th>
          </tr>
        </thead>
        <tbody>
          {codeRows.map(([, quad, triple], i) => (
            <tr key={i} className={i === row ? 'selected' : ''}>
              <td>
                <button aria-label={'核对第 ' + i + ' 行'} aria-pressed={i === row} onClick={() => focus(i)}>
                  {i}
                </button>
              </td>
              <td>{quad}</td>
              <td>{triple}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="phase-detail" aria-live="polite">
        <code>{codeRows[row][0]}</code>
        <p>{codeRows[row][3]}</p>
      </div>
      <p>
        <b>验算：</b>取 b=2、c=3，两个乘积都是 −6，所以 a=−12。若得到 +12，先检查有没有丢掉两行 @；若得到
        −6，检查是否只算了一次却没有把两份相加。
      </p>
      <h2>原始表示和优化不是同一个问题</h2>
      <p>
        抽象语法树把同一乘积画两遍。若 b、c 的值不变且读取无副作用，DAG 可以共享这棵子图。优化后可以写成：
      </p>
      <pre>{'t1 = -c\nt2 = b * t1\na  = t2 + t2'}</pre>
      <p>
        交换两条互不依赖的指令时，普通三元式的行号引用可能要跟着改。间接三元式另建执行顺序表，改指针次序而不搬动原记录；仍须保证先定义后使用。
      </p>
      <details className="exam-more">
        <summary>三地址代码不只表示算术</summary>
        <p>
          按操作语义区分赋值、取址、数组读写、跳转、过程调用和返回。<code>x = a[i]</code> 是读，
          <code>a[i] = x</code>{' '}
          是写；条件跳转既要记录比较对象，也要记录目标。缺少输入的字段用占位符，不是补常数 0。
        </p>
      </details>
    </section>
  )
}
