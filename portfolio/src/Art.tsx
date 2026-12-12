/**
 * Hand-drawn, animated illustrations for each project card. They use the page's colour roles,
 * so they recolour themselves when the theme changes between day and night.
 */
const P = 'var(--md-primary)';
const PC = 'var(--md-primary-container)';
const T = 'var(--md-tertiary-container)';
const OT = 'var(--md-on-tertiary-container)';
const S = 'var(--md-surface)';
const SH = 'var(--md-surface-high)';
const OV = 'var(--md-outline-variant)';

function Frame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <svg viewBox="0 0 400 220" role="img" aria-label={label} className="art h-full w-full">
      <rect width="400" height="220" fill={PC} />
      <circle cx="340" cy="30" r="90" fill={T} opacity=".55" className="art-drift" />
      <circle cx="40" cy="210" r="70" fill={S} opacity=".35" className="art-drift-slow" />
      {children}
    </svg>
  );
}

/** CallTrax: a phone sending call waves into a rising bar chart. */
function CallTrax() {
  return (
    <Frame label="Phone calls turning into a billing chart">
      <g transform="translate(70 40)">
        <rect width="84" height="140" rx="16" fill={S} stroke={OV} strokeWidth="2" />
        <rect x="12" y="18" width="60" height="96" rx="6" fill={SH} />
        <circle cx="42" cy="66" r="16" fill={P} className="art-pulse" />
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" fill="none" stroke="var(--md-on-primary)" strokeWidth="2.2" strokeLinejoin="round" transform="translate(32.5 56.5) scale(.8)" />
      </g>
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M170 ${100 - i * 4} q ${18 + i * 10} -${22 + i * 8} ${36 + i * 20} 0`} fill="none" stroke={P} strokeWidth="4" strokeLinecap="round" className="art-wave" style={{ animationDelay: `${i * 0.35}s` }} />
      ))}
      <g transform="translate(250 60)">
        {[50, 80, 64, 110].map((h, i) => (
          <rect key={i} x={i * 28} y={120 - h} width="18" height={h} rx="5" fill={i === 3 ? P : OT} opacity={i === 3 ? 1 : 0.55} className="art-bar" style={{ animationDelay: `${0.2 + i * 0.15}s` }} />
        ))}
        <path d="M0 124h112" stroke={OV} strokeWidth="2" />
      </g>
    </Frame>
  );
}

/** kamocodes API: one central hub with requests travelling along the links. */
function Api() {
  const nodes = [[80, 60], [80, 160], [320, 55], [320, 165], [200, 30]];
  return (
    <Frame label="A central API linked to many apps">
      {nodes.map(([x, y], i) => (
        <g key={i}>
          <path id={`api-l${i}`} d={`M200 115 L${x} ${y}`} stroke={OV} strokeWidth="3" strokeDasharray="6 8" className="art-dash" />
          <circle r="5" fill={P}>
            <animateMotion dur={`${1.6 + i * 0.3}s`} repeatCount="indefinite" path={`M200 115 L${x} ${y}`} keyPoints={i % 2 ? '0;1' : '1;0'} keyTimes="0;1" />
          </circle>
          <rect x={x - 22} y={y - 16} width="44" height="32" rx="10" fill={S} stroke={OV} strokeWidth="2" />
          <path d={`M${x - 10} ${y - 3}h20M${x - 10} ${y + 5}h12`} stroke={OT} strokeWidth="3" strokeLinecap="round" />
        </g>
      ))}
      <circle cx="200" cy="115" r="38" fill={P} opacity=".18" className="art-ripple" />
      <circle cx="200" cy="115" r="30" fill={P} />
      <text x="200" y="122" textAnchor="middle" fontSize="20" fontWeight="800" fill="var(--md-on-primary)" fontFamily="ui-monospace,monospace">{'{ }'}</text>
    </Frame>
  );
}

/** kamocodes Library: a shelf of books, one floating out to be borrowed. */
function Library() {
  const books = [[24, 92, P], [20, 80, OT], [28, 100, 'var(--md-on-secondary-container)'], [18, 74, P], [26, 96, OT], [22, 86, 'var(--md-on-primary-container)']] as const;
  let x = 96;
  return (
    <Frame label="A library shelf with a book being borrowed">
      <rect x="80" y="172" width="240" height="10" rx="5" fill={OT} opacity=".6" />
      {books.map(([w, h, c], i) => {
        const bx = x;
        x += w + 6;
        return <rect key={i} x={bx} y={172 - h} width={w} height={h} rx="4" fill={c} opacity={i === 2 ? 0 : 0.9} className="art-bar" style={{ animationDelay: `${i * 0.08}s` }} />;
      })}
      <g className="art-float">
        <rect x="250" y="40" width="64" height="80" rx="6" fill={S} stroke={OV} strokeWidth="2" transform="rotate(12 282 80)" />
        <path d="M262 62h36M262 74h30M262 86h24" stroke={P} strokeWidth="4" strokeLinecap="round" transform="rotate(12 282 80)" />
      </g>
      <g transform="translate(300 128)" className="art-pulse">
        <circle r="14" fill={P} />
        <path d="M-6 0l4 4 8-8" stroke="var(--md-on-primary)" strokeWidth="3" fill="none" strokeLinecap="round" />
      </g>
    </Frame>
  );
}

/** Portfolio: a browser window with a chat typing inside it. */
function Portfolio() {
  return (
    <Frame label="A website with a small chat">
      <g transform="translate(70 28)">
        <rect width="260" height="166" rx="16" fill={S} stroke={OV} strokeWidth="2" />
        <path d="M0 30h260" stroke={OV} strokeWidth="2" />
        {[16, 32, 48].map((cx, i) => <circle key={i} cx={cx} cy="15" r="5" fill={i ? OV : P} />)}
        <rect x="18" y="48" width="110" height="12" rx="6" fill={P} />
        <rect x="18" y="68" width="80" height="8" rx="4" fill={OV} />
        <rect x="18" y="82" width="96" height="8" rx="4" fill={OV} />
        <rect x="140" y="50" width="100" height="26" rx="13" fill={P} className="art-pop" style={{ animationDelay: '.2s' }} />
        <rect x="120" y="86" width="120" height="34" rx="14" fill={SH} className="art-pop" style={{ animationDelay: '.9s' }} />
        <g transform="translate(136 103)">
          {[0, 1, 2].map((i) => <circle key={i} cx={i * 12} cy="0" r="4" fill={OT} className="art-typing" style={{ animationDelay: `${i * 0.15}s` }} />)}
        </g>
        <rect x="18" y="134" width="224" height="18" rx="9" fill={SH} />
      </g>
    </Frame>
  );
}

/** Anything else: soft geometric shapes. */
function Generic({ seed }: { seed: number }) {
  return (
    <Frame label="Project illustration">
      <rect x={110 + (seed % 3) * 10} y="60" width="90" height="90" rx="24" fill={P} className="art-float" />
      <circle cx="250" cy="110" r="44" fill={S} stroke={OV} strokeWidth="2" className="art-pulse" />
      <path d="M180 170h120" stroke={OT} strokeWidth="6" strokeLinecap="round" className="art-dash" strokeDasharray="10 10" />
    </Frame>
  );
}

export default function Art({ name }: { name: string }) {
  const n = name.toLowerCase();
  if (n.includes('calltrax')) return <CallTrax />;
  if (n.includes('api')) return <Api />;
  if (n.includes('library')) return <Library />;
  if (n.includes('portfolio')) return <Portfolio />;
  return <Generic seed={name.length} />;
}
