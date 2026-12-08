const fs = require('node:fs/promises');
const path = require('node:path');

const DAY = 86_400_000;
const WIDTH = 762;
const PORTRAIT_HEIGHT = 488;
const CALENDAR_TOP = PORTRAIT_HEIGHT + 5;
const HEIGHT = CALENDAR_TOP + 158;
const GRID_X = 47;
const GRID_Y = CALENDAR_TOP + 36;
const STEP = 13;
const CELL = 9.5;
const LEVEL_COLORS = ['#191f27', '#132f48', '#1d5485', '#2b7cca', '#68b8ff'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ASSETS = path.resolve(__dirname, '../assets');
const ORIGIN = { x: 345, y: 409 };
const EMERGE_AT = 1.68;

function parseCalendar(html) {
  const days = new Map();
  for (const [tag] of html.matchAll(/<td\b[^>]*\bdata-date="[^"]+"[^>]*>/g)) {
    const date = tag.match(/\bdata-date="(\d{4}-\d{2}-\d{2})"/)?.[1];
    const level = tag.match(/\bdata-level="([0-4])"/)?.[1];
    if (!date || level === undefined) continue;
    if (days.has(date)) throw new Error(`Duplicate contribution day: ${date}`);
    days.set(date, Number(level));
  }
  if (days.size < 350 || days.size > 378) {
    throw new Error(`Expected about one year of GitHub contribution cells, got ${days.size}`);
  }

  const sorted = [...days].sort(([first], [second]) => first.localeCompare(second));
  const start = Date.parse(`${sorted[0][0]}T00:00:00Z`);
  const startWeekday = new Date(start).getUTCDay();
  return sorted.map(([date, level], index) => {
    const offset = (Date.parse(`${date}T00:00:00Z`) - start) / DAY;
    if (offset !== index) throw new Error(`Unexpected gap before ${date}`);
    const weekday = (startWeekday + offset) % 7;
    const week = Math.floor((startWeekday + offset) / 7);
    return { date, level, week, x: GRID_X + week * STEP, y: GRID_Y + weekday * STEP };
  });
}

function makeFlight(days) {
  const active = days.filter(({ level }) => level > 0);
  const guides = Array.from({ length: 10 }, (_, index) => ({
    x: 52 + index * 70,
    y: GRID_Y + 38 + Math.sin(index * 0.94) * 24,
  })).filter((guide) => active.every((point) => Math.abs(point.x - guide.x) > 27));
  const waypoints = [...active, ...guides].sort((a, b) =>
    a.x - b.x || (a.week % 2 ? b.y - a.y : a.y - b.y)
  );
  const frames = [{ ...ORIGIN, time: 0 }, { ...ORIGIN, time: EMERGE_AT }];
  const landings = new Map();
  const dwell = active.length < 10 ? 0.39 : 0.07;

  function fly(point, seconds) {
    const previous = frames.at(-1);
    const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
    const travel = seconds ?? Math.max(0.13, distance / 98);
    frames.push({ x: point.x, y: point.y, time: previous.time + travel });
  }

  fly({ x: 356, y: 436 }, 0.29);
  fly({ x: 325, y: 467 }, 0.39);
  fly({ x: 253, y: 487 }, 0.48);
  fly({ x: 152, y: 504 }, 0.61);
  fly({ x: 64, y: 527 }, 0.54);
  fly({ x: 24, y: 553 }, 0.35);
  const gridAt = frames.at(-1).time;

  for (const waypoint of waypoints) {
    fly(waypoint);
    if (waypoint.date) {
      const arrival = frames.at(-1);
      landings.set(waypoint.date, arrival.time);
      frames.push({ ...arrival, time: arrival.time + dwell });
    }
  }
  fly({ x: 746, y: GRID_Y + 19 });
  const departure = frames.at(-1).time;
  const seconds = departure + 1.65;
  frames.push({ ...frames.at(-1), time: seconds });
  return { frames, landings, gridAt, departure, seconds };
}

function format(number) {
  return number.toFixed(5).replace(/\.?0+$/, '');
}

function curvedSamples(frames) {
  return frames.flatMap((first, index) => {
    const last = frames[index + 1];
    if (!last || (first.x === last.x && first.y === last.y)) return [first];

    const before = frames[index - 1] ?? first;
    const after = frames[index + 2] ?? last;
    const duration = last.time - first.time;
    const count = Math.max(3, Math.ceil(duration * 16));
    const tangent = (a, b, seconds) => (b - a) * Math.min(0.47, duration / Math.max(0.17, seconds) * 0.56);
    return Array.from({ length: count }, (_, step) => {
      const t = step / count;
      const t2 = t * t;
      const t3 = t2 * t;
      function coordinate(axis) {
        const entering = before[axis] === first[axis] ? 0
          : tangent(before[axis], last[axis], last.time - before.time);
        const leaving = last[axis] === after[axis] ? 0
          : tangent(first[axis], after[axis], after.time - first.time);
        return (2 * t3 - 3 * t2 + 1) * first[axis] + (t3 - 2 * t2 + t) * entering
          + (-2 * t3 + 3 * t2) * last[axis] + (t3 - t2) * leaving;
      }
      return { x: coordinate('x'), y: coordinate('y'), time: first.time + t * duration };
    });
  });
}

function flightMotion(flight, samples) {
  const values = samples.map(({ x, y }) => `${format(x)} ${format(y)}`).join(';');
  const keyTimes = samples.map(({ time }) => format(time / flight.seconds)).join(';');
  return `<animateTransform attributeName="transform" type="translate" values="${values}" keyTimes="${keyTimes}" calcMode="linear" dur="${format(flight.seconds)}s" repeatCount="indefinite"/>`;
}

function flightBank(flight, samples) {
  let tilt = -28;
  const angles = samples.map((_, index) => {
    const before = samples[Math.max(0, index - 2)];
    const after = samples[Math.min(samples.length - 1, index + 2)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    if (Math.hypot(dx, dy) > 2.4) {
      const direction = 37 * dx / (Math.abs(dx) + 0.85 * Math.abs(dy));
      tilt += (direction - tilt) * 0.38;
    }
    return format(tilt);
  }).join(';');
  const keyTimes = samples.map(({ time }) => format(time / flight.seconds)).join(';');
  return `<animateTransform attributeName="transform" type="rotate" values="${angles}" keyTimes="${keyTimes}" calcMode="linear" dur="${format(flight.seconds)}s" repeatCount="indefinite"/>`;
}

function flightOpacity(flight) {
  const appear = format((EMERGE_AT - 0.08) / flight.seconds);
  const visible = format((EMERGE_AT + 0.21) / flight.seconds);
  const exit = format((flight.departure - 0.23) / flight.seconds);
  const gone = format(flight.departure / flight.seconds);
  return `<animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;${appear};${visible};${exit};${gone};1" dur="${format(flight.seconds)}s" repeatCount="indefinite"/>`;
}

function cell(day, flight) {
  const fill = LEVEL_COLORS[day.level];
  const square = `x="${day.x - CELL / 2}" y="${day.y - CELL / 2}" width="${CELL}" height="${CELL}" rx="2.1"`;
  const empty = `<rect class="empty" ${square} fill="${LEVEL_COLORS[0]}"/>`;
  const landing = flight.landings.get(day.date);
  if (landing === undefined) return empty;

  const hit = format(landing / flight.seconds);
  const length = format(flight.seconds);
  return `<g id="day-${day.date}">
    ${empty}
    <rect class="still" ${square} fill="${fill}"/>
    <g class="animated">
      <rect class="contribution-ink" ${square} fill="${fill}">
        <animate attributeName="opacity" values="1;0;0" keyTimes="0;${hit};1" calcMode="discrete" dur="${length}s" repeatCount="indefinite"/>
      </rect>
    </g>
  </g>`;
}

function drawCalendar(days, flight) {
  const weeks = new Map();
  for (const day of days) {
    if (!weeks.has(day.week)) weeks.set(day.week, []);
    weeks.get(day.week).push(cell(day, flight));
  }
  return [...weeks].map(([week, cells]) =>
    `<g class="calendar-column" style="--paint-delay:${450 + week * 24}ms">${cells.join('\n    ')}</g>`
  ).join('\n    ');
}

function planWingbeats(seconds) {
  const rhythm = [
    { duration: 0.31, strength: 1 },
    { duration: 0.26, strength: 0.91 },
    { duration: 0.28, strength: 0.83 },
    { duration: 0.34, strength: 0.7 },
    { duration: 0.29, strength: 0.87 },
    { duration: 0.32, strength: 0.74 },
  ];
  const beats = [];
  let start = EMERGE_AT - 0.16;
  for (let index = 0; start < seconds; index += 1) {
    const beat = rhythm[index % rhythm.length];
    beats.push({ ...beat, start });
    start += beat.duration;
  }
  return beats;
}

function strokeAt(beats, time) {
  const beat = beats.find(({ start, duration }) => start <= time && time < start + duration);
  if (!beat?.strength) return { fold: 0, lift: 0 };
  const phase = (time - beat.start) / beat.duration;
  const t = phase <= 0.61 ? phase / 0.61 : (1 - phase) / 0.39;
  return {
    fold: beat.strength * t * t * (3 - 2 * t),
    lift: -0.85 * beat.strength * Math.sin(2 * Math.PI * phase),
  };
}

function wingAnimation(flight) {
  const beats = planWingbeats(flight.seconds);
  const count = Math.ceil(flight.seconds * 32);
  const times = Array.from({ length: count + 1 }, (_, step) => step / count * flight.seconds);
  const keyTimes = times.map((time) => format(time / flight.seconds)).join(';');
  const timing = `keyTimes="${keyTimes}" dur="${format(flight.seconds)}s" repeatCount="indefinite"`;
  const animateTransform = (type, values) => `<animateTransform attributeName="transform" type="${type}" values="${values.join(';')}" ${timing}/>`;

  function wing(far) {
    const poses = times.map((time) => {
      const { fold } = strokeAt(beats, time - (far ? 0.027 : 0));
      const angle = (far ? 37 + 47 * fold : 8 + 70 * fold) * Math.PI / 180;
      const width = Math.cos(angle);
      return {
        scale: `${format(width)} ${far ? 0.91 : 1}`,
        pitch: format(-18 * Math.sin(angle)),
        tone: format((far ? 0.79 : 1) * (0.57 + 0.43 * width)),
      };
    });
    return `<g id="${far ? 'far-wing' : 'near-wing'}"${far ? ' transform="scale(-1 1)"' : ''}>
      <animate attributeName="opacity" values="${poses.map((pose) => pose.tone).join(';')}" ${timing}/>
      <g>${animateTransform('scale', poses.map((pose) => pose.scale))}
        <g>${animateTransform('skewY', poses.map((pose) => pose.pitch))}<use href="#wing"/></g>
      </g>
    </g>`;
  }

  const lift = times.map((time) => `0 ${format(strokeAt(beats, time).lift)}`);
  return `<g>${animateTransform('translate', lift)}${wing(true)}${wing(false)}<use href="#body"/></g>`;
}

function axisLabels(days) {
  const monthStarts = [];
  for (let index = 0; index < days.length; index += 1) {
    if (index === 0 || days[index].date.slice(0, 7) !== days[index - 1].date.slice(0, 7)) {
      monthStarts.push(index);
    }
  }
  const months = monthStarts.map((start, index) => {
    const first = days[start];
    const last = days[(monthStarts[index + 1] ?? days.length) - 1];
    return {
      name: MONTHS[Number(first.date.slice(5, 7)) - 1],
      center: (first.x + last.x) / 2,
    };
  });
  const monthSpacing = months.length > 1
    ? (months.at(-1).center - months[0].center) / (months.length - 1)
    : 0;
  const labels = months.map(({ name }, index) => {
    const x = months[0].center + index * monthSpacing;
    return `<text x="${format(x)}" y="${GRID_Y - 15}" text-anchor="middle">${name}</text>`;
  });
  for (const [weekday, label] of [[1, 'Mon'], [3, 'Wed'], [5, 'Fri']]) {
    labels.push(`<text x="12" y="${GRID_Y + weekday * STEP + 3.2}">${label}</text>`);
  }
  return `<g class="calendar-label calendar-key">${labels.join('')}</g>`;
}

function activityLegend() {
  const squares = LEVEL_COLORS.map((fill, index) =>
    `<rect class="${index === 0 ? 'empty' : 'level'}" x="${636 + index * 13}" y="${HEIGHT - 23}" width="${CELL}" height="${CELL}" rx="2.1" fill="${fill}"/>`
  ).join('');
  return `<g id="activity-legend" class="calendar-key">
    <text class="calendar-label" x="606" y="${HEIGHT - 15}">Less</text>
    ${squares}
    <text class="calendar-label" x="704" y="${HEIGHT - 15}">More</text>
  </g>`;
}

function caption(flight, name, text, start, end) {
  const fade = 0.12;
  const frames = start === 0 ? [[0, 1]] : [[0, 0], [start, 0], [start + fade, 1]];
  frames.push([end - fade, 1], [end, 0]);
  if (end < flight.seconds) frames.push([flight.seconds, 0]);
  const times = frames.map(([time]) => format(time / flight.seconds)).join(';');
  const values = frames.map(([, opacity]) => opacity).join(';');
  return `<text id="note-${name}" class="calendar-note animated" x="${GRID_X - CELL / 2}" y="${HEIGHT - 15}" opacity="${frames[0][1]}">${text}
    <animate attributeName="opacity" values="${values}" keyTimes="${times}" dur="${format(flight.seconds)}s" repeatCount="indefinite"/>
  </text>`;
}

function footnotes(flight) {
  const firstLanding = [...flight.landings.values()][0];
  const musicAt = flight.departure + 0.04;
  const ergoAt = firstLanding === undefined ? musicAt : Math.max(flight.gridAt + 1, firstLanding);
  const intro = 'Отель «Крат» · ночной журнал';
  return `<g id="calendar-notes">
    <text class="calendar-note still" x="${GRID_X - CELL / 2}" y="${HEIGHT - 15}">${intro}</text>
    ${caption(flight, 'hotel', intro, 0, flight.gridAt)}
    ${caption(flight, 'stargazer', 'Stargazer зажжён', flight.gridAt, ergoAt)}
    ${firstLanding === undefined ? '' : caption(flight, 'ergo', 'Бабочка нашла эрго', ergoAt, musicAt)}
    ${caption(flight, 'record', 'На граммофоне: Feel', musicAt, flight.seconds)}
  </g>`;
}

function glyphLine(row, columns) {
  const alphabet = '.:;+xX*#%@';
  return Array.from({ length: columns }, (_, column) => {
    const grain = Math.imul(row + 5, 0x45d9f3b) ^ Math.imul(column + 2, 0x27d4eb2d);
    const offset = ((grain ^ (grain >>> 11)) >>> 0) % alphabet.length;
    return alphabet[offset];
  }).join('');
}

function curtainInk() {
  const width = 190;
  const left = 18;
  return [left, WIDTH - left - width].map((x, side) =>
    Array.from({ length: 55 }, (_, row) => {
      const y = format(30 + row * 7.92);
      const delay = 52 + row * 27 + side * 28;
      return `<text class="curtain-glyph" style="--paint-delay:${delay}ms" x="${x}" y="${y}" textLength="${width}" lengthAdjust="spacingAndGlyphs">${glyphLine(row + side * 67, 45)}</text>`;
    }).join('\n      ')
  ).join('\n      ');
}

function renderScene(days, portraitSvg) {
  const portrait = portraitSvg.trim().replace(/^<svg(?=\s)/, `<svg id="portrait" x="121" y="0"`);
  if (!portrait.startsWith('<svg id="portrait"')) throw new Error('Expected the portrait SVG');
  const flight = makeFlight(days);
  const samples = curvedSamples(flight.frames);
  const activity = days.filter(({ level }) => level > 0);
  const rest = activity.at(-1) ?? { x: 630, y: GRID_Y + 38 };
  const grid = drawCalendar(days, flight);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="name description">
  <title id="name">Пи из Lies of P и голубая бабочка</title>
  <desc id="description">Занавес и силуэт Пи проявляются из символов, следом рисуется календарь. Бабочка вылетает из силуэта и собирает синие клетки в публичном календаре GitHub с ${days[0].date} по ${days.at(-1).date}. Активных дней: ${activity.length}. Под календарём сменяются заметки из Крата.</desc>
  <defs>
    <linearGradient id="velvet" gradientUnits="userSpaceOnUse" x1="25" x2="172" y1="0" y2="0">
      <stop stop-color="#484848"/>
      <stop offset=".18" stop-color="#979797"/>
      <stop offset=".38" stop-color="#565656"/>
      <stop offset=".62" stop-color="#a3a3a3"/>
      <stop offset=".81" stop-color="#747474"/>
      <stop offset="1" stop-color="#393939"/>
    </linearGradient>
    <linearGradient id="velvet-falloff" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="25" y2="459">
      <stop stop-color="#fff" stop-opacity=".87"/>
      <stop offset=".63" stop-color="#fff" stop-opacity=".76"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <mask id="velvet-mask" maskUnits="userSpaceOnUse" x="20" y="24" width="172" height="435">
      <rect x="20" y="24" width="172" height="435" fill="url(#velvet-falloff)"/>
    </mask>
    <mask id="curtain-ink" maskUnits="userSpaceOnUse" x="0" y="0" width="${WIDTH}" height="${PORTRAIT_HEIGHT}">
      <g fill="#fff" font-family="Consolas, 'DejaVu Sans Mono', monospace" font-size="9.3" font-weight="700">
        ${curtainInk()}
      </g>
    </mask>
    <g id="curtain-cloth" mask="url(#velvet-mask)">
      <path d="M25 25H173C164 102 132 182 74 245C80 299 110 359 135 428C112 438 90 439 67 429C52 433 38 437 25 434Z" fill="url(#velvet)"/>
      <path d="M40 25C55 113 45 191 53 239C48 299 46 364 50 434M69 25C81 111 79 175 62 242C64 292 69 373 77 434M105 25C109 108 95 179 69 244C76 297 97 362 110 432M143 25C133 117 114 183 75 244C91 306 113 358 134 428" fill="none" stroke="#2b2b2b" stroke-opacity=".7" stroke-width="8"/>
      <path d="M37 25C47 123 37 190 44 237C38 307 37 370 38 433M64 25C74 110 72 184 58 242C59 309 63 370 68 431M96 25C104 106 88 180 66 242C74 301 88 371 94 435M130 25C124 113 109 183 73 243C86 304 106 371 119 430" fill="none" stroke="#c6c6c6" stroke-opacity=".54" stroke-width="2.4"/>
      <path d="M171 34C159 116 127 191 74 244" fill="none" stroke="#b9b9b9" stroke-opacity=".53"/>
      <path d="M25 237Q47 251 74 243M25 241Q49 255 74 247" fill="none" stroke="#cecece" stroke-opacity=".65" stroke-width="2"/>
    </g>
    <g id="wing">
      <path d="M.6.1C4.6-.3 9.2.3 12.2 3.2C14.3 5.2 14.1 7.8 12.5 9.4C10.8 11 8.2 11.6 5.7 10.2C2.9 8.5 1.5 4.7.6.1Z" fill="#2666d8" stroke="#143565" stroke-width=".8"/>
      <path d="M.5.6C2.5-5.3 8.4-11.8 14.9-14.2C18.1-15.4 19.5-13.6 18.9-10.7C18.1-6.3 14.8-2 11.2.1C7.2 2.4 3.9 2.5.5.6Z" fill="#388fff" stroke="#16418a" stroke-width=".86"/>
      <path d="M2.1-.1C6.5-6 10.8-9.9 16.8-12.5" fill="none" stroke="#8ee5ff" stroke-opacity=".84" stroke-width=".65" stroke-linecap="round"/>
    </g>
    <g id="body">
      <path d="M0-3.1C1.5-.6 1.2 3.3 0 7.1C-1.2 3.3-1.5-.6 0-3.1Z" fill="#20528b"/>
      <path d="M0-2.7Q-1.2-5.3-3-6.2M0-2.7Q1.2-5.3 3-6.2" fill="none" stroke="#80c7fa" stroke-width=".53" stroke-linecap="round"/>
    </g>
    <style>
      .calendar-label, .calendar-note { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
      .calendar-label { fill: #8d98a5; font-size: 9px; }
      .calendar-note { fill: #c1ccd6; font-size: 10px; }
      .calendar-frame { fill: none; stroke: #30363d; }
      .still { display: none; }
      @media (prefers-reduced-motion: no-preference) {
        .stage-curtain { animation: curtain-open 1.15s cubic-bezier(.27,.69,.32,1) both; }
        .curtain-glyph { animation: stage-paint 155ms var(--paint-delay) steps(3, end) both; }
        .calendar-column { animation: stage-paint 185ms var(--paint-delay) ease-out both; }
        .calendar-key { animation: stage-paint 360ms 920ms ease-out both; }
        .calendar-frame { stroke-dasharray: 1; animation: trace-frame 1.05s 390ms ease-out both; }
      }
      @keyframes curtain-open { from { transform: translateX(21px); } to { transform: translateX(0); } }
      @keyframes stage-paint { from { opacity: 0; } to { opacity: 1; } }
      @keyframes trace-frame { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
      @media (prefers-color-scheme: light) {
        .empty { fill: #e8edf2; }
        .calendar-label { fill: #57606a; }
        .calendar-note { fill: #24292f; }
        .calendar-frame { stroke: #d0d7de; }
        #stage-curtains { opacity: .24; }
      }
      @media (prefers-reduced-motion: reduce) {
        .animated { display: none; }
        .still { display: inline; }
      }
    </style>
  </defs>
  <g id="stage-curtains" aria-hidden="true" mask="url(#curtain-ink)">
    <use class="stage-curtain" href="#curtain-cloth"/>
    <g transform="translate(${WIDTH} 0) scale(-1 1)">
      <use class="stage-curtain" href="#curtain-cloth"/>
    </g>
  </g>
  ${portrait}
  <g id="calendar">
    <rect class="calendar-frame" x=".5" y="${CALENDAR_TOP + 0.5}" width="${WIDTH - 1}" height="${HEIGHT - CALENDAR_TOP - 1}" rx="7" pathLength="1"/>
    ${axisLabels(days)}
    ${grid}
    ${activityLegend()}
    ${footnotes(flight)}
  </g>
  <g class="animated">
    <g id="flying-butterfly" opacity="0">
      ${flightOpacity(flight)}
      ${flightMotion(flight, samples)}
      <g id="butterfly-bank">
        ${flightBank(flight, samples)}
        ${wingAnimation(flight)}
      </g>
    </g>
  </g>
  <g class="still" transform="translate(${rest.x} ${rest.y - 17})">
    <g transform="rotate(-28)">
      <use href="#wing"/>
      <use href="#wing" transform="scale(-.73 .91) skewY(-11)" opacity=".74"/>
      <use href="#body"/>
    </g>
  </g>
</svg>
`;
}

async function main() {
  const username = process.argv[2] ?? 'ewgslove';
  const snapshot = process.argv[3];
  if (!/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(username)) {
    throw new Error('Provide a GitHub username');
  }
  let html;
  if (snapshot) {
    html = await fs.readFile(snapshot, 'utf8');
  } else {
    const response = await fetch(`https://github.com/users/${username}/contributions`, {
      headers: { 'User-Agent': 'profile-contribution-butterfly' },
      signal: AbortSignal.timeout(16000),
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    html = await response.text();
  }
  const days = parseCalendar(html);
  const portrait = await fs.readFile(path.join(ASSETS, 'p.svg'), 'utf8');
  const output = renderScene(days, portrait);
  await fs.writeFile(path.join(ASSETS, 'profile.svg'), output, 'utf8');
  const flight = makeFlight(days);
  console.log(`Rendered ${days.length} days, ${flight.landings.size} active, ${format(flight.seconds)}s loop`);
}

module.exports = { parseCalendar, makeFlight, renderScene, glyphLine, PORTRAIT_HEIGHT };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
