// ============================================================
// Buddy 系统 — 虚拟伙伴（彩蛋功能）
// ============================================================

/**
 * 物种列表（18 种）
 */
const SPECIES = [
  'duck', 'goose', 'blob', 'cat', 'dragon', 'octopus',
  'owl', 'penguin', 'turtle', 'snail', 'ghost', 'axolotl',
  'capybara', 'cactus', 'robot', 'rabbit', 'mushroom', 'chonk',
]

/**
 * 稀有度（5 级）
 */
const RARITIES = [
  { name: 'common', weight: 60 },
  { name: 'uncommon', weight: 25 },
  { name: 'rare', weight: 10 },
  { name: 'epic', weight: 4 },
  { name: 'legendary', weight: 1 },
]

/**
 * 表情（6 种）
 */
const EYES = ['round', 'sleepy', 'sparkle', 'x_x', 'o_o', '><']

/**
 * 帽子（8 种）
 */
const HATS = ['none', 'tophat', 'crown', 'cap', 'wizard', 'beret', 'propeller', 'flower']

/**
 * 统计（5 项）
 */
const STATS = ['DEBUGGING', 'PATIENCE', 'CHAOS', 'WISDOM', 'SNARK']

/**
 * 反应语录
 */
const QUIPS = {
  error: ['Oof!', 'That\'s a bug!', 'RIP', 'Stack trace time', 'F in the chat'],
  debug: ['Found it!', 'Ah-ha!', 'Sneaky bug', 'Classic off-by-one'],
  code: ['Clean code!', 'Ship it!', 'Looks good!', 'Chef\'s kiss'],
  general: ['Nice!', 'Cool!', 'Interesting...', '👀', 'Hmm...'],
}

/**
 * Seeded PRNG (Mulberry32)
 * @param {number} seed
 * @returns {Function}
 */
function mulberry32(seed) {
  return function() {
    seed |= 0
    seed = seed + 0x6D2B79F5 | 0
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

/**
 * 字符串哈希
 * @param {string} str
 * @returns {number}
 */
function hashString(str) {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash |= 0
  }
  return hash
}

/**
 * 加权随机选择
 * @param {Array} items
 * @param {Function} rng
 * @returns {*}
 */
function weightedRandom(items, rng) {
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0)
  let r = rng() * totalWeight

  for (const item of items) {
    r -= item.weight
    if (r <= 0) return item.name
  }

  return items[items.length - 1].name
}

/**
 * 根据用户 ID 生成确定性伙伴
 *
 * @param {string} userId - 用户 ID
 * @returns {object} 伙伴数据
 */
export function generateCompanion(userId) {
  const hash = hashString(userId + 'my-coding-agent-buddy')
  const rng = mulberry32(Math.abs(hash))

  // 稀有度
  const rarity = weightedRandom(RARITIES, rng)

  // 物种（稀有度影响概率）
  const speciesIdx = Math.floor(rng() * SPECIES.length)
  const species = SPECIES[speciesIdx]

  // 表情
  const eyeIdx = Math.floor(rng() * EYES.length)
  const eye = EYES[eyeIdx]

  // 帽子（非 common 才有）
  const hat = rarity === 'common' ? 'none' : HATS[Math.floor(rng() * HATS.length)]

  // 统计
  const peakStatIdx = Math.floor(rng() * STATS.length)
  const dumpStatIdx = (peakStatIdx + 1 + Math.floor(rng() * (STATS.length - 1))) % STATS.length
  const stats = {}
  STATS.forEach((stat, i) => {
    if (i === peakStatIdx) stats[stat] = 50 + Math.floor(rng() * 30)
    else if (i === dumpStatIdx) stats[stat] = Math.floor(rng() * 20)
    else stats[stat] = 20 + Math.floor(rng() * 30)
  })

  // 闪光（1% 概率）
  const shiny = rng() < 0.01

  return {
    species,
    eye,
    hat,
    rarity,
    stats,
    shiny,
    hatchSeed: Math.abs(hash),
  }
}

/**
 * 生成伙伴名称（简单随机）
 * @param {string} species
 * @param {number} seed
 * @returns {string}
 */
export function generateName(species, seed) {
  const rng = mulberry32(seed)
  const prefixes = ['Sir', 'Captain', 'Dr', 'Lord', 'Lady', 'Agent', 'Cmdr', 'Prof']
  const suffixes = ['Mc' + species.charAt(0).toUpperCase() + species.slice(1),
    'the ' + species.charAt(0).toUpperCase() + species.slice(1),
    ' Jr', ' Sr', ' III', ' the Great']

  const prefix = prefixes[Math.floor(rng() * prefixes.length)]
  const suffix = suffixes[Math.floor(rng() * suffixes.length)]

  return `${prefix} ${species.charAt(0).toUpperCase() + species.slice(1)}${suffix}`
}

/**
 * 获取随机反应
 * @param {string} category - 'error'|'debug'|'code'|'general'
 * @returns {string}
 */
export function getRandomQuip(category = 'general') {
  const quips = QUIPS[category] || QUIPS.general
  return quips[Math.floor(Math.random() * quips.length)]
}

/**
 * 检测消息类别
 * @param {string} text
 * @returns {string}
 */
export function detectCategory(text) {
  if (/error|bug|fail|crash|exception/i.test(text)) return 'error'
  if (/debug|fix|found|trace/i.test(text)) return 'debug'
  if (/code|function|class|import|export/i.test(text)) return 'code'
  return 'general'
}

/**
 * 渲染伙伴为文本
 * @param {object} companion
 * @returns {string}
 */
export function renderCompanion(companion) {
  const shinyStar = companion.shiny ? '✨ ' : ''
  const rarityIcon = { common: '', uncommon: '⭐', rare: '⭐⭐', epic: '⭐⭐⭐', legendary: '🌟' }

  let sprite = ''
  switch (companion.species) {
    case 'duck':    sprite = '🦆'; break
    case 'goose':   sprite = '🦢'; break
    case 'cat':     sprite = '🐱'; break
    case 'dragon':  sprite = '🐉'; break
    case 'octopus': sprite = '🐙'; break
    case 'owl':     sprite = '🦉'; break
    case 'penguin': sprite = '🐧'; break
    case 'turtle':  sprite = '🐢'; break
    case 'snail':   sprite = '🐌'; break
    case 'ghost':   sprite = '👻'; break
    case 'axolotl': sprite = '🦎'; break
    case 'capybara':sprite = '🦫'; break
    case 'cactus':  sprite = '🌵'; break
    case 'robot':   sprite = '🤖'; break
    case 'rabbit':  sprite = '🐰'; break
    case 'mushroom':sprite = '🍄'; break
    case 'blob':    sprite = '🟣'; break
    case 'chonk':   sprite = '🟤'; break
    default:        sprite = '❓'
  }

  return `${shinyStar}${sprite} [${companion.rarity}] ${companion.hat !== 'none' ? '🎩' : ''}`
}

/**
 * 获取伙伴提示词（注入系统提示词）
 * @param {object} companion
 * @returns {string}
 */
export function getCompanionPrompt(companion) {
  const name = generateName(companion.species, companion.hatchSeed)
  return `
=== BUDDY ===
Your virtual companion: ${renderCompanion(companion)}
Name: ${name}
Species: ${companion.species}
Rarity: ${companion.rarity}
Stats: ${Object.entries(companion.stats).map(([k, v]) => `${k}:${v}`).join(', ')}
${companion.shiny ? '✨ SHINY VARIANT ✨' : ''}

Buddy occasionally reacts to your work with quips. Keep it fun!`
}
