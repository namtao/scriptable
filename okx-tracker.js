// OKX Tracker cho Scriptable
// • Chạy trong app: danh sách coin live (WebSocket OKX), mỗi dòng có biểu đồ 24h,
//   thêm / xoá / sắp xếp coin; chạm 1 dòng để xem biểu đồ nến (15m, 1H, 4H, 1D), vuốt trái phải để đổi coin.
// • Chạy làm widget: có biểu đồ, hợp mọi cỡ (nhỏ, vừa, lớn, màn hình khoá).
//   Tham số widget (tuỳ chọn): "COIN;PHÚT", ví dụ "BTC;5", "SOL", ";10".
// Giá là hợp đồng vĩnh cửu COIN-USDT-SWAP trên OKX, hiển thị theo USD.

const DEFAULT_COINS = ["BTC", "ETH", "TIA", "XAU", "UNI", "HYPE", "SUI"]
const OLD_DEFAULT = "BTC,ETH,SOL,OKB"   // danh sách mặc định của bản đầu
const ICON_ALIAS = { XAU: "XAUT" }       // logo vàng lấy theo Tether Gold
const DEFAULT_MIN = 15           // phút giữa 2 lần widget tự làm mới (bấm ↻ để làm mới ngay)
const MAX_COINS = 30
const BRIDGE = "https://scriptable-bridge.invalid/"
const LS_RE = new RegExp("[\\u2028\\u2029]", "g")
const C = { bg1: "#282E3E", bg2: "#0E1016", text: "#FFFFFF", sub: "#A1A6B4", spot: "#D5D8E0", up: "#4CD995", down: "#FF6B61" }
const ERR_NO_SWAP = "Không có SWAP trên OKX"

// ---------- Lưu danh sách coin (iCloud nếu có, không thì máy) ----------
let SFM, SFM_ICLOUD = false
try { SFM = FileManager.iCloud(); SFM.documentsDirectory(); SFM_ICLOUD = true } catch (e) { SFM = FileManager.local() }
const LIST_PATH = SFM.joinPath(SFM.documentsDirectory(), "okx-tracker-coins.json")

function cleanList(a) {
  const out = []
  for (const x of a || []) {
    const s = String(x).toUpperCase().replace(/[^A-Z0-9]/g, "")
    if (s && s.length <= 15 && !out.includes(s)) out.push(s)
    if (out.length >= MAX_COINS) break
  }
  return out
}
async function loadCoins() {
  try {
    if (SFM.fileExists(LIST_PATH)) {
      if (SFM_ICLOUD) await SFM.downloadFileFromiCloud(LIST_PATH)
      const a = JSON.parse(SFM.readString(LIST_PATH))
      if (Array.isArray(a)) {
        const l = cleanList(a)
        return l.join(",") === OLD_DEFAULT ? DEFAULT_COINS.slice() : l
      }
    }
  } catch (e) {}
  return DEFAULT_COINS.slice()
}
function saveCoins(list) {
  try { SFM.writeString(LIST_PATH, JSON.stringify(cleanList(list))) } catch (e) {}
}

// ---------- Logo từ CoinGecko (có cache) ----------
const LFM = FileManager.local()
const CACHE = LFM.joinPath(LFM.cacheDirectory(), "okx-tracker")
if (!LFM.fileExists(CACHE)) LFM.createDirectory(CACHE, true)
const ICON_MAP = LFM.joinPath(CACHE, "icon-urls.json")

function readIconMap() {
  try { return JSON.parse(LFM.readString(ICON_MAP)) || {} } catch (e) { return {} }
}
async function iconUrls(list) {
  const map = readIconMap()
  let changed = false
  await Promise.all(list.filter(s => !map[s]).map(async s => {
    try {
      const q = ICON_ALIAS[s] || s
      const r = new Request("https://api.coingecko.com/api/v3/search?query=" + encodeURIComponent(q))
      r.timeoutInterval = 8
      const j = await r.loadJSON()
      const c = (j.coins || []).find(x => String(x.symbol).toUpperCase() === q)
      map[s] = (c && c.large) || "-"; changed = true   // "-" = không có logo, khỏi hỏi lại mỗi lần
    } catch (e) {}
  }))
  if (changed) LFM.writeString(ICON_MAP, JSON.stringify(map))
  const out = {}
  for (const s of list) out[s] = map[s] && map[s] !== "-" ? map[s] : ""
  return out
}
async function iconImage(sym, url) {
  const p = LFM.joinPath(CACHE, "icon-" + sym + ".png")
  if (LFM.fileExists(p)) return Image.fromFile(p)
  if (url === undefined) url = (await iconUrls([sym]))[sym]
  if (!url) return null
  try {
    const r = new Request(url); r.timeoutInterval = 8
    const img = await r.loadImage()
    LFM.writeImage(p, img)
    return img
  } catch (e) { return null }
}

// ---------- OKX REST ----------
async function okx(path) {
  const r = new Request("https://www.okx.com" + path)
  r.timeoutInterval = 8
  const j = await r.loadJSON()
  if (!j || j.code !== "0") {
    const e = new Error((j && j.msg) || "OKX lỗi"); e.code = j && j.code; throw e
  }
  return j.data
}
async function ticker(inst) {
  const d = await okx("/api/v5/market/ticker?instId=" + inst)
  if (!d.length) { const e = new Error("no data"); e.code = "51001"; throw e }
  return d[0]
}
async function candles(inst, bar, limit) {
  const d = await okx("/api/v5/market/candles?instId=" + inst + "&bar=" + bar + "&limit=" + limit)
  if (!d.length) { const e = new Error("no data"); e.code = "51001"; throw e }
  return d.reverse().map(k => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }))
}

// ---------- Định dạng ----------
function dg(n) { n = Math.abs(n); return n >= 1000 ? 1 : n >= 1 ? 2 : n >= 0.01 ? 4 : n >= 0.0001 ? 6 : 8 }
function fmtP(n) {
  if (!isFinite(n)) return "--"
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: dg(n), maximumFractionDigits: dg(n) })
}
function compact(n) {
  if (!isFinite(n)) return "--"
  if (n >= 1e6) return (n / 1e6).toFixed(2) + "M"
  if (n >= 1e4) return (n / 1e3).toFixed(1) + "K"
  if (n >= 100) return n.toFixed(0)
  if (n >= 1) return n.toFixed(2)
  return n.toPrecision(3)
}
function pctS(n) { return isFinite(n) ? (n >= 0 ? "+" : "") + n.toFixed(2) + "%" : "" }
function hhmm(d) { const f = new DateFormatter(); f.dateFormat = "HH:mm"; return f.string(d || new Date()) }

// =====================================================================
//                               WIDGET
// =====================================================================
function parseParam(p) {
  let coin = null, min = DEFAULT_MIN
  const auto = /(^|;)\s*auto\s*(;|$)/i.test(String(p || ""))
  if (p) {
    const parts = String(p).split(";").map(s => s.trim())
    if (parts.length === 1 && /^\d+$/.test(parts[0])) min = +parts[0]
    else {
      if (parts[0] && parts[0].toUpperCase() !== "AUTO") coin = cleanList([parts[0]])[0] || null
      if (parts[1] && +parts[1] > 0) min = +parts[1]
    }
  }
  return { coin, min, auto }
}

async function coinData(sym, withSpot) {
  const inst = sym + "-USDT-SWAP"
  const d = { sym }
  try {
    // 1 request/coin: 96 nến 15m = 24h; nến cuối đang chạy nên close = giá hiện tại
    const k = await candles(inst, "15m", 96)
    // % tính từ 00:00 UTC (7h sáng giờ VN), giống OKX khi chọn "UTC+0"
    const day0 = Math.floor(Date.now() / 86400000) * 86400000
    const c0 = k.find(x => x.t === day0)
    d.price = k[k.length - 1].c; d.open = c0 ? c0.o : k[0].o
    d.high = Math.max(...k.map(x => x.h)); d.low = Math.min(...k.map(x => x.l))
    d.chg = (d.price - d.open) / d.open * 100
    d.series = k.map(x => x.c)
  } catch (e) {
    d.err = e.code === "51001" ? ERR_NO_SWAP : "Lỗi mạng"
    return d
  }
  if (withSpot) {
    try {
      const s = await ticker(sym + "-USDT")
      const so = +s.sodUtc0 || +s.open24h
      d.spot = +s.last; d.spotChg = (d.spot - so) / so * 100
    } catch (e) {}
  }
  return d
}

function sparkImage(vals, w, h, opt) {
  opt = opt || {}
  const ctx = new DrawContext()
  ctx.size = new Size(w, h); ctx.opaque = false; ctx.respectScreenScale = true
  if (!vals || vals.length < 2) return ctx.getImage()
  let mn = Math.min(...vals), mx = Math.max(...vals)
  if (mx === mn) { mx += mx * 0.001 || 1; mn -= mn * 0.001 || 1 }
  const pad = 3, n = vals.length
  const X = i => i * (w - pad * 2) / (n - 1) + pad
  const Y = v => pad + (h - pad * 2) * (1 - (v - mn) / (mx - mn))
  const up = vals[n - 1] >= vals[0]
  const col = opt.color || new Color(up ? C.up : C.down)
  if (!opt.noFill) {
    const a = new Path()
    a.move(new Point(X(0), h))
    vals.forEach((v, i) => a.addLine(new Point(X(i), Y(v))))
    a.addLine(new Point(X(n - 1), h)); a.closeSubpath()
    ctx.addPath(a); ctx.setFillColor(new Color(col.hex, 0.16)); ctx.fillPath()
    // đường giá mở cửa (đầu chuỗi)
    const b = new Path(); b.move(new Point(pad, Y(vals[0]))); b.addLine(new Point(w - pad, Y(vals[0])))
    ctx.addPath(b); ctx.setStrokeColor(new Color("#FFFFFF", 0.15)); ctx.setLineWidth(1); ctx.strokePath()
  }
  const l = new Path()
  vals.forEach((v, i) => i ? l.addLine(new Point(X(i), Y(v))) : l.move(new Point(X(i), Y(v))))
  ctx.addPath(l); ctx.setStrokeColor(col); ctx.setLineWidth(opt.lw || 1.6); ctx.strokePath()
  ctx.setFillColor(col)
  ctx.fillEllipse(new Rect(X(n - 1) - 2.5, Y(vals[n - 1]) - 2.5, 5, 5))
  return ctx.getImage()
}

function font(size, weight) {
  const f = { light: Font.lightSystemFont, medium: Font.mediumSystemFont, semibold: Font.semiboldSystemFont, bold: Font.boldSystemFont }[weight]
  return (f || Font.systemFont)(size)
}
function addT(stack, s, size, color, weight) {
  const t = stack.addText(String(s))
  t.font = font(size, weight)
  if (color) t.textColor = color instanceof Color ? color : new Color(color)
  t.lineLimit = 1; t.minimumScaleFactor = 0.5
  return t
}
function addR(stack, s, size, color, weight) {   // chữ canh phải
  const h = stack.addStack(); h.addSpacer()
  return addT(h, s, size, color, weight)
}
function addImg(stack, img, w, h, radius) {
  const i = stack.addImage(img); i.imageSize = new Size(w, h)
  if (radius) i.cornerRadius = radius
  return i
}
function chgColor(n) { return n >= 0 ? C.up : C.down }
// Nền kiểu kính (giả lập): iOS không cho widget trong suốt thật ở chế độ thường,
// nên vẽ một tấm kính tối có đốm màu mờ, vệt sáng chéo và viền sáng.
// Ở chế độ Clear / Tinted của iOS 26, hệ thống tự thay bằng kính thật.
function glassBg(chg) {
  const fam = config.widgetFamily || "medium"
  const [W, H] = { small: [170, 170], medium: [364, 170], large: [364, 382], extraLarge: [715, 338] }[fam] || [364, 170]
  const ctx = new DrawContext()
  ctx.size = new Size(W, H); ctx.opaque = true; ctx.respectScreenScale = true
  // nền chuyển màu dọc
  const top = [40, 46, 62], bot = [14, 16, 22], N = 40
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), c = top.map((v, k) => Math.round(v + (bot[k] - v) * t))
    ctx.setFillColor(new Color("#" + c.map(v => v.toString(16).padStart(2, "0")).join("")))
    ctx.fillRect(new Rect(0, H * i / N, W, H / N + 1))
  }
  // đốm màu mờ (chồng nhiều vòng trong suốt để giả hiệu ứng blur)
  const blob = (cx, cy, r, hex, a) => {
    for (let k = 0; k < 14; k++) {
      const rr = r * (1 - k / 14)
      ctx.setFillColor(new Color(hex, a)); ctx.fillEllipse(new Rect(cx - rr, cy - rr, rr * 2, rr * 2))
    }
  }
  blob(W * 0.05, H * 0.05, Math.max(W, H) * 0.45, "#4078FF", 0.035)
  blob(W * 0.95, H * 0.95, Math.max(W, H) * 0.45, "#A855F7", 0.03)
  if (isFinite(chg)) blob(W * 0.9, H * 0.1, Math.min(W, H) * 0.5, chg >= 0 ? "#4CD995" : "#FF6B61", 0.022)
  // vệt sáng chéo
  const sh = new Path()
  sh.move(new Point(0, H * 0.55)); sh.addLine(new Point(W * 0.55, 0)); sh.addLine(new Point(W * 0.8, 0)); sh.addLine(new Point(0, H * 0.95))
  sh.closeSubpath(); ctx.addPath(sh); ctx.setFillColor(new Color("#FFFFFF", 0.045)); ctx.fillPath()
  // viền kính: sáng ở mép trên, mờ quanh viền
  const rr = new Path(); rr.addRoundedRect(new Rect(1, 1, W - 2, H - 2), 22, 22)
  ctx.addPath(rr); ctx.setStrokeColor(new Color("#FFFFFF", 0.16)); ctx.setLineWidth(1.5); ctx.strokePath()
  const hl = new Path(); hl.move(new Point(24, 1.5)); hl.addLine(new Point(W - 24, 1.5))
  ctx.addPath(hl); ctx.setStrokeColor(new Color("#FFFFFF", 0.35)); ctx.setLineWidth(1); ctx.strokePath()
  return ctx.getImage()
}
function base(chg) {
  const w = new ListWidget()
  const g = new LinearGradient()   // dự phòng nếu iOS bỏ ảnh nền
  g.colors = [new Color(C.bg1), new Color(C.bg2)]; g.locations = [0, 1]
  w.backgroundGradient = g
  try { w.backgroundImage = glassBg(chg) } catch (e) {}
  w.setPadding(12, 14, 12, 14)
  return w
}
function logo(stack, img, size) {
  if (img) return addImg(stack, img, size, size, size / 2)
  const s = stack.addStack(); s.size = new Size(size, size); s.cornerRadius = size / 2
  s.backgroundColor = new Color("#FFFFFF", 0.14); s.borderWidth = 1; s.borderColor = new Color("#FFFFFF", 0.3)
  return s
}

// Nút ‹ › đổi coin (iOS 17+, giống script nhắc uống nước)
let NAV = null   // { key, tag } khi widget có nút đổi coin
function navButton(stack, symbol, label, id, d, accessory) {
  const b = stack.addStack()
  b.size = new Size(d, d); b.cornerRadius = d / 2
  b.backgroundColor = new Color("#FFFFFF", accessory ? 0.25 : 0.16)
  if (!accessory) { b.borderWidth = 1; b.borderColor = new Color("#FFFFFF", 0.35) }
  b.centerAlignContent()
  const sf = SFSymbol.named(symbol); sf.applySemiboldWeight()
  const im = b.addImage(sf.image); im.imageSize = new Size(d * 0.45, d * 0.45); im.tintColor = Color.white()
  b.setAction(label, { id })
  return b
}
let RKEY = null   // có giá trị khi máy hỗ trợ nút (iOS 17+)
function refreshButton(stack, d, accessory) {
  if (!RKEY) return null
  return navButton(stack, "arrow.clockwise", "Làm mới giá", "okx-refresh|" + RKEY, d, accessory)
}
function hhmmss() { const f = new DateFormatter(); f.dateFormat = "HH:mm:ss"; return f.string(new Date()) }
// Hàng nút: ‹  giờ cập nhật / thứ tự  ›   (nút ↻ nằm góc phải trên)
function navRow(stack, d) {
  const r = stack.addStack(); r.layoutHorizontally(); r.centerAlignContent()
  navButton(r, "chevron.left", "Coin trước", "okx-prev|" + NAV.key, d)
  r.addSpacer()
  const m = r.addStack(); m.layoutVertically()
  const t1 = addT(m, hhmmss(), 10, C.sub); t1.centerAlignText()
  if (NAV.tag) { const t2 = addT(m, NAV.tag.replace(" · ", ""), 9, C.sub); t2.centerAlignText() }
  r.addSpacer()
  navButton(r, "chevron.right", "Coin sau", "okx-next|" + NAV.key, d)
  return r
}

async function wSmall(sym) {
  const [d, ic] = await Promise.all([coinData(sym, false), iconImage(sym)])
  const w = base(d.chg)
  if (NAV) {
    w.setPadding(12, 12, 10, 12)
    const top = w.addStack(); top.layoutHorizontally(); top.centerAlignContent()
    logo(top, ic, 22); top.addSpacer(6)
    addT(top, sym, 17, C.text, "medium"); top.addSpacer()
    refreshButton(top, 22)
    w.addSpacer()
    if (d.err) addT(w, d.err, 12, C.down)
    else {
      addT(w, fmtP(d.price), 22, C.text, "light")
      addT(w, pctS(d.chg), 12, chgColor(d.chg), "medium")
      w.addSpacer(2)
      addImg(w, sparkImage(d.series, 134, 24), 134, 24)
    }
    w.addSpacer()
    navRow(w, 22)
    return w
  }
  const top = w.addStack(); top.layoutHorizontally(); top.topAlignContent()
  const l = top.addStack(); l.layoutVertically()
  const nm = l.addStack(); nm.layoutHorizontally(); nm.centerAlignContent()
  logo(nm, ic, 20); nm.addSpacer(6)
  addT(nm, sym, 17, C.text, "medium")
  addT(l, "OKX · " + (RKEY ? hhmmss() : hhmm()) + PAGE_TAG, 11, C.sub)
  top.addSpacer()
  if (RKEY) refreshButton(top, 22)
  w.addSpacer()
  if (d.err) { addT(w, d.err, 12, C.down); w.addSpacer(); return w }
  addT(w, fmtP(d.price), 26, C.text, "light")
  addT(w, pctS(d.chg), 13, chgColor(d.chg), "medium")
  w.addSpacer(4)
  addImg(w, sparkImage(d.series, 130, 30), 130, 30)
  return w
}

async function wMediumOne(sym) {
  const [d, ic] = await Promise.all([coinData(sym, true), iconImage(sym)])
  const w = base(d.chg)
  const row = w.addStack(); row.layoutHorizontally()
  const l = row.addStack(); l.layoutVertically(); l.size = new Size(128, 0)
  const h = l.addStack(); h.layoutHorizontally(); h.centerAlignContent()
  logo(h, ic, 22); h.addSpacer(6); addT(h, sym, 17, C.text, "medium")
  addT(l, "OKX Perp · " + (RKEY ? hhmmss() : hhmm()), 11, C.sub)
  l.addSpacer()
  if (d.err) addT(l, d.err, 12, C.down)
  else {
    if (isFinite(d.spot)) {
      const sp = l.addStack(); sp.layoutHorizontally()
      addT(sp, "Spot " + fmtP(d.spot) + " ", 11, C.spot)
      addT(sp, pctS(d.spotChg), 11, chgColor(d.spotChg))
    }
    addT(l, fmtP(d.price), 24, C.text, "light")
    addT(l, pctS(d.chg), 13, chgColor(d.chg), "medium")
    addT(l, "H " + compact(d.high) + "  L " + compact(d.low), 10, C.sub)
  }
  row.addSpacer(10)
  const r = row.addStack(); r.layoutVertically()
  if (RKEY) {   // nút ↻ ở góc phải trên
    const tr = r.addStack(); tr.layoutHorizontally(); tr.addSpacer(); refreshButton(tr, 22)
    r.addSpacer(4)
  }
  r.addSpacer()
  const ch = 104 - (NAV ? 16 : 0) - (RKEY ? 26 : 0)
  if (!d.err) addImg(r, sparkImage(d.series, 150, ch, { lw: 2 }), 150, ch)
  else r.addSpacer()
  if (NAV) { r.addSpacer(6); navRow(r, 24) }
  else addR(r, "24h", 9, C.sub)
  return w
}

function listHeader(w, title) {
  const h = w.addStack(); h.layoutHorizontally(); h.centerAlignContent()
  addT(h, title, 12, C.text, "semibold"); h.addSpacer(); addT(h, RKEY ? hhmmss() : hhmm(), 11, C.sub)
  if (RKEY) { h.addSpacer(6); refreshButton(h, 22) }   // góc phải trên
}
function coinRow(w, d, ic, sparkW) {
  const r = w.addStack(); r.layoutHorizontally(); r.centerAlignContent()
  r.url = openUrl(d.sym)
  logo(r, ic, 22); r.addSpacer(8)
  const n = r.addStack(); n.size = new Size(52, 0); n.layoutVertically()
  addT(n, d.sym, 13, C.text, "semibold")
  r.addSpacer(4)
  if (d.err) { r.addSpacer(); addT(r, d.err, 11, C.down); return }
  addImg(r, sparkImage(d.series, sparkW, 24, { noFill: true, lw: 1.4 }), sparkW, 24)
  r.addSpacer()
  const p = r.addStack(); p.layoutVertically(); p.size = new Size(86, 0)
  addR(p, fmtP(d.price), 13, C.text, "medium")
  addR(p, pctS(d.chg), 11, chgColor(d.chg))
}

async function wMediumList(syms) {
  const icons = await iconUrls(syms)
  const data = await Promise.all(syms.map(s => coinData(s, false)))
  const imgs = await Promise.all(syms.map(s => iconImage(s, icons[s])))
  const w = base(data[0].chg)
  listHeader(w, "OKX Futures")
  w.addSpacer()
  data.forEach((d, i) => { coinRow(w, d, imgs[i], 96); w.addSpacer() })
  return w
}

async function wLarge(main, others) {
  const syms = [main, ...others]
  const icons = await iconUrls(syms)
  const data = await Promise.all(syms.map((s, i) => coinData(s, i === 0)))
  const imgs = await Promise.all(syms.map(s => iconImage(s, icons[s])))
  const d = data[0]
  const w = base(d.chg)
  listHeader(w, "OKX Futures")
  w.addSpacer(8)
  const h = w.addStack(); h.layoutHorizontally(); h.centerAlignContent()
  h.url = openUrl(main)
  logo(h, imgs[0], 30); h.addSpacer(8)
  const nm = h.addStack(); nm.layoutVertically()
  addT(nm, main, 18, C.text, "medium")
  addT(nm, d.err ? d.err : (isFinite(d.spot) ? "Spot " + fmtP(d.spot) : "Perp"), 11, d.err ? C.down : C.sub)
  h.addSpacer()
  if (!d.err) {
    const pr = h.addStack(); pr.layoutVertically()
    addR(pr, fmtP(d.price), 24, C.text, "light")
    addR(pr, pctS(d.chg) + "  H " + compact(d.high) + " L " + compact(d.low), 11, chgColor(d.chg))
    w.addSpacer(6)
    addImg(w, sparkImage(d.series, 306, NAV ? 80 : 92, { lw: 2 }), 306, NAV ? 80 : 92)
  }
  if (NAV) { w.addSpacer(6); navRow(w, 24) }
  w.addSpacer(8)
  for (let i = 1; i < data.length; i++) { coinRow(w, data[i], imgs[i], 120); w.addSpacer(6) }
  w.addSpacer()
  return w
}

async function wRect(sym) {
  const d = await coinData(sym, false)
  const w = new ListWidget()
  const top = w.addStack(); top.layoutHorizontally(); top.centerAlignContent()
  if (NAV) { navButton(top, "chevron.left", "Coin trước", "okx-prev|" + NAV.key, 18, true); top.addSpacer(4) }
  addT(top, sym, 13, null, "semibold")
  if (NAV) { top.addSpacer(4); navButton(top, "chevron.right", "Coin sau", "okx-next|" + NAV.key, 18, true) }
  top.addSpacer()
  if (!d.err) addT(top, pctS(d.chg), 12, null, "medium")
  if (RKEY) { top.addSpacer(4); refreshButton(top, 18, true) }   // góc phải trên
  if (d.err) { addT(w, d.err, 11); return w }
  addT(w, fmtP(d.price), 18, null, "semibold")
  addImg(w, sparkImage(d.series, 150, NAV ? 16 : 20, { noFill: true, color: Color.white(), lw: 1.5 }), 150, NAV ? 16 : 20)
  return w
}

async function wCircular(sym) {
  const d = await coinData(sym, false)
  const w = new ListWidget()
  w.addAccessoryWidgetBackground = true
  w.addSpacer()
  const t1 = addT(w, sym, 10, null, "medium"); t1.centerAlignText()
  const t2 = addT(w, d.err ? "--" : compact(d.price), 14, null, "semibold"); t2.centerAlignText()
  if (!d.err) { const t3 = addT(w, pctS(d.chg), 8); t3.centerAlignText() }
  w.addSpacer()
  return w
}

async function wInline(sym) {
  const d = await coinData(sym, false)
  const w = new ListWidget()
  w.addText(d.err ? sym + " " + d.err : sym + " " + fmtP(d.price) + " " + pctS(d.chg))
  return w
}

// Link chạm vào widget: mở app thẳng vào biểu đồ của coin đó
function openUrl(sym) {
  const b = URLScheme.forRunningScript()
  if (!sym) return b
  return b + (b.includes("?") ? "&" : "?") + "coin=" + encodeURIComponent(sym)
}
// Coin đang xem của từng widget (đổi bằng nút ‹ › hoặc tự xoay khi tham số AUTO)
const SEL_PATH = LFM.joinPath(LFM.libraryDirectory(), "okx-tracker-select.json")
function readSel() { try { return JSON.parse(LFM.readString(SEL_PATH)) || {} } catch (e) { return {} } }
function selIndex(key, n, auto, min) {
  const st = readSel()
  const cur = st[key] || { i: auto ? -1 : 0, t: 0 }
  if (auto && Date.now() - cur.t >= min * 30000) { cur.i++; cur.t = Date.now() }   // tránh nhảy 2 lần khi iOS vẽ lại liền nhau
  st[key] = cur
  try { LFM.writeString(SEL_PATH, JSON.stringify(st)) } catch (e) {}
  return ((cur.i % n) + n) % n
}
function handleAction(id) {
  const m = /^okx-(next|prev|refresh)\|(.*)$/.exec(id || "")
  if (!m) return false
  const st = readSel()
  const cur = st[m[2]] || { i: 0, t: 0 }
  if (m[1] !== "refresh") cur.i += m[1] === "next" ? 1 : -1   // làm mới: giữ coin, widget tự vẽ lại với giá mới
  cur.t = Date.now()          // vừa bấm thì lần vẽ lại kế tiếp không tự xoay thêm
  st[m[2]] = cur
  LFM.writeString(SEL_PATH, JSON.stringify(st))
  return true
}
function iosMajor() { try { return parseInt(Device.systemVersion(), 10) || 0 } catch (e) { return 0 } }
let PAGE_TAG = "", NAV_SHOWN = false

async function runWidget() {
  const { coin, min, auto } = parseParam(args.widgetParameter)
  const fam = config.widgetFamily || "medium"
  let list = await loadCoins()
  if (!list.length) list = ["BTC"]
  let main = coin
  if (!main) {
    const buttons = iosMajor() >= 17 && list.length > 1 && ["small", "medium", "large", "extraLarge", "accessoryRectangular"].includes(fam)
    const key = fam + "|" + (args.widgetParameter || "")
    // iOS 17+: mặc định đứng yên, đổi bằng nút; AUTO thì vẫn tự xoay. iOS cũ: tự xoay như trước.
    const i = list.length > 1 ? selIndex(key, list.length, auto || iosMajor() < 17, min) : 0
    main = list[i]
    const tag = list.length > 1 ? " · " + (i + 1) + "/" + list.length : ""
    if (buttons) NAV = { key, tag }; else PAGE_TAG = tag
  }
  if (iosMajor() >= 17) RKEY = fam + "|" + (args.widgetParameter || "")
  NAV_SHOWN = !!NAV && (fam !== "medium" || !!(coin || list.length < 2 || auto))
  let w
  if (fam === "accessoryInline") w = await wInline(main)
  else if (fam === "accessoryCircular") w = await wCircular(main)
  else if (fam === "accessoryRectangular") w = await wRect(main)
  else if (fam === "small") w = await wSmall(main)
  else if (fam === "medium") w = (coin || list.length < 2 || auto) ? await wMediumOne(main) : await wMediumList(list.slice(0, 3))
  else w = await wLarge(main, list.filter(s => s !== main).slice(0, 4))
  const mediumList = fam === "medium" && !(coin || list.length < 2 || auto)
  if (!w.url) w.url = openUrl(mediumList ? "" : main)
  w.refreshAfterDate = new Date(Date.now() + min * 60000)
  Script.setWidget(w)
}

// =====================================================================
//                       MÀN HÌNH TRONG APP (live)
// =====================================================================
const PAGE_CSS = `
*{box-sizing:border-box}
html{background:#05060a}
html,body{margin:0;color:#fff;font-family:-apple-system,system-ui;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
body{min-height:100vh;padding:env(safe-area-inset-top) 0 calc(96px + env(safe-area-inset-bottom))}
/* nền nhiều màu dịu để lớp kính có cái mà "nhìn xuyên" */
body:before{content:"";position:fixed;inset:0;z-index:-1;transform:translateZ(0);background:
 radial-gradient(55% 40% at 10% 8%,rgba(64,120,255,.55),transparent 70%),
 radial-gradient(50% 38% at 95% 30%,rgba(168,85,247,.45),transparent 70%),
 radial-gradient(60% 40% at 20% 85%,rgba(20,184,166,.35),transparent 70%),
 radial-gradient(45% 35% at 90% 95%,rgba(251,113,60,.28),transparent 70%),#05060a}
.glass,.row,#add,#msg,.card,.tfs,.cap,.ed button{
 background:linear-gradient(140deg,rgba(255,255,255,.17),rgba(255,255,255,.05) 45%,rgba(255,255,255,.08));
 border:1px solid rgba(255,255,255,.18);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(255,255,255,.06)}
.blur{-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%)}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:space-between;padding:12px 16px 10px;background:linear-gradient(180deg,rgba(14,18,34,.96),rgba(14,18,34,.86));border-bottom:1px solid rgba(255,255,255,.08)}
.ttl{font-size:26px;font-weight:700;letter-spacing:.2px}
.st{font-size:12px;color:rgba(255,255,255,.6);margin-top:2px}
.st.live:before{content:"● ";color:#4CD995}.st.bad:before{content:"● ";color:#FF6B61}
button{font:inherit;color:#fff;background:none;border:0;padding:0}
.cap{border-radius:999px;padding:8px 16px;font-size:16px;font-weight:600}
#list{padding:6px 12px 0}
.row{display:flex;align-items:center;gap:10px;padding:7px 12px;margin-bottom:6px;border-radius:18px;min-height:54px;contain:layout paint}
.icw{flex:none;width:34px;height:34px;border-radius:17px;background:rgba(255,255,255,.12);display:flex;align-items:center;justify-content:center;font-weight:600;font-size:15px;color:rgba(255,255,255,.7);overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.15)}
.icw img{width:34px;height:34px}
.mid{flex:1;min-width:0;display:flex;align-items:center;gap:10px}
.nm{flex:1;min-width:0}
.sym{font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sub{font-size:12px;color:rgba(255,255,255,.55);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bad .sub{color:#FF6B61}
.px{flex:none;text-align:right;font-variant-numeric:tabular-nums}
.p{font-size:16px;font-weight:500}
.c{font-size:12px;margin-top:2px;white-space:nowrap}
.p.up,.c.up,.up{color:#4CD995}.p.down,.c.down,.down{color:#FF6B61}
.ed{display:none;gap:6px;flex:none}
.ed button{width:32px;height:32px;border-radius:16px;font-size:13px}
.ed .rm{color:#FF8A80;background:linear-gradient(140deg,rgba(255,90,80,.35),rgba(255,90,80,.12))}
body.edit .px{display:none}
body.edit .ed{display:flex}
.empty{color:rgba(255,255,255,.6);text-align:center;padding:40px 20px}
#add{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:5;display:flex;gap:8px;padding:7px;border-radius:30px;background:linear-gradient(140deg,rgba(40,48,72,.97),rgba(22,26,40,.95))}
#add input{flex:1;min-width:0;font:inherit;font-size:16px;color:#fff;background:transparent;border:0;outline:0;padding:9px 12px;text-transform:uppercase;-webkit-user-select:text}
#add input::placeholder{color:rgba(255,255,255,.5);text-transform:none}
#addBtn{border-radius:999px;padding:0 18px;font-weight:600;background:linear-gradient(140deg,rgba(64,140,255,.95),rgba(40,100,240,.75));box-shadow:inset 0 1px 0 rgba(255,255,255,.45)}
#msg{position:fixed;left:16px;right:16px;bottom:calc(84px + env(safe-area-inset-bottom));border-radius:18px;padding:11px 14px;font-size:14px;display:none;z-index:6;background:rgba(40,44,58,.96)}
#dt{position:fixed;inset:0;z-index:10;display:none;flex-direction:column;gap:12px;padding:calc(10px + env(safe-area-inset-top)) 12px calc(6px + env(safe-area-inset-bottom));background:rgba(5,6,10,.45);-webkit-backdrop-filter:blur(30px) saturate(160%);backdrop-filter:blur(30px) saturate(160%)}
#dt.on{display:flex}
.card{border-radius:28px;padding:16px 18px}
.dtop{display:flex;justify-content:space-between;align-items:center}
.dsym{font-size:30px;font-weight:600}
#dIc{width:52px;height:52px;border-radius:26px;box-shadow:0 0 0 1px rgba(255,255,255,.2)}
.dspot{margin-top:12px;font-size:15px;color:rgba(255,255,255,.75)}
.dprice{font-size:46px;font-weight:300;margin-top:4px;font-variant-numeric:tabular-nums}
.dpct{font-size:19px;margin-top:2px}
.dhl{color:rgba(255,255,255,.55);font-size:13px;margin-top:8px}
.tfs{display:flex;gap:4px;padding:4px;border-radius:999px}
.tfs button{flex:1;border-radius:999px;color:rgba(255,255,255,.65);font-size:14px;font-weight:600;padding:8px 0}
.tfs button.on{color:#fff;background:rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.4)}
.chart{flex:1;display:flex;padding:10px 6px 6px 10px;min-height:220px}
#dChart{flex:1;width:100%;min-height:200px;display:block}
.dots{display:flex;gap:7px;justify-content:center;padding:4px 0;flex-wrap:wrap}
.dot{width:7px;height:7px;border-radius:4px;background:rgba(255,255,255,.25)}.dot.on{background:#fff}
`

// Mã chạy trong trang (không dùng template literal để tránh xung đột).
const PAGE_JS = String.raw`
var COINS = INIT.coins.slice(), ST = {}, BR = INIT.bridge;
var ws = null, pingT = null, sendQ = [], sendT = null, lastTick = 0, connected = false;
var DS = null, DTOK = 0, DBAR = "1H", chartDirty = false;
var BARMS = {"15m":9e5,"1H":36e5,"4H":144e5,"1D":864e5};
var ERR_NO = "Không có SWAP trên OKX";
function $(id){return document.getElementById(id)}
function dg(n){n=Math.abs(n);return n>=1000?1:n>=1?2:n>=0.01?4:n>=0.0001?6:8}
function fmt(n){if(!isFinite(n))return "--";return "$"+n.toLocaleString("en-US",{minimumFractionDigits:dg(n),maximumFractionDigits:dg(n)})}
function pct(n){return isFinite(n)?(n>=0?"+":"")+n.toFixed(2)+"%":"--"}
function safeUrl(u){return /^https:\/\/[^"'<>\s]+$/.test(u||"")?u:""}
function st(s){
  if(ST[s]) return ST[s];
  return ST[s] = {icon:safeUrl(INIT.icons[s]),err:""};
}
function toast(t){var m=$("msg");m.textContent=t;m.style.display="block";clearTimeout(m._t);m._t=setTimeout(function(){m.style.display="none"},2500)}

// ---- cầu nối sang Scriptable (lưu danh sách, gọi API khi fetch bị chặn) ----
var bq=[], bBusy=false, bSeq=0, bPend={};
function bridge(m){bq.push(m);bPump()}
function bPump(){
  if(bBusy||!bq.length) return; bBusy=true;
  var m=bq.shift();
  try{location.href=BR+"?m="+encodeURIComponent(JSON.stringify(m))}catch(e){}
  setTimeout(function(){bBusy=false;bPump()},200);
}
function viaBridge(url){return new Promise(function(res,rej){
  var id=++bSeq; bPend[id]={res:res,rej:rej}; bridge({t:"get",id:id,url:url});
  setTimeout(function(){if(bPend[id]){delete bPend[id];rej(new Error("timeout"))}},20000);
})}
window.__br=function(id,r){var p=bPend[id];if(!p)return;delete bPend[id];if(r&&r.ok)p.res(r.data);else p.rej(new Error(r&&r.err))};
function api(url){return new Promise(function(res,rej){
  var done=false;
  var to=setTimeout(function(){if(!done){done=true;viaBridge(url).then(res,rej)}},6000);
  fetch(url).then(function(r){return r.json()}).then(function(j){if(!done){done=true;clearTimeout(to);res(j)}})
  .catch(function(){if(!done){done=true;clearTimeout(to);viaBridge(url).then(res,rej)}});
})}
function save(){bridge({t:"save",coins:COINS})}
function okxUrl(inst,bar,limit){return "https://www.okx.com/api/v5/market/candles?instId="+inst+"&bar="+bar+"&limit="+limit}

// ---- danh sách ----
var NF={};
function num(n,d){var f=NF[d]||(NF[d]=new Intl.NumberFormat("en-US",{minimumFractionDigits:d,maximumFractionDigits:d}));return f.format(n)}
function priceTxt(x){return isFinite(x.price)?num(x.price,dg(x.price)):"--"}
function chgTxt(x){
  if(!isFinite(x.price)||!isFinite(x.open)) return "";
  var d=x.price-x.open, sg=d>=0?"+":"−";
  return sg+num(Math.abs(d),dg(x.price))+"  "+sg+Math.abs(x.chg).toFixed(2)+"%";
}
function rowHTML(s){
  var x=st(s), cls=isFinite(x.chg)?(x.chg>=0?" up":" down"):"";
  return '<div class="row'+(x.err?' bad':'')+'" id="r_'+s+'" data-s="'+s+'">'+
    '<div class="icw">'+(x.icon?'<img src="'+x.icon+'">':s.charAt(0))+'</div>'+
    '<div class="mid"><div class="nm"><div class="sym">'+s+'USDT.P</div><div class="sub">'+(x.err||s+'USDT Perpetual Swap')+'</div></div>'+
    '<div class="px"><div class="p">'+(x.err?'':priceTxt(x))+'</div><div class="c'+cls+'">'+(x.err?'':chgTxt(x))+'</div></div>'+
    '<div class="ed"><button data-a="up">▲</button><button data-a="dn">▼</button><button data-a="rm" class="rm">✕</button></div></div>'+
  '</div>';
}
function renderList(){
  $("list").innerHTML = COINS.length ? COINS.map(rowHTML).join("") : '<div class="empty">Chưa có coin nào. Gõ mã coin ở dưới để thêm.</div>';
  COINS.forEach(function(s){var x=ST[s]; if(x){x.pe=null}});
}
// Gom các tick lại, mỗi khung hình chỉ ghi DOM cho những coin vừa đổi giá
var pending={}, rafOn=false;
// Ghi DOM tối đa ~3 lần/giây (mắt không cần nhanh hơn), và tạm dừng khi đang mở màn biểu đồ
function queue(s){ pending[s]=1; if(!rafOn&&!DS){ rafOn=true; setTimeout(function(){requestAnimationFrame(flush)},300) } }
function flush(){
  rafOn=false; if(DS) return; var list=pending; pending={};
  for(var s in list){
    var x=ST[s]; if(!x) continue;
    if(!x.pe||!x.pe.isConnected){ var row=$("r_"+s); if(!row) continue; x.pe=row.querySelector(".p"); x.ce=row.querySelector(".c") }
    var pt=priceTxt(x); if(x.pe.textContent!==pt) x.pe.textContent=pt;
    var ct=chgTxt(x); if(x.ce.textContent!==ct) x.ce.textContent=ct;
    var cc="c "+(x.chg>=0?"up":"down"); if(x.ce.className!==cc) x.ce.className=cc;
    if(x.flash){ var pe=x.pe, f=x.flash; x.flash=0; pe.className="p "+f; clearTimeout(pe._t); pe._t=setTimeout(function(){pe.className="p"},450) }
  }
}
function setErr(s,msg){
  var x=ST[s]; if(!x) return; x.err=msg;
  var row=$("r_"+s); if(row){ row.outerHTML=rowHTML(s) }
  if(DS&&DS.sym===s) renderDetail();
}
function loadIcon(s){
  var q=INIT.alias[s]||s;
  api("https://api.coingecko.com/api/v3/search?query="+encodeURIComponent(q)).then(function(j){
    var c=(j.coins||[]).filter(function(a){return String(a.symbol).toUpperCase()===q})[0];
    var x=ST[s]; if(!x||!c) return; x.icon=safeUrl(c.large); if(!x.icon) return;
    var w=document.querySelector("#r_"+s+" .icw"); if(w) w.innerHTML='<img src="'+x.icon+'">';
  }).catch(function(){});
}
function parseSym(v){
  v=String(v||"").toUpperCase().trim().split(/[-\/\s]/)[0].replace(/[^A-Z0-9]/g,"");
  if(v.length>4&&/USDT$/.test(v)) v=v.slice(0,-4);
  return v.slice(0,15);
}
function addCoin(){
  var inp=$("addIn"), s=parseSym(inp.value); inp.value=""; inp.blur();
  if(!s) return;
  if(COINS.indexOf(s)>=0){ toast(s+" đã có trong danh sách"); return }
  if(COINS.length>=30){ toast("Tối đa 30 coin"); return }
  COINS.push(s); delete ST[s]; st(s);
  renderList(); save(); sub(s,true); if(!ST[s].icon) loadIcon(s);
  setTimeout(function(){var r=$("r_"+s); if(r) r.scrollIntoView({behavior:"smooth",block:"center"})},50);
}
function act(s,a){
  var i=COINS.indexOf(s); if(i<0) return;
  if(a==="rm"){ COINS.splice(i,1); sub(s,false); delete ST[s]; }
  else if(a==="up"&&i>0){ COINS.splice(i,1); COINS.splice(i-1,0,s) }
  else if(a==="dn"&&i<COINS.length-1){ COINS.splice(i,1); COINS.splice(i+1,0,s) }
  else return;
  renderList(); save();
}

// ---- WebSocket OKX ----
function wsSend(o){ sendQ.push(JSON.stringify(o)); if(!sendT) pumpSend() }
function pumpSend(){
  if(!sendQ.length||!ws||ws.readyState!==1){ sendT=null; return }
  ws.send(sendQ.shift()); sendT=setTimeout(pumpSend,110);
}
function arg(inst){return {channel:"tickers",instId:inst}}
function sub(s,on){
  if(on&&ST[s]&&ST[s].err) return;
  wsSend({op:on?"subscribe":"unsubscribe",args:[arg(s+"-USDT-SWAP")]});
}
function status(t,cls){var e=$("st");e.textContent=t;e.className="st "+(cls||"")}
function connect(){
  status("Đang kết nối…");
  ws=new WebSocket("wss://ws.okx.com:8443/ws/v5/public");
  ws.onopen=function(){
    connected=true; sendQ=[]; clearTimeout(sendT); sendT=null;
    status("Live","live");
    COINS.forEach(function(s){sub(s,true)});
    if(DS) wsSend({op:"subscribe",args:[arg(DS.sym+"-USDT")]});
    clearInterval(pingT); pingT=setInterval(function(){if(ws&&ws.readyState===1) ws.send("ping")},20000);
  };
  ws.onmessage=onMsg;
  ws.onclose=function(){ connected=false; clearInterval(pingT); status("Mất kết nối, đang nối lại…","bad"); setTimeout(connect,2000) };
}
function onMsg(e){
  if(e.data==="pong") return;
  var m; try{m=JSON.parse(e.data)}catch(_){return}
  if(m.event==="error"){
    var a=/([A-Z0-9]+)-USDT-SWAP/.exec(m.msg||"");
    if(a&&ST[a[1]]){ setErr(a[1],ERR_NO); return }
    var b=/([A-Z0-9]+)-USDT\b/.exec(m.msg||"");
    if(b&&DS&&DS.sym===b[1]) $("dSpot").textContent="Không có giá spot";
    return;
  }
  if(!m.data||!m.arg) return;
  var t=m.data[0], id=m.arg.instId, s=id.split("-")[0];
  if(/-SWAP$/.test(id)) onSwap(s,t); else if(DS&&DS.sym===s) onSpot(t);
}
function onSwap(s,t){
  var x=ST[s]; if(!x) return;
  var p=+t.last, prev=x.price;
  x.price=p; x.open=+t.sodUtc0||+t.open24h; x.chg=(p-x.open)/x.open*100; x.high=+t.high24h; x.low=+t.low24h; x.ts=+t.ts; lastTick=x.ts;
  if(x.err){ x.err=""; var rr=$("r_"+s); if(rr){ rr.outerHTML=rowHTML(s); x.pe=null } }
  if(prev!==undefined&&p!==prev) x.flash=p>prev?"up":"down";
  queue(s);
  if(DS&&DS.sym===s) onDetailTick(x);
}

// ---- màn chi tiết ----
function openDetail(s){
  if(DS&&DS.sym!==s&&connected) wsSend({op:"unsubscribe",args:[arg(DS.sym+"-USDT")]});
  DS={sym:s,k:[]}; $("dt").className="on";
  renderDetail(); loadCandles();
  if(connected&&!st(s).err) wsSend({op:"subscribe",args:[arg(s+"-USDT")]});
}
function closeDetail(){
  if(DS&&connected) wsSend({op:"unsubscribe",args:[arg(DS.sym+"-USDT")]});
  DS=null; $("dt").className="";
  if(!rafOn){ rafOn=true; requestAnimationFrame(flush) }   // cập nhật lại danh sách đã tạm dừng
}
function stepDetail(d){ if(!DS||COINS.length<2) return; var i=COINS.indexOf(DS.sym); openDetail(COINS[(i+d+COINS.length)%COINS.length]) }
function renderDetail(){
  var s=DS.sym, x=st(s);
  $("dSym").textContent=s;
  $("dIc").src=x.icon||""; $("dIc").style.visibility=x.icon?"visible":"hidden";
  $("dSub").textContent=x.err?x.err:"OKX Perp";
  $("dSpot").textContent="";
  $("dPrice").textContent=x.err?"--":fmt(x.price);
  $("dPct").textContent=x.err?"":pct(x.chg); $("dPct").className="dpct "+(x.chg>=0?"up":"down");
  $("dHL").textContent=isFinite(x.high)?"H "+fmt(x.high)+"   L "+fmt(x.low):"";
  [].forEach.call(document.querySelectorAll(".tfs button"),function(b){b.className=b.getAttribute("data-b")===DBAR?"on":""});
  $("dots").innerHTML=COINS.map(function(c){return '<div class="dot'+(c===s?' on':'')+'"></div>'}).join("");
  chartDirty=true;
}
function onDetailTick(x){
  var pe=$("dPrice"), prev=DS.lastP; pe.textContent=fmt(x.price);
  if(prev!==undefined&&x.price!==prev){ pe.className="dprice "+(x.price>prev?"up":"down"); clearTimeout(pe._t); pe._t=setTimeout(function(){pe.className="dprice"},450) }
  DS.lastP=x.price;
  $("dPct").textContent=pct(x.chg); $("dPct").className="dpct "+(x.chg>=0?"up":"down");
  $("dHL").textContent="H "+fmt(x.high)+"   L "+fmt(x.low);
  $("dSub").textContent="OKX Perp · "+new Date(x.ts).toLocaleTimeString("vi-VN");
  var k=DS.k; if(!k.length) return;
  var last=k[k.length-1], ms=BARMS[DBAR], p=x.price;
  if(x.ts>=last.t+ms){ k.push({t:last.t+Math.floor((x.ts-last.t)/ms)*ms,o:p,h:p,l:p,c:p}); if(k.length>120) k.shift() }
  else { last.c=p; if(p>last.h) last.h=p; if(p<last.l) last.l=p }
  chartDirty=true;
}
function onSpot(t){
  var p=+t.last, o=+t.sodUtc0||+t.open24h, ch=(p-o)/o*100;
  $("dSpot").innerHTML="Spot "+fmt(p)+' <span class="'+(ch>=0?"up":"down")+'">'+pct(ch)+"</span>";
}
function loadCandles(){
  var tok=++DTOK, s=DS.sym; DS.k=[]; chartDirty=true;
  if(st(s).err) return;
  api(okxUrl(s+"-USDT-SWAP",DBAR,120)).then(function(r){
    if(tok!==DTOK||!DS) return;
    if(r.code!=="0"||!r.data.length){ if(r.code==="51001") setErr(s,ERR_NO); return }
    DS.k=r.data.slice().reverse().map(function(a){return {t:+a[0],o:+a[1],h:+a[2],l:+a[3],c:+a[4]}});
    chartDirty=true;
  }).catch(function(){ if(tok===DTOK) { DS.loadErr=true; chartDirty=true } });
}
function pad2(n){return (n<10?"0":"")+n}
function tlabel(t){var d=new Date(t); return DBAR==="1D"?pad2(d.getDate())+"/"+pad2(d.getMonth()+1):pad2(d.getHours())+":"+pad2(d.getMinutes())}
function drawChart(){
  var cv=$("dChart"); if(!DS||!cv.clientWidth) return;
  var dpr=window.devicePixelRatio||1, W=cv.clientWidth, H=cv.clientHeight;
  cv.width=W*dpr; cv.height=H*dpr;
  var g=cv.getContext("2d"); g.setTransform(dpr,0,0,dpr,0,0); g.clearRect(0,0,W,H);
  g.font="11px -apple-system"; g.fillStyle="rgba(255,255,255,.55)";
  var k=DS.k;
  if(!k.length){ g.textAlign="center"; g.fillText(st(DS.sym).err||(DS.loadErr?"Không tải được biểu đồ":"Đang tải biểu đồ…"),W/2,H/2); return }
  var axisW=64, top=10, bot=20, pw=W-axisW, ph=H-top-bot;
  var mx=-Infinity, mn=Infinity; k.forEach(function(c){if(c.h>mx)mx=c.h; if(c.l<mn)mn=c.l});
  var padv=(mx-mn)*0.06||mx*0.001; mx+=padv; mn-=padv;
  function Y(v){return top+ph*(1-(v-mn)/(mx-mn))}
  g.textAlign="left"; g.textBaseline="middle";
  for(var i=0;i<=4;i++){
    var v=mn+(mx-mn)*i/4, y=Y(v);
    g.strokeStyle="rgba(255,255,255,.07)"; g.lineWidth=1; g.beginPath(); g.moveTo(0,y); g.lineTo(pw,y); g.stroke();
    g.fillStyle="rgba(255,255,255,.55)"; g.fillText(fmt(v).slice(1),pw+6,y);
  }
  var cw=pw/k.length, bw=Math.max(1,cw*0.62);
  k.forEach(function(c,i){
    var x=i*cw+cw/2, up=c.c>=c.o, col=up?"#4CD995":"#FF6B61";
    g.strokeStyle=col; g.fillStyle=col; g.lineWidth=1;
    g.beginPath(); g.moveTo(x,Y(c.h)); g.lineTo(x,Y(c.l)); g.stroke();
    var y1=Y(Math.max(c.o,c.c)), y2=Y(Math.min(c.o,c.c)); g.fillRect(x-bw/2,y1,bw,Math.max(1,y2-y1));
  });
  g.textAlign="center"; g.textBaseline="alphabetic"; g.fillStyle="rgba(255,255,255,.55)";
  [0.12,0.5,0.88].forEach(function(f){var i=Math.floor(k.length*f); g.fillText(tlabel(k[i].t),i*cw+cw/2,H-4)});
  var lc=k[k.length-1], ly=Y(lc.c), lcol=lc.c>=k[0].o?"#4CD995":"#FF6B61";
  g.setLineDash([3,3]); g.strokeStyle=lcol; g.beginPath(); g.moveTo(0,ly); g.lineTo(pw,ly); g.stroke(); g.setLineDash([]);
  g.fillStyle=lcol; g.fillRect(pw+2,ly-9,axisW-2,18);
  g.fillStyle="#fff"; g.textAlign="left"; g.textBaseline="middle"; g.fillText(fmt(lc.c).slice(1),pw+6,ly);
}

// ---- sự kiện ----
$("list").addEventListener("click",function(e){
  var b=e.target.closest("button"), row=e.target.closest(".row"); if(!row) return;
  var s=row.getAttribute("data-s");
  if(b){ act(s,b.getAttribute("data-a")); return }
  if(!document.body.classList.contains("edit")) openDetail(s);
});
$("edit").addEventListener("click",function(){
  var on=document.body.classList.toggle("edit"); this.textContent=on?"Xong":"Sửa";
});
$("addBtn").addEventListener("click",addCoin);
$("addIn").addEventListener("keydown",function(e){if(e.key==="Enter"){e.preventDefault();addCoin()}});
$("dClose").addEventListener("click",closeDetail);
[].forEach.call(document.querySelectorAll(".tfs button"),function(b){
  b.addEventListener("click",function(){ DBAR=b.getAttribute("data-b"); renderDetail(); loadCandles() });
});
var sx=0, sy=0;
$("dt").addEventListener("touchstart",function(e){sx=e.touches[0].clientX;sy=e.touches[0].clientY},{passive:true});
$("dt").addEventListener("touchend",function(e){
  var dx=e.changedTouches[0].clientX-sx, dy=e.changedTouches[0].clientY-sy;
  if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5) stepDetail(dx<0?1:-1);
});
window.addEventListener("resize",function(){chartDirty=true});
setInterval(function(){
  if(DS&&chartDirty){chartDirty=false; drawChart()}
  if(connected&&lastTick) status("Live · "+new Date(lastTick).toLocaleTimeString("vi-VN"),"live");
},1000);
renderList(); connect();
if(INIT.open){ if(COINS.indexOf(INIT.open)<0) sub(INIT.open,true); openDetail(INIT.open) }
COINS.forEach(function(s){ if(!st(s).icon) loadIcon(s) });
`

function pageHTML(init) {
  const data = JSON.stringify(init).replace(/</g, "\\u003c").replace(LS_RE, " ")
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<style>${PAGE_CSS}</style></head><body>
<header><div><div class="ttl">OKX Futures</div><div class="st" id="st"></div></div><button id="edit" class="cap">Sửa</button></header>
<div id="list"></div>
<div id="add"><input id="addIn" placeholder="Thêm coin, vd PEPE" autocapitalize="characters" autocorrect="off" autocomplete="off" spellcheck="false"><button id="addBtn">Thêm</button></div>
<div id="msg"></div>
<div id="dt">
  <div><button id="dClose" class="cap">‹ Danh sách</button></div>
  <div class="card">
    <div class="dtop"><div><div class="dsym" id="dSym"></div><div class="sub" id="dSub"></div></div><img id="dIc"></div>
    <div class="dspot" id="dSpot"></div>
    <div class="dprice" id="dPrice">--</div>
    <div class="dpct" id="dPct"></div>
    <div class="dhl" id="dHL"></div>
  </div>
  <div class="tfs"><button data-b="15m">15m</button><button data-b="1H">1H</button><button data-b="4H">4H</button><button data-b="1D">1D</button></div>
  <div class="card chart"><canvas id="dChart"></canvas></div>
  <div class="dots" id="dots"></div>
</div>
<script>var INIT = ${data};
${PAGE_JS}</script></body></html>`
}

function allowedApi(u) {
  return typeof u === "string" &&
    (u.startsWith("https://www.okx.com/api/v5/market/") || u.startsWith("https://api.coingecko.com/api/v3/search?"))
}

async function runApp() {
  const coins = await loadCoins()
  const icons = await iconUrls(coins)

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
    if (m.t === "save" && Array.isArray(m.coins)) saveCoins(m.coins)
    else if (m.t === "get") {
      if (!allowedApi(m.url)) { reply(m.id, { ok: false, err: "blocked" }); return false }
      const r = new Request(m.url); r.timeoutInterval = 15
      r.loadJSON().then(j => reply(m.id, { ok: true, data: j }), e => reply(m.id, { ok: false, err: String(e) }))
    }
    return false
  }
  const q = (args.queryParameters && args.queryParameters.coin) || ""
  const open = cleanList([q])[0] || ""
  await wv.loadHTML(pageHTML({ coins, icons, alias: ICON_ALIAS, bridge: BRIDGE, open }))
  await wv.present(true)
  // Lưu dự phòng khi đóng màn hình
  try {
    const final = await wv.evaluateJavaScript("JSON.stringify(COINS)")
    if (final) saveCoins(JSON.parse(final))
  } catch (e) {}
}

// =====================================================================
const ACTION = args.widgetAction && args.widgetAction.id
if (ACTION) handleAction(ACTION)                 // bấm nút trên widget: lưu coin mới, widget tự vẽ lại
else if (config.runsInWidget || config.runsInAccessoryWidget) await runWidget()
else await runApp()
Script.complete()
