// Draws your GitHub contribution calendar as an animated 3D city.
// Output: assets/city-dark.svg and assets/city-light.svg
//
// In GitHub Actions it uses the GraphQL API (GITHUB_TOKEN).
// Without a token it reads your public contribution page, so you can run it locally:
//   node scripts/city.mjs <username>

import { mkdir, writeFile } from "node:fs/promises";

const USER = process.argv[2] || process.env.GITHUB_REPOSITORY_OWNER || "Shiroizx";
const TOKEN = process.env.GITHUB_TOKEN;

/* ---------- data ---------- */

async function fromApi() {
  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "User-Agent": "contribution-city" },
    body: JSON.stringify({ query, variables: { login: USER } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(`GitHub API: ${JSON.stringify(json.errors || json)}`);
  const levels = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
  return json.data.user.contributionsCollection.contributionCalendar.weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({
      date: d.date,
      count: d.contributionCount,
      level: levels.indexOf(d.contributionLevel),
    })),
  );
}

async function fromPublicPage() {
  const res = await fetch(`https://github.com/users/${USER}/contributions`, {
    headers: { "User-Agent": "contribution-city" },
  });
  if (!res.ok) throw new Error(`Contribution page returned HTTP ${res.status}`);
  const html = await res.text();

  const counts = new Map();
  for (const m of html.matchAll(/<tool-tip[^>]*\sfor="([^"]+)"[^>]*>\s*([\d,]+|No) contributions?/g)) {
    counts.set(m[1], m[2] === "No" ? 0 : Number(m[2].replace(/,/g, "")));
  }
  const days = [];
  for (const [tag] of html.matchAll(/<td[^>]*data-date="[^"]*"[^>]*>/g)) {
    const attr = (name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
    const id = attr("id");
    if (!counts.has(id)) throw new Error("Contribution page layout changed: missing count");
    days.push({ date: attr("data-date"), count: counts.get(id), level: Number(attr("data-level")) });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

function stats(days) {
  let total = 0;
  let longest = 0;
  let run = 0;
  let best = days[0];
  for (const d of days) {
    total += d.count;
    run = d.count ? run + 1 : 0;
    longest = Math.max(longest, run);
    if (d.count > best.count) best = d;
  }
  // A day with no commits yet (today) does not break the current streak.
  let current = 0;
  let i = days.length - 1;
  if (!days[i].count) i--;
  while (i >= 0 && days[i].count) current++, i--;
  return { total, longest, current, best, active: days.filter((d) => d.count).length };
}

/* ---------- drawing ---------- */

const THEMES = {
  dark: {
    sky: ["#070a1a", "#161038", "#2b1650"],
    ground: "#141a33", groundEdge: "#232b52", lot: "#1b2344", tree: ["#1f6f63", "#2a9d8f"],
    text: "#f4f4ff", sub: "#9aa0c8", panel: "#ffffff0d", border: "#2d3361",
    lit: "#ffd98a", unlit: "#0b0f24", star: "#ffffff", orb: "#f5f3ff", glow: "#8b80ff",
    towers: [
      ["#3b4a8f", "#27346b", "#5a6cc0"],
      ["#4f48b8", "#37318a", "#7a72f0"],
      ["#8a3fa8", "#62297c", "#c064e0"],
      ["#1689a8", "#0d617c", "#35d0ee"],
    ],
  },
  light: {
    sky: ["#bfe3ff", "#dcefff", "#fff1e0"],
    ground: "#cfd8ea", groundEdge: "#aab6d1", lot: "#e4eaf6", tree: ["#2f9e6e", "#54c48f"],
    text: "#14183a", sub: "#4d5478", panel: "#ffffffa8", border: "#b9c6e4",
    lit: "#fff6c9", unlit: "#2b3566", star: "#ffffff", orb: "#ffd45e", glow: "#ffb23e",
    towers: [
      ["#93a7e8", "#7389cf", "#c3d0fa"],
      ["#8078e8", "#635bc9", "#aea8fb"],
      ["#c46ad6", "#a34db8", "#e59cf2"],
      ["#2fb4d4", "#1b8fae", "#7be0f4"],
    ],
  },
};

const W = 920;
const H = 600;
const U = [14.2, 5.9]; // one week along the ground
const V = [-12, 8.2]; // one weekday along the ground
const ORIGIN = [128, 168];
const MAX_HEIGHT = 128;

const n = (x) => +x.toFixed(1);
const at = (w, d, h = 0) => [ORIGIN[0] + w * U[0] + d * V[0], ORIGIN[1] + w * U[1] + d * V[1] - h];
const poly = (pts) => `M${pts.map((p) => `${n(p[0])} ${n(p[1])}`).join("L")}Z`;
const shape = (pts, fill, extra = "") => `<path d="${poly(pts)}" fill="${fill}"${extra}/>`;

// Deterministic noise, so the city only changes when your contributions do.
function random(seed) {
  let a = 2166136261;
  for (const c of seed) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
  return () => {
    a = Math.imul(a ^ (a >>> 15), 2246822507);
    a = Math.imul(a ^ (a >>> 13), 3266489909);
    return ((a ^= a >>> 16) >>> 0) / 4294967296;
  };
}

// A box standing on the cell (w, d); `pad` is the gap to the cell border.
function box(w, d, pad, base, height, [left, right, roof]) {
  const a = pad;
  const b = 1 - pad;
  const c = (x, y, h) => at(w + x, d + y, h);
  const top = base + height;
  return (
    shape([c(a, b, base), c(b, b, base), c(b, b, top), c(a, b, top)], left) +
    shape([c(b, b, base), c(b, a, base), c(b, a, top), c(b, b, top)], right) +
    shape([c(a, a, top), c(b, a, top), c(b, b, top), c(a, b, top)], roof)
  );
}

function windows(w, d, pad, height, rand, theme) {
  const lit = [];
  const off = [];
  const blink = [];
  const span = 1 - pad * 2;
  const rows = Math.floor((height - 4) / 7);
  for (const side of ["left", "right"]) {
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < 2; col++) {
        const s = pad + span * (0.14 + col * 0.45);
        const e = s + span * 0.27;
        const h = 4 + r * 7;
        const point = (t, z) =>
          side === "left" ? at(w + t, d + 1 - pad, z) : at(w + 1 - pad, d + t, z);
        const quad = poly([point(s, h), point(e, h), point(e, h + 3.6), point(s, h + 3.6)]);
        const roll = rand();
        (roll < 0.07 ? blink : roll < 0.55 ? lit : off).push(quad);
      }
    }
  }
  const path = (list, fill, extra = "") =>
    list.length ? `<path d="${list.join("")}" fill="${fill}"${extra}/>` : "";
  return (
    path(off, theme.unlit, ' opacity=".55"') +
    path(lit, theme.lit, ' opacity=".9"') +
    path(blink, theme.lit, ` class="tw t${Math.floor(rand() * 4)}"`)
  );
}

function building(day, w, d, max, best, theme) {
  const rand = random(day.date);
  const colors = theme.towers[Math.max(day.level, 1) - 1];
  const height = n(9 + Math.sqrt(day.count / max) * (MAX_HEIGHT - 9));
  const pad = 0.1 + rand() * 0.07;
  let out = box(w, d, pad, 0, height, colors) + windows(w, d, pad, height, rand, theme);
  let top = height;

  if (height > 38 && rand() > 0.35) {
    out += box(w, d, pad + 0.16, height, 7, colors);
    top += 7;
  }
  const isBest = day.date === best.date;
  if (isBest || (height > 62 && rand() > 0.5)) {
    const [x, y] = at(w + 0.5, d + 0.5, top);
    const mast = isBest ? 22 : 13;
    out +=
      `<path d="M${n(x)} ${n(y)}v-${mast}" stroke="${theme.sub}" stroke-width="1.2"/>` +
      `<circle class="beacon" cx="${n(x)}" cy="${n(y - mast)}" r="${isBest ? 2.8 : 1.8}" fill="#ff5d73"/>`;
  }
  return `<g class="rise" style="animation-delay:${n(w * 0.028 + d * 0.02)}s">${out}</g>`;
}

function lot(day, w, d, theme) {
  const c = (x, y) => at(w + x, d + y);
  let out = shape([c(0.08, 0.08), c(0.92, 0.08), c(0.92, 0.92), c(0.08, 0.92)], theme.lot);
  const rand = random(day.date);
  if (rand() < 0.13) {
    const [x, y] = c(0.3 + rand() * 0.4, 0.3 + rand() * 0.4);
    out +=
      `<path d="M${n(x)} ${n(y)}v-3" stroke="${theme.groundEdge}" stroke-width="1.4"/>` +
      `<circle cx="${n(x)}" cy="${n(y - 5.5)}" r="3.2" fill="${theme.tree[rand() > 0.5 ? 1 : 0]}"/>`;
  }
  return out;
}

function sky(name, theme) {
  const rand = random(`sky-${USER}`);
  let out = `<rect width="${W}" height="${H}" rx="16" fill="url(#sky)"/>`;
  if (name === "dark") {
    for (let i = 0; i < 90; i++) {
      const twinkle = i % 6 === 0 ? ` class="tw t${i % 4}"` : "";
      out += `<circle cx="${n(rand() * W)}" cy="${n(rand() * H * 0.55)}" r="${n(0.4 + rand() * 0.9)}" fill="${theme.star}" opacity="${n(0.25 + rand() * 0.6)}"${twinkle}/>`;
    }
  } else {
    for (const [x, y, s] of [[470, 62, 1], [300, 120, 0.7], [800, 250, 0.85]]) {
      out +=
        `<g transform="translate(${x} ${y}) scale(${s})"><g class="drift" fill="#fff" opacity=".85">` +
        `<circle cx="0" cy="0" r="16"/><circle cx="20" cy="-8" r="21"/><circle cx="43" cy="1" r="15"/>` +
        `<rect x="0" y="0" width="43" height="16"/></g></g>`;
    }
  }
  out += `<circle cx="548" cy="64" r="44" fill="url(#halo)"/><circle cx="548" cy="64" r="20" fill="${theme.orb}"/>`;
  if (name === "dark") out += `<circle cx="557" cy="58" r="17" fill="${theme.sky[1]}" opacity=".92"/>`;
  return out;
}

function ground(weeks, theme) {
  const corners = (h) => [at(-0.5, -0.5, h), at(weeks + 0.5, -0.5, h), at(weeks + 0.5, 7.5, h), at(-0.5, 7.5, h)];
  const [a, b, c, dd] = corners(0);
  const [, b2, c2, d2] = corners(-12);
  return (
    shape([dd, c, c2, d2], theme.groundEdge) +
    shape([c, b, b2, c2], theme.groundEdge, ' opacity=".75"') +
    shape([a, b, c, dd], theme.ground)
  );
}

// The street in front of the city, with two cars driving on it.
function road(weeks, theme) {
  const line = (d) => [at(-0.5, d), at(weeks + 0.5, d)];
  const [s, e] = line(8.3);
  const route = `M${n(s[0])} ${n(s[1])}L${n(e[0])} ${n(e[1])}`;
  const back = `M${n(e[0])} ${n(e[1] + 5)}L${n(s[0])} ${n(s[1] + 5)}`;
  const car = (path, color, dur, begin) =>
    `<circle r="3" fill="${color}" opacity="0"><set attributeName="opacity" to="1" begin="${begin}s"/>` +
    `<animateMotion path="${path}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/></circle>`;
  return (
    shape([...line(7.75), ...line(9.15).reverse()], theme.groundEdge) +
    `<path d="M${n(s[0])} ${n(s[1] + 2.5)}L${n(e[0])} ${n(e[1] + 2.5)}" stroke="${theme.sub}" stroke-width=".8" stroke-dasharray="6 6" opacity=".7"/>` +
    car(route, "#ffd166", 13, 0) + car(back, "#ff5d73", 17, 2) + car(route, "#7be0f4", 19, 6)
  );
}

function months(days, offset, theme) {
  const names = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  let out = "";
  let last = -10;
  days.forEach((day, i) => {
    if (!day.date.endsWith("-01")) return;
    const week = Math.floor((i + offset) / 7);
    if (week - last < 3) return;
    last = week;
    const [x, y] = at(week, 10.6);
    out += `<text x="${n(x)}" y="${n(y)}" transform="rotate(22.6 ${n(x)} ${n(y)})" class="month">${names[+day.date.slice(5, 7) - 1]}</text>`;
  });
  return out;
}

function panels(s, theme) {
  const card = (x, y, value, label) =>
    `<g transform="translate(${x} ${y})"><rect width="132" height="58" rx="10" fill="${theme.panel}" stroke="${theme.border}"/>` +
    `<text x="14" y="30" class="value">${value}</text><text x="14" y="47" class="label">${label}</text></g>`;
  const date = new Date(`${s.best.date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short", day: "numeric", timeZone: "UTC",
  });
  return (
    `<text x="28" y="44" class="title">${USER}'s Contribution City</text>` +
    `<text x="28" y="66" class="label">${s.total.toLocaleString("en-US")} contributions in the last year · ${s.active} buildings</text>` +
    card(620, 28, s.current, "current streak (days)") +
    card(760, 28, s.longest, "longest streak (days)") +
    card(760, 96, s.best.count, `busiest day · ${date}`) +
    // legend
    theme.towers
      .map((c, i) => `<rect x="${28 + i * 22}" y="${H - 50}" width="14" height="14" rx="3" fill="${c[2]}"/>`)
      .join("") +
    `<text x="28" y="${H - 20}" class="label">taller and brighter = more commits</text>`
  );
}

function render(name, days, s) {
  const theme = THEMES[name];
  const offset = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const weeks = Math.ceil((days.length + offset) / 7);
  const max = Math.max(s.best.count, 1);

  let city = "";
  days.forEach((day, i) => {
    const w = Math.floor((i + offset) / 7);
    const d = (i + offset) % 7;
    city += day.count ? building(day, w, d, max, s.best, theme) : lot(day, w, d, theme);
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${USER}'s contributions as a 3D city: ${s.total} contributions in the last year">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${theme.sky[0]}"/><stop offset=".55" stop-color="${theme.sky[1]}"/><stop offset="1" stop-color="${theme.sky[2]}"/></linearGradient>
<radialGradient id="halo"><stop offset=".3" stop-color="${theme.glow}" stop-opacity=".55"/><stop offset="1" stop-color="${theme.glow}" stop-opacity="0"/></radialGradient>
</defs>
<style>
text{font-family:'Segoe UI',Ubuntu,Helvetica,Arial,sans-serif;fill:${theme.text}}
.title{font-size:24px;font-weight:700}
.value{font-size:22px;font-weight:700}
.label{font-size:11.5px;fill:${theme.sub}}
.month{font-size:10px;letter-spacing:1px;fill:${theme.sub}}
.rise{animation:rise .7s cubic-bezier(.2,.8,.3,1.2) both}
.tw{animation:twinkle 4s ease-in-out infinite}
.t1{animation-delay:-1s}.t2{animation-delay:-2s}.t3{animation-delay:-3s}
.beacon{animation:twinkle 1.4s ease-in-out infinite}
.drift{animation:drift 14s ease-in-out infinite alternate}
@keyframes rise{from{opacity:0;transform:translateY(26px)}to{opacity:1;transform:translateY(0)}}
@keyframes twinkle{50%{opacity:.15}}
@keyframes drift{to{transform:translateX(36px)}}
@media (prefers-reduced-motion:reduce){.rise,.tw,.beacon,.drift{animation:none}}
</style>
${sky(name, theme)}
${ground(weeks, theme)}
${road(weeks, theme)}
${city}
${months(days, offset, theme)}
${panels(s, theme)}
</svg>
`;
}

const days = TOKEN ? await fromApi() : await fromPublicPage();
if (!days.length) throw new Error("No contribution data found");
const summary = stats(days);

await mkdir("assets", { recursive: true });
for (const name of Object.keys(THEMES)) {
  await writeFile(`assets/city-${name}.svg`, render(name, days, summary));
}
console.log(`City built for ${USER}: ${summary.total} contributions, ${summary.active} active days`);
