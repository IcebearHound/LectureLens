import { useTermClick } from './ReadingLookup'
import { useTeaching } from './model'

/* A three-part, focusable diagram. Shapes stay vector sharp at full-screen size. */
function Sheet({ binary = false }: { binary?: boolean }) {
  const tint = binary ? 'teal' : 'violet'
  const soft = binary ? '#83decc' : '#b9aeff'
  const mid = binary ? '#32b89d' : '#8a75ef'
  const outline = binary ? '#67cdbb' : '#aa9cf7'
  return (
    <g>
      <ellipse cx="0" cy="193" rx="74" ry="15" fill={soft} opacity=".42" filter="url(#blur)" />
      <g transform={binary ? 'matrix(.98 -.205 0 1 -62 58)' : 'matrix(.98 .205 0 1 -66 31)'}>
        <path
          d={binary ? 'M129 9l9 6v111q0 9-8 10L14 136 5 130' : 'M4 9l-9 6v111q0 9 8 10L121 136 130 128'}
          fill={mid}
        />
        <rect
          x={binary ? 5 : -5}
          y="5"
          width="133"
          height="128"
          rx="11"
          fill={'url(#' + tint + 'Edge)'}
          stroke={outline}
          strokeWidth="1.3"
        />
        <rect
          width="133"
          height="128"
          rx="10"
          fill={'url(#' + tint + 'Page)'}
          stroke={outline}
          strokeWidth="1.5"
        />
        <rect
          x="3.3"
          y="3.3"
          width="126.4"
          height="121.4"
          rx="8"
          stroke="var(--sheet-inset, white)"
          strokeWidth="1.8"
          fill="none"
          opacity=".92"
        />
        <path d="M1 23H132" fill="none" stroke={outline} opacity=".7" />
        {[0, 1, 2].map((i) => (
          <circle key={i} cx={13 + 9 * i} cy="12" r="2.65" fill={i === 0 ? mid : soft} />
        ))}
        <rect x="90" y="10" width="30" height="3.4" rx="1.7" fill={soft} opacity=".65" />
        {binary ? (
          <g>
            {['01101001', '10010100', '10100110', '01001001', '10110110'].map((row, idx) => (
              <text
                key={row}
                x="14"
                y={45 + 17 * idx}
                fontSize="13.5"
                fontFamily="'IBM Plex Mono',monospace"
                fontWeight="600"
                letterSpacing="4.9"
                fill={idx % 2 ? '#58c7b4' : 'var(--sheet-bits, #259e97)'}
              >
                {row}
              </text>
            ))}
          </g>
        ) : (
          <g strokeLinecap="round" strokeWidth="5.8">
            {[
              [17, 40, 25, '#8365eb'],
              [52, 40, 34, '#afa1fb'],
              [96, 40, 12, '#ffb385'],
              [27, 54, 19, '#68c4dc'],
              [55, 54, 45, '#8973ef'],
              [27, 68, 30, '#b4a9fa'],
              [66, 68, 18, '#ffa882'],
              [93, 68, 23, '#a28df6'],
              [37, 82, 35, '#8975ed'],
              [81, 82, 14, '#69c2d8'],
              [27, 96, 11, '#b8aafa'],
              [47, 96, 32, '#afa1fa'],
              [17, 110, 18, '#8068e4'],
            ].map(([x, y, w, c], i) => (
              <path key={i} d={'M' + x + ' ' + y + 'h' + w} stroke={c as string} />
            ))}
          </g>
        )}
      </g>
      {binary ? (
        <g transform="translate(42 129)">
          <rect x="1" y="4" width="46" height="46" rx="13" fill="#198b7e" />
          <rect
            x="1"
            width="46"
            height="47"
            rx="13"
            fill="url(#tealBadge)"
            stroke="#c6fbec"
            strokeWidth="1.5"
          />
          <path
            d="M12 17l7 6-7 6m12 0h11"
            stroke="white"
            strokeWidth="3.5"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ) : (
        <g transform="translate(-87 116)">
          <rect x="0" y="4" width="47" height="47" rx="13" fill="#5843ce" />
          <rect width="47" height="47" rx="13" fill="url(#violetBadge)" stroke="#dfd8ff" strokeWidth="1.6" />
          <path
            d="M18 12q-5 0-5 5v2q0 4-4 4 4 0 4 4v2q0 5 5 5m11-22q5 0 5 5v2q0 4 4 4-4 0-4 4v2q0 5-5 5"
            stroke="white"
            strokeWidth="3.4"
            fill="none"
            strokeLinecap="round"
          />
        </g>
      )}
    </g>
  )
}

function Chip() {
  return (
    <g>
      <ellipse cx="0" cy="185" rx="94" ry="24" fill="#7f5bfd" opacity=".32" filter="url(#blur)" />
      <ellipse cx="0" cy="141" rx="140" ry="64" fill="url(#coreGlow)" opacity=".53" />
      <g fill="none" stroke="#bdaeff" strokeWidth="1.2" opacity=".82">
        {[-1, 1].map((x) => (
          <g key={x} transform={'scale(' + x + ' 1)'}>
            <path d="M14 162l61 33h32m-62-40 50 26h33m-66-41 49 26h35m-53-43 50 26h20M19 80l65-35h38M56 82l48-25h37M48 113l73-38h25" />
            {[
              [107, 195],
              [128, 181],
              [146, 166],
              [163, 149],
              [122, 45],
              [141, 57],
              [146, 75],
            ].map(([a, b]) => (
              <circle key={b} cx={a} cy={b} r="3" fill="#faf8ff" />
            ))}
          </g>
        ))}
      </g>
      <path
        d="M-103 131L-8 80q8-4 16 0l95 51q6 4 0 8l-95 51q-8 5-16 0l-95-51q-6-4 0-8"
        fill="#bdb3f9"
        opacity=".7"
      />
      {[-1, 1].map((x) => (
        <g transform={'scale(' + x + ' 1)'} key={x}>
          {Array.from({ length: 9 }, (_, i) => (
            <path
              key={i}
              d={'M' + (12 + i * 9.3) + ' ' + (158 - i * 5) + 'l15 8v8l8 4'}
              fill="none"
              stroke="url(#pin)"
              strokeWidth="4.4"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
        </g>
      ))}
      <path d="M-103 114v15q0 6 6 9l88 48q9 5 18 0l88-48q6-3 6-9v-15Z" fill="url(#under)" />
      <path
        d="M-99 108l91-50q8-4 16 0l91 50q9 6 0 12L8 170q-8 4-16 0l-91-50q-9-6 0-12"
        fill="url(#plate)"
        stroke="#997ef8"
        strokeWidth="1.2"
      />
      <path d="M-97 119l89 49q8 4 16 0l89-49" fill="none" stroke="#e3dcff" strokeWidth="2" />
      <path d="M-86 100v17q0 5 6 8l73 40q7 3 14 0l73-40q6-3 6-8v-17" fill="url(#violetEdge)" opacity=".92" />
      <path d="M-86 104v9q0 5 6 8l73 40q7 3 14 0l73-40q6-3 6-8v-9" fill="url(#under)" />
      <path
        d="M-86 106v4q0 5 6 8l73 40q7 3 14 0l73-40q6-3 6-8v-4"
        fill="#e6dfff"
        stroke="#fff"
        strokeWidth="1.6"
      />
      <path d="M-87 81v23q0 5 6 8l74 40q7 4 14 0l74-40q6-3 6-8V81Z" fill="url(#chipEdge)" />
      <path
        d="M-82 75l74-40q8-4 16 0l74 40q11 6 0 13L8 129q-8 4-16 0l-74-41q-11-7 0-13"
        fill="url(#chipTop)"
        stroke="#b7a1ff"
        strokeWidth="1.5"
      />
      <path
        d="M-78 78l71-38q7-4 14 0l71 38q6 3 0 7L7 124q-7 4-14 0l-71-39q-6-4 0-7"
        fill="url(#shine)"
        stroke="#e4d9ff"
        strokeWidth="1.3"
        opacity=".85"
      />
      <path
        d="M-82 88l74 41q8 4 16 0l74-41M0 133v18"
        stroke="white"
        opacity=".45"
        strokeWidth="1.7"
        fill="none"
      />
      <path d="M-85 95v10l82 44V139Z" fill="url(#shine)" opacity=".25" />
      <g
        transform="translate(0 81) skewX(-10) scale(1 .82)"
        fill="none"
        strokeWidth="8"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path
          d="M-23-13-40 0l17 13m46-26L40 0 23 13M7-22-7 22"
          stroke="#4531c8"
          opacity=".6"
          transform="translate(0 4)"
        />
        <path d="M-23-13-40 0l17 13m46-26L40 0 23 13M7-22-7 22" stroke="white" />
      </g>
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={60 + i * 6} cy={116 - i * 3.25} r={1.7} fill="#d5fff7" />
      ))}
      <path d="M-64 55l42-23m3-2 6-3M34 29l16 9" stroke="#c5b9ff" strokeWidth="1.6" strokeLinecap="round" />
    </g>
  )
}

function Palette() {
  return (
    <defs>
      {[
        ['violetPage', 'var(--sheet-code, #fdfcff)', 'var(--sheet-base, #eeeaff)'],
        ['tealPage', 'var(--sheet-binary, #fbffff)', 'var(--sheet-base, #d9f9ef)'],
        ['violetEdge', '#e7deff', '#a398ff'],
        ['tealEdge', '#aeefe4', '#60c4b3'],
        ['violetBadge', '#a78aff', '#6248eb'],
        ['tealBadge', '#62e1c3', '#1ba995'],
        ['chipTop', '#c1a1ff', '#6140f1'],
        ['plate', '#d6caff', '#8066f3'],
      ].map(([id, a, b]) => (
        <linearGradient id={id} key={id} x1=".06" y1=".04" x2=".9" y2=".96">
          <stop stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      ))}
      <linearGradient id="under">
        <stop stopColor="#4431ad" />
        <stop offset=".48" stopColor="#6950dc" />
        <stop offset=".51" stopColor="#342087" />
        <stop offset="1" stopColor="#6142da" />
      </linearGradient>
      <linearGradient id="chipEdge">
        <stop stopColor="#7557f9" />
        <stop offset=".46" stopColor="#8967fc" />
        <stop offset=".52" stopColor="#4126bc" />
        <stop offset=".94" stopColor="#5a37ed" />
        <stop offset="1" stopColor="#8063ff" />
      </linearGradient>
      <linearGradient id="pin" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#7d6dc8" />
        <stop offset=".55" stopColor="#c8baff" />
        <stop offset=".67" stopColor="#8d7ec9" />
        <stop offset="1" stopColor="#b3a3ec" />
      </linearGradient>
      <linearGradient id="shine" x1="0" y1="0" x2=".36" y2="1">
        <stop stopColor="#fff" stopOpacity=".6" />
        <stop offset=".49" stopColor="#fff" stopOpacity=".15" />
        <stop offset=".5" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
      <radialGradient id="coreGlow">
        <stop stopColor="#9978ff" />
        <stop offset="1" stopColor="#9978ff" stopOpacity="0" />
      </radialGradient>
      <filter id="blur" x="-50%" width="200%" y="-100%" height="300%">
        <feGaussianBlur stdDeviation="10" />
      </filter>
      <pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse">
        <circle cx="3" cy="3" r="1" fill="#c8bef7" opacity=".55" />
      </pattern>
      <radialGradient id="fade">
        <stop stopColor="white" />
        <stop offset=".68" stopColor="white" stopOpacity=".95" />
        <stop offset="1" stopColor="white" stopOpacity="0" />
      </radialGradient>
      <mask id="grid">
        <rect width="720" height="222" fill="url(#fade)" />
      </mask>
    </defs>
  )
}

export default function CompilerScene() {
  const { guide, selectTerm, marked } = useTeaching()
  const lookup = useTermClick(selectTerm)
  return (
    <div className="compiler-scene">
      <svg viewBox="0 0 720 222" aria-hidden="true" focusable="false">
        <Palette />
        <rect width="720" height="222" fill="url(#dots)" mask="url(#grid)" />
        {[
          [61, 43, 5],
          [190, 188, 4],
          [241, 53, 6],
          [429, 23, 5],
          [514, 185, 4],
          [666, 44, 6],
          [701, 118, 3],
          [307, 29, 3],
        ].map(([x, y, r], i) => (
          <path
            key={x}
            d="M0-1 Q.16-.15 1 0 .16.16 0 1 -.16.16-1 0 -.16-.16 0-1"
            fill={i === 4 || i === 5 ? '#66dabc' : '#b1a0ff'}
            transform={'translate(' + x + ' ' + y + ')scale(' + r + ')'}
          />
        ))}
        {[
          [184, 250],
          [470, 536],
        ].map(([a, b]) => (
          <g key={a}>
            <path
              d={'M' + a + ' 107H' + b}
              fill="none"
              stroke="#8e7cf2"
              strokeWidth="2.3"
              strokeDasharray="4 6"
              strokeLinecap="round"
              className="flow"
            />
            <path
              d={'M' + (b - 9) + ' 100l9 7-9 7'}
              stroke="#8068ee"
              strokeWidth="2.8"
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        ))}
        <g transform="translate(110 0)">
          <Sheet />
        </g>
        <g transform="translate(360 0)">
          <Chip />
        </g>
        <g transform="translate(610 0)">
          <Sheet binary />
        </g>
      </svg>
      <div className="scene-captions">
        {guide.steps.map(([name], i) => (
          <button key={name} onClick={(e) => lookup(name, e.currentTarget)} title={'查看释义：' + name}>
            <strong className={marked ? 'marked' : ''}>{name}</strong>
            <span>{['Source program', 'Compiler', 'Target program'][i]}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
