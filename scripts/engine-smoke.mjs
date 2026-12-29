// Phase 0 smoke test: run the real OCGCore WASM engine in Node against the
// vendored scripts + card database and print the message stream.
// Usage: node scripts/engine-smoke.mjs [deckPreset]
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import createCore, {
  OcgDuelMode, OcgLocation, OcgPosition, OcgProcessResult, OcgResponseType,
  OcgMessageType, OcgType, OcgPhase,
} from 'ocgcore-wasm'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scriptDir = path.join(root, 'vendor/CardScripts')
const cdb = process.argv[2] ?? path.join(root, 'downloads/cards.cdb')

const db = new DatabaseSync(cdb, { readOnly: true })
const cards = new Map()
const stmt = db.prepare('SELECT * FROM datas');
stmt.setReadBigInts(true)
for (const d of stmt.all()) {
  const type = Number(d.type)
  const level = Number(d.level)
  const setcode = BigInt(d.setcode)
  const setcodes = [...new Int16Array(BigInt64Array.from([setcode]).buffer)].filter((x) => x !== 0)
  cards.set(Number(d.id), {
    code: Number(d.id),
    alias: Number(d.alias) | 0,
    setcodes,
    type,
    attack: Number(d.atk),
    defense: type & OcgType.LINK ? 0 : Number(d.def),
    link_marker: type & OcgType.LINK ? Number(d.def) : 0,
    level: level & 0xff,
    lscale: (level >>> 24) & 0xff,
    rscale: (level >>> 16) & 0xff,
    race: BigInt(d.race),
    attribute: Number(d.attribute),
  })
}
db.close()
console.log('cards loaded:', cards.size)

function scriptReader(name) {
  const candidates = /^c\d+\.lua$/.test(name)
    ? [path.join(scriptDir, 'official', name), path.join(scriptDir, 'pre-release', name), path.join(scriptDir, 'unofficial', name)]
    : [path.join(scriptDir, name)]
  for (const p of candidates) {
    if (existsSync(p)) return readFileSync(p, 'utf-8')
  }
  return null
}

const logs = []
const lib = await createCore({ sync: true })
console.log('ocgcore version:', lib.getVersion().join('.'))
const handle = lib.createDuel({
  flags: OcgDuelMode.MODE_MR5,
  seed: [0x123456789abcdefn, 0xfedcba987654321n, 0x1111222233334444n, 0x5555666677778888n],
  team1: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
  team2: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
  cardReader: (code) => cards.get(code) ?? null,
  scriptReader,
  errorHandler: (type, text) => { logs.push([type, text]); console.log('[core log]', type, text) },
})
if (!handle) throw new Error('createDuel failed')
console.log('duel created')
for (const pre of ['constant.lua', 'utility.lua']) {
  const ok = lib.loadScript(handle, pre, readFileSync(path.join(scriptDir, pre), 'utf-8'))
  console.log('preload', pre, ok)
}

// Blue-Eyes White Dragon 89631139, Dark Magician 46986414, Monster Reborn 83764719,
// Polymerization 24094653, Ash Blossom 14558127, Mystical Space Typhoon 05318639,
// Giant Soldier of Stone 13039848, Hane-Hane 07089711, Pot of Greed 55144522 (banned but engine allows),
// Dark Hole 53129443, Trap Hole 4206964, Call of the Haunted 37576645
const deck = [
  89631139, 89631139, 89631139, 46986414, 46986414, 83764719, 83764719, 24094653, 24094653,
  14558127, 14558127, 53129443, 53129443, 53129443, 4206964, 4206964, 4206964, 37576645, 37576645,
  55144522, 55144522, 55144522, 53129443, 53129443, 53129443, 53129443, 53129443, 53129443,
  53129443, 53129443, 53129443, 53129443, 53129443, 53129443, 53129443, 53129443, 53129443,
  53129443, 53129443, 53129443,
]
for (let team = 0; team < 2; team++) {
  for (const code of deck) {
    lib.duelNewCard(handle, { team, duelist: 0, code, controller: team, location: OcgLocation.DECK, sequence: 0, position: OcgPosition.FACEDOWN_DEFENSE })
  }
}
lib.startDuel(handle)

const counts = {}
let steps = 0
let waiting = 0
outer: while (steps < 4000) {
  steps++
  const status = lib.duelProcess(handle)
  const msgs = lib.duelGetMessage(handle)
  for (const m of msgs) {
    counts[m.type] = (counts[m.type] ?? 0) + 1
    const name = OcgMessageType[m.type]
    if (![OcgMessageType.HINT, OcgMessageType.WAITING, OcgMessageType.CHAIN_SOLVING, OcgMessageType.CHAIN_SOLVED, OcgMessageType.CHAIN_END, OcgMessageType.CHAINED].includes(m.type)) {
      if (waiting < 120) console.log('  ', name, JSON.stringify(m, (_, v) => typeof v === 'bigint' ? v.toString(16) : v).slice(0, 220))
    }
  }
  if (status === OcgProcessResult.END) { console.log('duel END'); break }
  if (status === OcgProcessResult.CONTINUE) continue
  if (waiting > 200) { console.log('...stopping after 200 decisions'); break }
  waiting++
  // auto responder
  const last = msgs[msgs.length - 1]
  let resp
  switch (last?.type) {
    case OcgMessageType.SELECT_IDLECMD:
      if (last.summons.length) resp = { type: OcgResponseType.SELECT_IDLECMD, action: 0, index: 0 }
      else if (last.activates.length) resp = { type: OcgResponseType.SELECT_IDLECMD, action: 5, index: 0 }
      else if (last.to_bp) resp = { type: OcgResponseType.SELECT_IDLECMD, action: 6, index: null }
      else if (last.to_ep) resp = { type: OcgResponseType.SELECT_IDLECMD, action: 7, index: null }
      else { console.log('idle: no action?', JSON.stringify(last)); break outer }
      break
    case OcgMessageType.SELECT_BATTLECMD:
      resp = { type: OcgResponseType.SELECT_BATTLECMD, action: last.to_ep ? 3 : 0, index: null }
      break
    case OcgMessageType.SELECT_CHAIN: resp = { type: OcgResponseType.SELECT_CHAIN, index: null }; break
    case OcgMessageType.SELECT_EFFECTYN: resp = { type: OcgResponseType.SELECT_EFFECTYN, yes: false }; break
    case OcgMessageType.SELECT_YESNO: resp = { type: OcgResponseType.SELECT_YESNO, yes: false }; break
    case OcgMessageType.SELECT_CARD: resp = { type: OcgResponseType.SELECT_CARD, indicies: Array.from({ length: last.min }, (_, i) => i) }; break
    case OcgMessageType.SELECT_PLACE: resp = null; break
    case OcgMessageType.SELECT_POSITION: resp = { type: OcgResponseType.SELECT_POSITION, position: last.positions & -last.positions }; break
    case OcgMessageType.SELECT_OPTION: resp = { type: OcgResponseType.SELECT_OPTION, index: 0 }; break
    case OcgMessageType.ROCK_PAPER_SCISSORS: resp = { type: OcgResponseType.ROCK_PAPER_SCISSORS, value: 2 }; break
    default: console.log('unhandled prompt', last?.type, OcgMessageType[last?.type]); break outer
  }
  if (resp) lib.duelSetResponse(handle, resp)
  else console.log('no response for', OcgMessageType[last?.type])
}
console.log('steps:', steps, 'decisions:', waiting)
console.log('message counts:', Object.fromEntries(Object.entries(counts).map(([k, v]) => [OcgMessageType[k], v])))
lib.destroyDuel(handle)
