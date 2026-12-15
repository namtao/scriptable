// Lịch thể thao cho Scriptable: bóng đá (Ngoại hạng Anh, C1, C2, La Liga, Serie A, Bundesliga, Ligue 1, World Cup) và LCK
// • Widget (thiết kế cho cỡ lớn, cỡ khác vẫn chạy): trận sắp tới của Ngoại hạng Anh, C1 hoặc LCK (Liên Minh Huyền Thoại).
//   Nút ‹ › đổi giải, nút ↻ làm mới ngay (iOS 17+); tự làm mới 6 tiếng một lần.
// • Chạy trong app: tab Lịch (theo tuần, ‹ › đổi tuần) và BXH cho từng giải;
//   chạm một đội để xem lịch sắp tới của đội ở mọi giải. LCK có tab Lịch (trận sắp tới và vừa xong), chưa có BXH.
// Dữ liệu: API công khai của ESPN và Liquipedia (LCK), không cần key. Giờ hiển thị theo giờ máy.

const LEAGUES = [
  { id: "eng.1", name: "Ngoại hạng Anh", short: "EPL" },
  { id: "uefa.champions", name: "Champions League", short: "C1" },
  { id: "uefa.europa", name: "Europa League", short: "C2" },
  { id: "esp.1", name: "La Liga", short: "Liga" },
  { id: "ita.1", name: "Serie A", short: "Serie A" },
  { id: "ger.1", name: "Bundesliga", short: "Bund." },
  { id: "fra.1", name: "Ligue 1", short: "Ligue 1" },
  { id: "fifa.world", name: "World Cup", short: "WC" },
]
const LCK = { id: "lck", name: "LCK", short: "LCK", lol: true }
const APP_LEAGUES = LEAGUES.concat(LCK)              // chip trong app: 8 giải bóng đá + LCK
const WIDGET_PAGES = [LEAGUES[0], LEAGUES[1], LCK]   // trang của widget (nút ‹ ›)
const WEB = "https://site.web.api.espn.com/apis/"
const BRIDGE = "https://scriptable-bridge.invalid/"
const LS_RE = new RegExp("[\\u2028\\u2029]", "g")
const C = { bg1: "#2B0A3D", bg2: "#0B0614", text: "#FFFFFF", sub: "#B9AECB", accent: "#00FF85", live: "#FF4D6D" }
const WD = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"]
const DAY = 864e5
const REFRESH_MS = 6 * 3600e3   // widget tự làm mới 6 tiếng một lần

const FM = FileManager.local()
const CACHE = FM.joinPath(FM.cacheDirectory(), "sports-schedule")
if (!FM.fileExists(CACHE)) FM.createDirectory(CACHE, true)
const SEL_PATH = FM.joinPath(FM.libraryDirectory(), "sports-schedule-select.json")

// ---------- ESPN ----------
async function getJSON(url) {
  const r = new Request(url)
  r.timeoutInterval = 20
  return r.loadJSON()
}
function fmt(d, pattern) { const f = new DateFormatter(); f.dateFormat = pattern; return f.string(d) }
function scoreOf(s) { return s == null ? "" : typeof s === "object" ? String(s.displayValue == null ? "" : s.displayValue) : String(s) }
function team(t, score) {
  t = t || {}
  return {
    id: String(t.id || ""), abbr: t.abbreviation || "",
    name: t.shortDisplayName || t.name || t.displayName || t.abbreviation || "?",
    logo: t.logo || (t.logos && t.logos[0] && t.logos[0].href) || "", score: scoreOf(score),
  }
}
// Chuẩn hoá 1 trận (dùng chung cho lịch giải và lịch đội)
function mkMatch(id, date, type, comps, league) {
  type = type || {}
  const h = comps.find(c => c.homeAway === "home") || comps[0] || {}
  const a = comps.find(c => c.homeAway === "away") || comps[1] || {}
  const off = /POSTPONED|CANCEL|SUSPENDED|ABANDONED/.test(type.name || "")
  return {
    id: String(id), t: Date.parse(date), state: off ? "off" : (type.state || "pre"), detail: type.shortDetail || "",
    league: league || "", home: team(h.team || h, h.score), away: team(a.team || a, a.score),
  }
}
const isOpen = m => m.state === "pre" || m.state === "in"
const byTime = (x, y) => x.t - y.t

// Trận của giải trong [from, to]. ESPN tính ngày theo giờ Mỹ nên xin dư 1 ngày mỗi đầu rồi lọc lại.
async function leagueMatches(lg, from, to) {
  const a = fmt(new Date(from.getTime() - DAY), "yyyyMMdd"), b = fmt(new Date(to.getTime() + DAY), "yyyyMMdd")
  const j = await getJSON(WEB + "personalized/v2/scoreboard/header?sport=soccer&league=" + lg + "&dates=" + a + "-" + b)
  const L = j && j.sports && j.sports[0] && j.sports[0].leagues && j.sports[0].leagues[0]
  return ((L && L.events) || [])
    .map(e => mkMatch(e.id, e.date, e.fullStatus && e.fullStatus.type, e.competitors || [], ""))
    .filter(m => m.t >= from.getTime() && m.t <= to.getTime())
    .sort(byTime)
}
// Widget: 2 ngày gần nhất + 2 tuần tới; giải đang nghỉ thì tìm tiếp tới 60 ngày
async function upcoming(lg) {
  const now = Date.now()
  let list = await leagueMatches(lg, new Date(now - 2 * DAY), new Date(now + 14 * DAY))
  if (!list.some(isOpen)) list = list.concat(await leagueMatches(lg, new Date(now + 14 * DAY + 1), new Date(now + 60 * DAY)))
  return list
}
async function table(lg) {
  const j = await getJSON(WEB + "v2/sports/soccer/" + lg + "/standings")
  const groups = (j.children || []).map(g => ({
    name: g.name || "",
    rows: ((g.standings && g.standings.entries) || []).map(en => {
      const s = {}
      for (const x of en.stats || []) s[x.name] = x.displayValue
      return {
        team: team(en.team), rank: +s.rank || 99, gp: s.gamesPlayed || "0", w: s.wins || "0", d: s.ties || "0", l: s.losses || "0",
        gd: s.pointDifferential || "0", pts: s.points || "0",
        note: en.note ? { color: en.note.color || "", text: en.note.description || "" } : null,
      }
    }).sort((x, y) => x.rank - y.rank),
  }))
  return { name: j.name || "", season: (j.season && j.season.displayName) || "", groups }
}
// Lịch sắp tới của 1 đội ở mọi giải
async function teamSchedule(id) {
  const j = await getJSON(WEB + "site/v2/sports/soccer/all/teams/" + id + "/schedule?fixture=true")
  const t = j.team || {}
  const matches = (j.events || []).map(e => {
    const c = (e.competitions && e.competitions[0]) || {}
    return mkMatch(e.id, e.date, c.status && c.status.type, c.competitors || [], (e.league && (e.league.shortName || e.league.name)) || "")
  }).sort(byTime)
  return { team: { id: String(id), name: t.displayName || "", logo: t.logo || "", summary: t.standingSummary || "" }, matches }
}

// ---------- LCK (Liquipedia) ----------
// Liquipedia cho tối đa 1 lần parse mỗi 30 giây: gộp trận sắp tới + trận đã xong vào 1 lần gọi,
// dùng lại kết quả trong 2 phút, lỗi mạng thì dùng bản đã lưu.
const LQ = "https://liquipedia.net"
const LCK_PATH = FM.joinPath(CACHE, "lck.json")
const LCK_TICKER = t => "{{#invoke:Lua|invoke|module=MatchTicker/Custom|fn=mainPage|type=" + t +
  "|limit=10|filterbuttons-liquipediatier=1|filterbuttons-region=Korea}}"
function lqText(h) {
  return (h || "").replace(/<[^>]*>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim()
}
function lqTeam(h) {
  const get = re => { const m = re.exec(h); return m ? lqText(m[1]) : "" }
  const imgs = [...h.matchAll(/team-template-image-icon([^"]*)"[\s\S]*?<img[^>]*src="([^"]+)"/g)]
  const img = imgs.find(x => /darkmode/.test(x[1])) || imgs[0]   // nền widget tối nên ưu tiên logo bản tối
  const name = get(/team-bracketname">([\s\S]*?)<\/div>/) || get(/team-name">([\s\S]*?)<\/div>/)
  return { id: "", abbr: get(/team-shortname">([\s\S]*?)<\/div>/) || name, name: name || "TBD",
    logo: img ? LQ + img[2] : "", score: get(/opponent-score">([\s\S]*?)<\/div>/) }
}
function lqMatches(html) {
  return html.split('<div class="match-ticker-card"').slice(1).map(c => {
    const t = Number((/data-match-timestamp="(\d+)"/.exec(c) || [])[1]) * 1000
    const tour = /match-ticker-card-tournament-name"><a[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(c)
    const ops = c.split(/class="match-ticker-card&#95;&#95;opponent(?:\s+winner)?"/).slice(1, 3)
    const done = /data-finished="finished"/.test(c)
    return {
      id: String(t) + (tour ? tour[1] : ""), t, state: done ? "post" : t <= Date.now() ? "in" : "pre",
      detail: done ? "Xong" : t <= Date.now() ? "LIVE" : "", league: tour ? lqText(tour[2]) : "",
      page: tour ? tour[1] : "", home: lqTeam(ops[0] || ""), away: lqTeam(ops[1] || ""),
    }
  }).filter(m => m.t && /^LCK/.test(m.page))
}
async function lckMatches() {
  let old = null
  try { old = JSON.parse(FM.readString(LCK_PATH)) } catch (e) {}
  if (old && Date.now() - old.at < 120e3) return old.list
  try {
    const r = new Request(LQ + "/leagueoflegends/api.php?action=parse&format=json&prop=text&contentmodel=wikitext&text=" +
      encodeURIComponent(LCK_TICKER("upcoming") + "\n" + LCK_TICKER("recent")))
    r.headers = { "User-Agent": "ScriptableSportsWidget/1.0", "Accept-Encoding": "gzip" }
    r.timeoutInterval = 20
    const j = await r.loadJSON()
    const html = j && j.parse && j.parse.text && j.parse.text["*"]
    if (!html) throw new Error((j && j.error && j.error.info) || "Liquipedia không trả dữ liệu")
    const seen = new Set()
    const list = lqMatches(html).filter(m => !seen.has(m.id) && seen.add(m.id)).sort(byTime)
    FM.writeString(LCK_PATH, JSON.stringify({ at: Date.now(), list }))
    return list
  } catch (e) {
    if (old) return old.list
    throw e
  }
}

// =====================================================================
//                               WIDGET
// =====================================================================
function logoUrl(u, px) {
  const host = "https://a.espncdn.com"
  return u.startsWith(host + "/i/") ? host + "/combiner/i?img=" + u.slice(host.length) + "&w=" + px + "&h=" + px : u
}
async function logo(u) {
  if (!u) return null
  const p = FM.joinPath(CACHE, u.replace(/[^a-z0-9]/gi, "_").slice(-80) + ".png")
  if (FM.fileExists(p)) return Image.fromFile(p)
  try {
    const r = new Request(logoUrl(u, 64)); r.timeoutInterval = 10
    const img = await r.loadImage()
    FM.writeImage(p, img)
    return img
  } catch (e) { return null }
}
function dayLabel(d) {
  const k = fmt(d, "yyyyMMdd")
  if (k === fmt(new Date(), "yyyyMMdd")) return "Hôm nay"
  if (k === fmt(new Date(Date.now() + DAY), "yyyyMMdd")) return "Ngày mai"
  return WD[d.getDay()] + " " + fmt(d, "dd/MM")
}
// Giữa mỗi trận: dòng trên (tỉ số hoặc giờ), dòng dưới (FT / phút / ngày)
function center(m) {
  const score = (m.home.score || "0") + " - " + (m.away.score || "0")
  if (m.state === "post") return { top: score, bot: m.detail || "FT" }
  if (m.state === "in") return { top: score, bot: m.detail, live: true }
  if (m.state === "off") return { top: "--:--", bot: "Hoãn" }
  const d = new Date(m.t)
  return { top: fmt(d, "HH:mm"), bot: dayLabel(d) }
}
// Bắt đầu từ trận chưa xong đầu tiên, thiếu thì lấy thêm trận đã xong phía trước
function pick(list, n) {
  if (list.length <= n) return list
  let i = list.findIndex(isOpen)
  if (i < 0) i = list.length
  const s = Math.max(0, Math.min(i, list.length - n))
  return list.slice(s, s + n)
}

// Giải đang xem của từng cỡ widget (đổi bằng nút ‹ ›; nút ↻ chỉ cần widget vẽ lại)
function readSel() { try { return JSON.parse(FM.readString(SEL_PATH)) || {} } catch (e) { return {} } }
function handleAction(id) {
  const m = /^fb-(next|prev)\|(.*)$/.exec(id || "")
  if (!m) return   // fb-refresh: không đổi gì, widget tự vẽ lại với dữ liệu mới
  const st = readSel()
  st[m[2]] = (st[m[2]] || 0) + (m[1] === "next" ? 1 : -1)
  FM.writeString(SEL_PATH, JSON.stringify(st))
}
function iosMajor() { try { return parseInt(Device.systemVersion(), 10) || 0 } catch (e) { return 0 } }

function navButton(stack, symbol, label, id, d) {
  const b = stack.addStack()
  b.size = new Size(d, d); b.cornerRadius = d / 2
  b.backgroundColor = new Color("#FFFFFF", 0.16)
  b.borderWidth = 1; b.borderColor = new Color("#FFFFFF", 0.35)
  b.centerAlignContent()
  const sf = SFSymbol.named(symbol); sf.applySemiboldWeight()
  const im = b.addImage(sf.image); im.imageSize = new Size(d * 0.45, d * 0.45); im.tintColor = Color.white()
  b.setAction(label, { id })
}
function centeredText(stack, txt, font, color) {
  const h = stack.addStack(); h.addSpacer()
  const t = h.addText(txt); t.font = font; t.textColor = new Color(color); t.lineLimit = 1; t.minimumScaleFactor = 0.7
  h.addSpacer()
}
function header(w, lg, sub, fam, nav) {
  const h = w.addStack()
  h.centerAlignContent()
  const d = fam === "small" ? 20 : 26
  if (nav) navButton(h, "chevron.left", "Giải trước", "fb-prev|" + fam, d)
  h.addSpacer(4)
  const mid = h.addStack(); mid.layoutVertically()
  centeredText(mid, fam === "small" ? lg.short : lg.name, Font.boldSystemFont(fam === "small" ? 13 : 16), C.text)
  centeredText(mid, sub, Font.mediumSystemFont(9), C.accent)
  h.addSpacer(4)
  if (nav) {
    navButton(h, "arrow.clockwise", "Làm mới", "fb-refresh|" + fam, d)
    h.addSpacer(4)
    navButton(h, "chevron.right", "Giải sau", "fb-next|" + fam, d)
  }
}
function teamCell(row, t, img, right, o) {
  const s = row.addStack()
  s.size = new Size(o.name + o.logo + 4, 0)
  s.centerAlignContent()
  const addImg = () => { if (img) { const i = s.addImage(img); i.imageSize = new Size(o.logo, o.logo) } }
  const addName = () => {
    const x = s.addText(o.abbr ? t.abbr || t.name : t.name)
    x.font = Font.semiboldSystemFont(o.font); x.textColor = new Color(C.text)
    x.lineLimit = 1; x.minimumScaleFactor = 0.7
    if (right) x.rightAlignText()
  }
  if (right) { s.addSpacer(); addName(); s.addSpacer(4); addImg() }
  else { addImg(); s.addSpacer(4); addName(); s.addSpacer() }
}
function matchRow(w, m, imgs, o) {
  const row = w.addStack()
  row.centerAlignContent()
  teamCell(row, m.home, imgs[m.home.logo], true, o)
  row.addSpacer()
  const c = center(m)
  const mid = row.addStack(); mid.layoutVertically(); mid.size = new Size(o.mid, 0)
  centeredText(mid, c.top, Font.boldMonospacedSystemFont(o.font + 1), c.live ? C.live : C.text)
  centeredText(mid, c.bot, Font.mediumSystemFont(9), c.live ? C.live : C.sub)
  row.addSpacer()
  teamCell(row, m.away, imgs[m.away.logo], false, o)
}

const LAYOUT = {
  small: { n: 3, logo: 14, name: 26, mid: 38, font: 12, abbr: true },
  medium: { n: 4, logo: 18, name: 92, mid: 66, font: 12 },
  large: { n: 8, logo: 20, name: 100, mid: 66, font: 13 },
  extraLarge: { n: 8, logo: 22, name: 220, mid: 80, font: 14 },
}

async function buildWidget(fam) {
  const sel = readSel()
  const n = WIDGET_PAGES.length
  const idx = (((sel[fam] || 0) % n) + n) % n
  const lg = WIDGET_PAGES[idx]
  const w = new ListWidget()
  let list = null, err = ""
  try { list = lg.lol ? await lckMatches() : await upcoming(lg.id) } catch (e) { err = e.message || String(e) }

  if (fam === "accessoryRectangular") {
    w.addAccessoryWidgetBackground = true
    const t = w.addText((lg.lol ? "🎮 " : "⚽ ") + lg.name); t.font = Font.boldSystemFont(12); t.lineLimit = 1
    if (err) w.addText("Lỗi tải lịch").font = Font.systemFont(11)
    for (const m of pick(list || [], 2)) {
      const c = center(m)
      const x = w.addText(m.home.abbr + " " + c.top + " " + m.away.abbr + "  " + c.bot)
      x.font = Font.systemFont(11); x.lineLimit = 1; x.minimumScaleFactor = 0.7
    }
    return w
  }

  const g = new LinearGradient()
  g.colors = [new Color(C.bg1), new Color(C.bg2)]; g.locations = [0, 1]
  w.backgroundGradient = g
  w.setPadding(12, 12, 12, 12)

  const o = LAYOUT[fam] || LAYOUT.large
  const shown = pick(list || [], o.n)
  header(w, lg, (idx + 1) + "/" + n + " · cập nhật " + fmt(new Date(), "HH:mm"), fam, iosMajor() >= 17)
  w.addSpacer()
  if (err || !shown.length) {
    centeredText(w, err ? "Không tải được lịch: " + err : lg.lol ? "Chưa có lịch LCK" : "Chưa có trận trong 60 ngày tới", Font.systemFont(12), err ? C.live : C.sub)
    w.addSpacer()
    return w
  }
  const urls = [...new Set(shown.flatMap(m => [m.home.logo, m.away.logo]).filter(Boolean))]
  const imgs = {}
  await Promise.all(urls.map(async u => { imgs[u] = await logo(u) }))
  shown.forEach((m, i) => {
    if (i) w.addSpacer()
    matchRow(w, m, imgs, o)
  })
  w.addSpacer()
  return w
}

// =====================================================================
//                         MÀN HÌNH TRONG APP
// =====================================================================
const PAGE_CSS = `
*{box-sizing:border-box}
html{background:#0B0614}
html,body{margin:0;color:#fff;font-family:-apple-system,system-ui;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
body{min-height:100vh;padding-bottom:calc(30px + env(safe-area-inset-bottom));background:linear-gradient(180deg,#2B0A3D,#0B0614 420px) fixed}
button{font:inherit;color:#fff;background:none;border:0;padding:0}
header{position:sticky;top:0;z-index:5;padding:calc(env(safe-area-inset-top) + 10px) 0 8px;background:rgba(24,8,36,.94);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);border-bottom:1px solid rgba(255,255,255,.08)}
.top{display:flex;align-items:center;justify-content:space-between;padding:0 16px 8px}
.ttl{font-size:24px;font-weight:700}
.icon{width:34px;height:34px;border-radius:50%;background:rgba(255,255,255,.12);font-size:18px}
.chips{display:flex;gap:8px;overflow-x:auto;padding:0 16px 10px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;padding:7px 13px;border-radius:999px;background:rgba(255,255,255,.1);font-size:14px;font-weight:600;color:#D8CCE8}
.chip.on{background:#00FF85;color:#14001A}
.seg{display:flex;margin:0 16px;background:rgba(255,255,255,.1);border-radius:10px;padding:3px}
.seg button{flex:1;padding:7px 0;border-radius:8px;font-size:14px;font-weight:600;color:#D8CCE8}
.seg button.on{background:rgba(255,255,255,.22);color:#fff}
.wk{display:flex;align-items:center;justify-content:space-between;padding:12px 16px 4px}
.wk button{width:36px;height:32px;border-radius:9px;background:rgba(255,255,255,.12);font-size:18px}
.wk span{font-size:14px;font-weight:600;color:#D8CCE8}
.day{padding:14px 16px 6px;font-size:13px;font-weight:700;color:#00FF85;text-transform:uppercase;letter-spacing:.3px}
.card{margin:0 12px;border-radius:14px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.08);overflow:hidden}
.m{display:flex;align-items:center;padding:10px 8px;border-top:1px solid rgba(255,255,255,.06)}
.m:first-child{border-top:0}
.lgn{font-size:11px;color:#B9AECB;padding:8px 12px 0}
.tm{flex:1;min-width:0;display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600}
.tm.h{justify-content:flex-end;text-align:right}
.tm img{width:24px;height:24px;object-fit:contain;flex:none}
.nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc{width:74px;flex:none;text-align:center;display:flex;flex-direction:column;gap:2px}
.sc b{font-size:15px;font-variant-numeric:tabular-nums}
.sc small{font-size:10px;color:#B9AECB}
.sc.live b,.sc.live small{color:#FF4D6D}
.sc.off b{font-size:12px;color:#B9AECB}
.msg{padding:40px 24px;text-align:center;color:#B9AECB;font-size:14px}
.msg.err{color:#FF8A9E}
table{width:100%;border-collapse:collapse;font-size:13px}
th{font-size:11px;color:#B9AECB;font-weight:600;padding:8px 4px;text-align:center}
td{padding:8px 4px;text-align:center;border-top:1px solid rgba(255,255,255,.06);font-variant-numeric:tabular-nums}
td.rk{width:30px;border-left:3px solid transparent;color:#D8CCE8}
td.tn{text-align:left}
td.tn div{display:flex;align-items:center;gap:7px;font-weight:600;max-width:42vw}
td.tn img{width:20px;height:20px;object-fit:contain;flex:none}
td.pt{font-weight:700}
th.tn{text-align:left}
.gname{padding:14px 16px 6px;font-size:13px;font-weight:700;color:#00FF85}
.legend{padding:10px 16px;font-size:12px;color:#B9AECB;line-height:1.8}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
#team{position:fixed;inset:0;z-index:10;overflow-y:auto;background:linear-gradient(180deg,#2B0A3D,#0B0614 420px);display:none;padding-bottom:calc(30px + env(safe-area-inset-bottom))}
.tbar{position:sticky;top:0;z-index:2;padding:calc(env(safe-area-inset-top) + 10px) 16px 10px;background:rgba(24,8,36,.94);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px)}
.back{padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.12);font-size:15px;font-weight:600}
.thead{display:flex;flex-direction:column;align-items:center;gap:6px;padding:16px}
.thead img{width:72px;height:72px;object-fit:contain}
.thead b{font-size:22px}
.thead span{font-size:13px;color:#B9AECB}
`

const PAGE_JS = `
var LG=INIT.leagues, BR=INIT.bridge, D=864e5;
var S={l:INIT.league||0, tab:"fix", w:0}, FIX={}, TBL={}, TEAM={}, AUTO={}, TOK=0;
var WD=["CN","T2","T3","T4","T5","T6","T7"], WDL=["Chủ Nhật","Thứ Hai","Thứ Ba","Thứ Tư","Thứ Năm","Thứ Sáu","Thứ Bảy"];
function $(i){return document.getElementById(i)}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return "&#"+c.charCodeAt(0)+";"})}
function pad(n){return (n<10?"0":"")+n}
function day0(t){var d=new Date(t);d.setHours(0,0,0,0);return d.getTime()}
function today(){return day0(Date.now())}
function hm(t){var d=new Date(t);return pad(d.getHours())+":"+pad(d.getMinutes())}
function dm(t){var d=new Date(t);return pad(d.getDate())+"/"+pad(d.getMonth()+1)}
function dayTitle(t){var k=day0(t),n=today();if(k===n)return "Hôm nay, "+dm(t);if(k===day0(n+D*1.5))return "Ngày mai, "+dm(t);return WDL[new Date(t).getDay()]+", "+dm(t)}
function logo(u){
  if(!/^https:[/][/][^"'<>\\s]+$/.test(u||"")) return "";
  var h="https://a.espncdn.com";
  return u.indexOf(h+"/i/")===0 ? h+"/combiner/i?img="+encodeURIComponent(u.slice(h.length))+"&w=80&h=80" : u;
}
function img(u){var s=logo(u);return s?'<img src="'+esc(s)+'" loading="lazy">':""}
function isOpen(m){return m.state==="pre"||m.state==="in"}

// ---- cầu nối sang Scriptable (gọi API ESPN) ----
var bq=[],bBusy=false,bSeq=0,bPend={};
function bPump(){
  if(bBusy||!bq.length) return; bBusy=true;
  var m=bq.shift();
  try{location.href=BR+"?m="+encodeURIComponent(JSON.stringify(m))}catch(e){}
  setTimeout(function(){bBusy=false;bPump()},150);
}
function call(m){return new Promise(function(res,rej){
  var id=++bSeq; m.id=id; bPend[id]={res:res,rej:rej}; bq.push(m); bPump();
  setTimeout(function(){if(bPend[id]){delete bPend[id];rej(new Error("Hết thời gian chờ"))}},30000);
})}
window.__br=function(id,r){var p=bPend[id];if(!p)return;delete bPend[id];if(r&&r.ok)p.res(r.data);else p.rej(new Error(r&&r.err||"Lỗi"))};

// ---- hiển thị trận ----
function stat(m){
  var sc=(m.home.score||"0")+" - "+(m.away.score||"0");
  if(m.state==="pre") return {a:hm(m.t),b:"",c:""};
  if(m.state==="in") return {a:sc,b:m.detail,c:"live"};
  if(m.state==="off") return {a:"Hoãn",b:"",c:"off"};
  return {a:sc,b:m.detail||"FT",c:""};
}
function side(t,cls){
  var nm='<span class="nm">'+esc(t.name)+'</span>';
  return '<div class="tm '+cls+'" data-team="'+esc(t.id)+'">'+(cls==="h"?nm+img(t.logo):img(t.logo)+nm)+'</div>';
}
function matchHtml(m,showLeague){
  var s=stat(m);
  return (showLeague&&m.league?'<div class="lgn">'+esc(m.league)+'</div>':"")+
    '<div class="m">'+side(m.home,"h")+'<div class="sc '+s.c+'"><b>'+esc(s.a)+'</b>'+(s.b?'<small>'+esc(s.b)+'</small>':"")+'</div>'+side(m.away,"a")+'</div>';
}
function byDay(list,showLeague){
  var out="",cur=null,buf="";
  list.forEach(function(m){
    var k=day0(m.t);
    if(k!==cur){ if(buf) out+='<div class="card">'+buf+'</div>'; buf=""; cur=k; out+='<div class="day">'+esc(dayTitle(m.t))+'</div>' }
    buf+=showLeague?'<div>'+matchHtml(m,true)+'</div>':matchHtml(m,false);
  });
  if(buf) out+='<div class="card">'+buf+'</div>';
  return out;
}
function msg(t,err){return '<div class="msg'+(err?" err":"")+'">'+esc(t)+'</div>'}

// ---- tab Lịch ----
function range(){var a=today()+S.w*7*D;return [a,a+7*D-1]}
// LCK: Liquipedia chỉ trả ~10 trận sắp tới + ~10 trận vừa xong nên không chia tuần
async function loadLck(){
  var tok=++TOK, main=$("main");
  if(!FIX.lck){
    main.innerHTML=msg("Đang tải…");
    try{FIX.lck=await call({t:"lck"})}catch(e){if(tok===TOK)main.innerHTML=msg("Không tải được: "+e.message,true);return}
    if(tok!==TOK) return;
  }
  main.innerHTML=FIX.lck.length?byDay(FIX.lck,false)+'<div class="legend">Nguồn: Liquipedia</div>':msg("Chưa có lịch LCK");
}
async function loadFix(){
  if(LG[S.l].lol) return loadLck();
  var tok=++TOK, lg=LG[S.l].id, r=range(), key=lg+"|"+r[0];
  var main=$("main");
  main.innerHTML='<div class="wk"><button id="wPrev">‹</button><span>'+dm(r[0])+' – '+dm(r[1])+'</span><button id="wNext">›</button></div><div id="fx"></div>';
  $("wPrev").onclick=function(){S.w--;loadFix()};
  $("wNext").onclick=function(){S.w++;loadFix()};
  var box=$("fx");
  if(!FIX[key]){
    box.innerHTML=msg("Đang tải…");
    try{FIX[key]=await call({t:"fix",lg:lg,from:r[0],to:r[1]})}catch(e){if(tok===TOK)box.innerHTML=msg("Không tải được: "+e.message,true);return}
    if(tok!==TOK) return;
  }
  var list=FIX[key];
  // Lần đầu mở giải mà tuần này không còn trận: nhảy tới tuần có trận gần nhất (tối đa 60 ngày)
  if(S.w===0&&!list.some(isOpen)&&!AUTO[lg]){
    AUTO[lg]=1;
    try{
      var nx=await call({t:"fix",lg:lg,from:r[1]+1,to:today()+60*D});
      if(tok!==TOK) return;
      var f=nx.filter(isOpen)[0];
      if(f){S.w=Math.floor((day0(f.t)-today())/(7*D));return loadFix()}
    }catch(e){}
  }
  box.innerHTML=list.length?byDay(list,false):msg("Không có trận trong tuần này");
}

// ---- tab BXH ----
async function loadTbl(){
  if(LG[S.l].lol){++TOK;$("main").innerHTML=msg("Chưa hỗ trợ bảng xếp hạng LCK");return}
  var tok=++TOK, lg=LG[S.l].id, main=$("main");
  if(!TBL[lg]){
    main.innerHTML=msg("Đang tải…");
    try{TBL[lg]=await call({t:"tbl",lg:lg})}catch(e){if(tok===TOK)main.innerHTML=msg("Không tải được: "+e.message,true);return}
    if(tok!==TOK) return;
  }
  var d=TBL[lg], notes={}, html="";
  d.groups.forEach(function(g){
    if(d.groups.length>1) html+='<div class="gname">'+esc(g.name)+'</div>';
    html+='<div class="card" style="margin-top:'+(d.groups.length>1?0:12)+'px"><table><tr><th>#</th><th class="tn">Đội</th><th>Tr</th><th>T</th><th>H</th><th>B</th><th>HS</th><th>Đ</th></tr>';
    g.rows.forEach(function(x){
      var col=x.note&&/^#[0-9a-f]{3,8}$/i.test(x.note.color)?x.note.color:"";
      if(col&&x.note.text) notes[col+"|"+x.note.text]=1;
      html+='<tr data-team="'+esc(x.team.id)+'"><td class="rk"'+(col?' style="border-left-color:'+col+'"':"")+'>'+esc(x.rank===99?"":x.rank)+'</td>'+
        '<td class="tn"><div>'+img(x.team.logo)+'<span class="nm">'+esc(x.team.name)+'</span></div></td>'+
        '<td>'+esc(x.gp)+'</td><td>'+esc(x.w)+'</td><td>'+esc(x.d)+'</td><td>'+esc(x.l)+'</td><td>'+esc(x.gd)+'</td><td class="pt">'+esc(x.pts)+'</td></tr>';
    });
    html+='</table></div>';
  });
  var lg2=Object.keys(notes);
  if(lg2.length) html+='<div class="legend">'+lg2.map(function(k){var p=k.split("|");return '<div><i style="background:'+p[0]+'"></i>'+esc(p.slice(1).join("|"))+'</div>'}).join("")+'</div>';
  if(d.season) html+='<div class="legend">'+esc(d.name+" · "+d.season)+'</div>';
  main.innerHTML=d.groups.length?html:msg("Chưa có bảng xếp hạng");
}

// ---- lịch của 1 đội ----
async function openTeam(id){
  if(!/^[0-9]+$/.test(id)) return;
  var box=$("team"), body=$("tbody");
  box.style.display="block"; box.scrollTop=0;
  if(!TEAM[id]){
    body.innerHTML=msg("Đang tải…");
    try{TEAM[id]=await call({t:"team",team:id})}catch(e){body.innerHTML=msg("Không tải được: "+e.message,true);return}
  }
  var d=TEAM[id];
  body.innerHTML='<div class="thead">'+img(d.team.logo)+'<b>'+esc(d.team.name)+'</b>'+(d.team.summary?'<span>'+esc(d.team.summary)+'</span>':"")+'</div>'+
    (d.matches.length?byDay(d.matches,true):msg("Chưa có lịch thi đấu sắp tới"));
}

function render(){
  $("chips").innerHTML=LG.map(function(l,i){return '<button class="chip'+(i===S.l?" on":"")+'" data-l="'+i+'">'+esc(l.name)+'</button>'}).join("");
  $("tFix").className=S.tab==="fix"?"on":""; $("tTbl").className=S.tab==="tbl"?"on":"";
  if(S.tab==="fix") loadFix(); else loadTbl();
}
document.addEventListener("click",function(e){
  var t=e.target.closest("[data-team]"); if(t){openTeam(t.getAttribute("data-team"));return}
  var c=e.target.closest("[data-l]"); if(c){S.l=+c.getAttribute("data-l");S.w=0;render();c.scrollIntoView({inline:"center",block:"nearest"});return}
});
$("tFix").onclick=function(){S.tab="fix";render()};
$("tTbl").onclick=function(){S.tab="tbl";render()};
$("reload").onclick=function(){FIX={};TBL={};TEAM={};render()};
$("back").onclick=function(){$("team").style.display="none"};
render();
var chip=document.querySelector(".chip.on"); if(chip) chip.scrollIntoView({inline:"center",block:"nearest"});
if(INIT.team) openTeam(INIT.team);
`

function pageHTML(init) {
  const data = JSON.stringify(init).replace(/</g, "\\u003c").replace(LS_RE, " ")
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<style>${PAGE_CSS}</style></head><body>
<header>
  <div class="top"><div class="ttl">🏆 Lịch thi đấu</div><button id="reload" class="icon">↻</button></div>
  <div class="chips" id="chips"></div>
  <div class="seg"><button id="tFix">Lịch thi đấu</button><button id="tTbl">Bảng xếp hạng</button></div>
</header>
<div id="main"></div>
<div id="team"><div class="tbar"><button id="back" class="back">‹ Quay lại</button></div><div id="tbody"></div></div>
<script>var INIT = ${data};
${PAGE_JS}</script></body></html>`
}

// Yêu cầu từ trang web gửi sang (chỉ cho phép giải trong danh sách và id đội là số)
async function handle(m) {
  const okLg = LEAGUES.some(l => l.id === m.lg)
  if (m.t === "fix" && okLg && isFinite(m.from) && isFinite(m.to)) return leagueMatches(m.lg, new Date(+m.from), new Date(+m.to))
  if (m.t === "tbl" && okLg) return table(m.lg)
  if (m.t === "lck") return lckMatches()
  if (m.t === "team" && /^\d+$/.test(String(m.team))) return teamSchedule(String(m.team))
  throw new Error("Yêu cầu không hợp lệ")
}

async function runApp() {
  const q = args.queryParameters || {}
  const li = Math.max(0, APP_LEAGUES.findIndex(l => l.id === q.league))
  const wv = new WebView()
  const reply = (id, obj) => {
    const js = "window.__br(" + (Number(id) | 0) + "," + JSON.stringify(obj).replace(LS_RE, " ") + ")"
    wv.evaluateJavaScript(js).catch(() => {})
  }
  wv.shouldAllowRequest = req => {
    const u = String(req.url || "")
    if (!u.startsWith(BRIDGE)) return true
    const i = u.indexOf("?m=")
    if (i < 0) return false
    let m
    try { m = JSON.parse(decodeURIComponent(u.slice(i + 3))) } catch (e) { return false }
    handle(m).then(d => reply(m.id, { ok: true, data: d }), e => reply(m.id, { ok: false, err: e.message || String(e) }))
    return false
  }
  await wv.loadHTML(pageHTML({ leagues: APP_LEAGUES, league: li, team: /^\d+$/.test(q.team || "") ? q.team : "", bridge: BRIDGE }))
  await wv.present(true)
}

// =====================================================================
const ACTION = args.widgetAction && args.widgetAction.id
if (ACTION) handleAction(ACTION)                 // bấm nút ‹ › ↻: lưu giải mới, widget tự vẽ lại
else if (config.runsInWidget || config.runsInAccessoryWidget) {
  const w = await buildWidget(config.widgetFamily || "large")
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MS)
  Script.setWidget(w)
}
else await runApp()
Script.complete()
