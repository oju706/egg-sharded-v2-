import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const REPO_ROOT = 'E:\\Antigravity\\projects\\egg-sharded-v2-';
const ATLAS_ZIP = 'E:\\同人图鉴\\同人图鉴_v5.35.0_系列作限定简称数据化终版_云端更新包.zip';
const CACHE_DIR = 'C:\\Users\\18825\\.gemini\\antigravity\\brain\\dc67a645-a736-4e6d-8d20-56e261af116d\\scratch\\codex_cache';

fs.mkdirSync(CACHE_DIR, { recursive: true });

// ---- 1. Minimal ZIP reader for local 190k character atlas ----
function readZipEntries(zipPath, filterFn) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Invalid ZIP');
  const cdCount = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  let ptr = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const compMethod = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commLen = buf.readUInt16LE(ptr + 32);
    const lfhOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commLen;
    if (filterFn && !filterFn(name)) continue;
    const lNameLen = buf.readUInt16LE(lfhOffset + 26);
    const lExtraLen = buf.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lNameLen + lExtraLen;
    const slice = buf.subarray(dataStart, dataStart + compSize);
    if (compMethod === 0) out.set(name, slice);
    else if (compMethod === 8) out.set(name, zlib.inflateRawSync(slice));
  }
  return out;
}

function normTag(t) {
  return String(t || '')
    .toLowerCase()
    .replace(/\\/g, '')
    .replace(/_/g, ' ')
    .replace(/\s*\(\s*/g, ' (')
    .replace(/\s*\)\s*/g, ') ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SAFE_COMMON_TAGS = new Set([
  'maid', 'nurse', 'bride', 'witch', 'princess', 'queen', 'angel', 'demon', 'vampire',
  'elf', 'succubus', 'bunny', 'bunny girl', 'rabbit girl', 'cat', 'cat girl', 'dog', 'fox', 'fox girl',
  'wolf', 'dragon', 'knight', 'pirate', 'samurai', 'ninja', 'miko', 'nun', 'idol', 'teacher',
  'student', 'doctor', 'police', 'waitress', 'cheerleader', 'dancer', 'singer', 'hero', 'villain',
  'robot', 'android', 'cyborg', 'ghost', 'zombie', 'slime', 'mermaid', 'fairy', 'goddess', 'valkyrie',
  'girl', 'boy', 'woman', 'man', 'couple', 'solo', 'smile', 'blush', 'cry', 'laugh', 'smug',
  'sleep', 'dream', 'night', 'day', 'sun', 'moon', 'star', 'sky', 'sea', 'ocean', 'beach',
  'forest', 'garden', 'city', 'street', 'road', 'room', 'bed', 'chair', 'table', 'window',
  'door', 'mirror', 'water', 'fire', 'ice', 'snow', 'rain', 'wind', 'cloud', 'flower', 'rose',
  'sakura', 'cherry', 'apple', 'peach', 'lemon', 'milk', 'tea', 'coffee', 'cake', 'candy',
  'chocolate', 'wine', 'beer', 'sword', 'gun', 'bow', 'staff', 'book', 'phone', 'camera',
  'umbrella', 'glasses', 'hat', 'crown', 'ribbon', 'dress', 'skirt', 'shirt', 'coat', 'jacket',
  'hoodie', 'sweater', 'bikini', 'swimsuit', 'kimono', 'yukata', 'lingerie', 'underwear',
  'panties', 'bra', 'stockings', 'socks', 'shoes', 'boots', 'gloves', 'scarf', 'choker',
  'necklace', 'earrings', 'ring', 'wings', 'tail', 'horns', 'halo', 'veil', 'corset', 'lace',
  'red', 'blue', 'green', 'yellow', 'pink', 'purple', 'white', 'black', 'gold', 'silver',
  'light', 'dark', 'shadow', 'glow', 'sparkle', 'magic', 'heart', 'kiss', 'hug', 'sex',
  'pov', 'selfie', 'portrait', 'closeup', 'full body', 'upper body', 'cowboy shot',
  'sitting', 'standing', 'lying', 'kneeling', 'squatting', 'jumping', 'running', 'walking',
  'flying', 'swimming', 'bathing', 'eating', 'drinking', 'reading', 'writing', 'playing',
  'looking at viewer', 'from behind', 'from above', 'from below', 'from side', 'profile',
  'dutch angle', 'dynamic angle', 'depth of field', 'bokeh', 'lens flare', 'motion blur',
  'autumn', 'winter', 'spring', 'summer', 'christmas', 'halloween', 'valentine', 'wedding',
  'school', 'classroom', 'library', 'cafe', 'restaurant', 'bar', 'office', 'hospital',
  'shrine', 'church', 'castle', 'palace', 'ruins', 'dungeon', 'space', 'cyberpunk',
  'fantasy', 'sci-fi', 'steampunk', 'gothic', 'lolita', 'retro', 'vintage', 'modern',
  'casual', 'formal', 'sport', 'military', 'traditional', 'futuristic', 'medieval',
  'sunset', 'sunrise', 'twilight', 'midnight', 'dawn', 'dusk', 'noon', 'afternoon',
  'evening', 'morning', 'indoors', 'outdoors', 'underwater', 'on bed', 'on floor',
  'futa', 'futanari', 'gyaru', 'yandere', 'tsundere', 'kuudere', 'mesugaki', 'ojou-sama',
  'onee-san', 'imouto', 'nude', 'completely nude', 'complete nude', 'vaginal', 'anal',
  'fellatio', 'paizuri', 'handjob', 'footjob', 'cum', 'sweat', 'saliva', 'tears', 'frown',
  'shy', 'happy', 'angry', 'sad', 'surprised', 'embarrassed', 'blushing', 'smiling',
  'moonlight', 'sunlight', 'campfire', 'stained glass', 'park', 'crosswalk', 'alley',
  'dark fantasy', 'dark theme', 'pose', 'breath', 'coin', 'armband', 'thigh strap',
  'animal hood', 'cat hood', 'cat ears', 'cat gloves', 'cat stockings', 'collar', 'traveler',
]);

function loadCharacterBlacklist() {
  const cacheFile = path.join(CACHE_DIR, 'char_blacklist_v2.json');
  if (fs.existsSync(cacheFile)) {
    return new Set(JSON.parse(fs.readFileSync(cacheFile, 'utf8')));
  }
  const entries = readZipEntries(ATLAS_ZIP, (n) => /^shards\/chars_\d+\.json\.gz$/i.test(n));
  const charSet = new Set();
  for (const [, buf] of entries) {
    const json = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
    for (const r of (Array.isArray(json.records) ? json.records : [])) {
      const ctag = normTag(r[6] || '');
      const series = normTag(r[7] || '');
      if (ctag && ctag.length >= 4 && !SAFE_COMMON_TAGS.has(ctag)) {
        charSet.add(ctag);
        const pIdx = ctag.indexOf(' (');
        if (pIdx > 0) {
          const base = ctag.slice(0, pIdx).trim();
          if (base.includes(' ') && base.length >= 6 && !SAFE_COMMON_TAGS.has(base)) charSet.add(base);
          const parts = base.split(' ');
          if (parts.length === 2 && parts[0].length >= 3 && parts[1].length >= 3) {
            const rev = `${parts[1]} ${parts[0]}`;
            if (!SAFE_COMMON_TAGS.has(rev)) charSet.add(rev);
          }
        }
      }
      if (series && series.length >= 5 && !SAFE_COMMON_TAGS.has(series)) charSet.add(series);
    }
  }
  fs.writeFileSync(cacheFile, JSON.stringify([...charSet]), 'utf8');
  return charSet;
}

async function loadOfficialManifest() {
  const cur = await (await fetch('https://assets.quicktagcloud.com/data/v2/current.json')).json();
  const man = await (await fetch('https://assets.quicktagcloud.com/' + cur.manifest.replace(/^\/+/, ''))).json();
  return { cur, man };
}

async function fetchCasJson(man, logicalPath) {
  const meta = man.files[logicalPath];
  if (!meta) throw new Error(`Missing in manifest: ${logicalPath}`);
  const cachePath = path.join(CACHE_DIR, `${meta.sha256.slice(0, 16)}_${logicalPath.replace(/[\/\\]/g, '_')}`);
  if (fs.existsSync(cachePath)) return JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  const url = `https://assets.quicktagcloud.com/data/objects/sha256/${meta.sha256.slice(0, 2)}/${meta.sha256}.json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${logicalPath}`);
  const txt = await res.text();
  fs.writeFileSync(cachePath, txt, 'utf8');
  return JSON.parse(txt);
}

async function loadArtistBlacklist(man) {
  const artistSet = new Set();
  const SHORT_ALLOW = new Set(['alp', 'ask', 'ixy', 'wlop', 'coge', 'kuro', 'mika', 'dino', 'null', 'pija', 'kano', 'mery', 'chyo']);
  const addArtist = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    let s = normTag(raw).replace(/^artist:\s*/i, '').replace(/^by\s+/i, '').trim();
    if (!s || s.length < 3 || SAFE_COMMON_TAGS.has(s)) return;
    if (!/[0-9()]/.test(s) && !s.includes(' ') && s.length <= 3 && !SHORT_ALLOW.has(s)) return;
    artistSet.add(s);
    const pIdx = s.indexOf(' (');
    if (pIdx > 0) {
      const base = s.slice(0, pIdx).trim();
      if (base.length >= 4 && !SAFE_COMMON_TAGS.has(base)) artistSet.add(base);
    }
  };
  const idx = await fetchCasJson(man, 'artist_index.json');
  for (const ver of Object.values(idx.versions || {})) {
    for (const k of Object.keys(ver.samples || {})) addArtist(k);
  }
  const styles = await fetchCasJson(man, 'artist_styles.json');
  for (const a of (styles.artists || [])) {
    if (a.t) addArtist(a.t);
  }
  for (const extra of [
    'rusellunt', 'mikozin', 'michiking', 'manglife', 'kunaboto', 'typehatena', 'healthyman',
    'ohisashiburi', 'otosama', 'poriuretan', 'muchi maro', 'seura isago', 'betabeet', 'pija',
    'alp', 'ixy', 'loffo', 'shindou (fuguri)', 'shindou', 'takahashi (k2ta7)', 'sohn woohyoung',
  ]) {
    artistSet.add(extra);
  }
  return artistSet;
}

// ---- 2. v3.1 Pure-Content Cleaner (with all DeepSeek & v3 polish fixes) ----
const QUALITY_STYLE_SET = new Set([
  'masterpiece', 'best quality', 'amazing quality', 'great quality', 'high quality', 'good quality',
  'normal quality', 'bad quality', 'low quality', 'worst quality', 'very aesthetic', 'aesthetic',
  'top aesthetic', 'displeasing', 'very displeasing', 'absurdres', 'incredibly absurdres', 'absurdre',
  'highres', 'lowres', 'ultra-detailed', 'ultra detailed', 'extremely detailed', 'hyper detail',
  'hyper detailed', 'highly detailed', 'incredible detail', 'high complexity', 'ultra complexity',
  'medium complexity', 'low complexity', 'detailed', 'detailed background', 'detailed face',
  'detailed hair', 'detailed rendering', 'highly finished', 'unfinished', 'distinct', 'retouched',
  'newest', 'oldest', 'early', 'mid', 'late', 'recent', 'upscaled', 'perfect anatomy', 'bad anatomy',
  'bad anatomym', 'anatomical nonsense', 'bad eyes', 'ugly woman', 'ugly man', 'bad hands', 'blurry',
  'busy art', 'what', 'background', 'standing removed', 'character background', 'character duplicate',
  'no text', 'text', 'watermark', 'signature', 'username', 'logo', 'artist name', 'artist logo',
  'signed', 'speech bubble', 'sound effects', 'sound effects only', 'artist collaboration',
  'pixiv commission', 'commission', 'one-hour drawing challenge', 'location', 'multiple views',
  'multiple shots', 'multiple', 'multiview', 'multiple viewer', '2koma', '3koma',
  'official art', 'official style', 'game cg', 'anime screenshot', 'anime coloring', 'anime style',
  'hentai anime style', 'animated', 'production art', 'key visual', 'promotional art', 'cover art',
  'illustration', 'best illustration', 'simple illustration', 'cinematic illustration',
  'digital illustration', 'novel illustration', 'light novel illustration', 'high-quality digital art',
  'comic', 'toon (style)', 'screen tone', 'screentone',
  'realistic', 'realistic face', 'realistic nose', 'realistic texture', 'photorealistic',
  'hyperrealistic', 'semi-realistic', 'flat color', 'cel shading', 'soft shading', 'impasto',
  'painterly', 'oekaki', 'pixel art', '3d', 'blender (medium)', 'blender', 'vector trace',
  'watercolor (medium)', 'oil painting (medium)', 'colored pencil (medium)', 'acrylic paint (medium)',
  'sketch', 'lineart', 'clean lineart', 'clean line art', 'thick lineart', 'thin lineart',
  'no lineart', 'lineless', 'thick outlines', 'thin outlines', 'soft outlines', 'bold outlines',
  'jaggy lines', 'thick draw lines', 'thick line', 'smooth lines', 'low opacity lines', 'faint lines',
  'hatching (texture)', 'detailed shading', 'expert shading', 'shade', 'monochrome', 'greyscale',
  'retro artstyle', '1990s (style)', '1980s (style)', '2000s (style)', '2010s (style)',
  'best illumination', 'best shadow', 'ray traced reflections', 'detailed light effects',
  'complex lighting', 'sharp highlight', 'specular highlights', 'outer glow', 'bloom', 'drop shadow',
  'colored shadow', 'high contrast', 'low lightness', 'rich colors', 'full color', 'vivid colors',
  'vibrant colors', 'colorful', 'limited palette', 'muted color', 'muted colors', 'pale colors',
  'saturated colors', 'delicate hues', 'excellent color', 'color depth', 'smooth gradients',
  'subtle gradients', 'depthness', 'suitable texture', 'subsurface scattering', 'collagen',
  'detailed skin texture', 'realistic skin texture', 'detailed skin', 'pores', 'glossy skin',
  'glistening skin', 'humid skin', 'shiny skin', 'lustrous skin', 'oil shiny', 'oiled',
  'detailed eyes', 'amazing eyes', 'dot nose', 'thick eyelashes', 'cartoon effect',
  'balance hair colored', 'korean artist', 'chinese artist', 'japanese artist',
  'nsfw', 'nswf', 'sfw', 'general', 'sensitive', 'questionable', 'explicit', 'uncensored', 'censored',
  'score 9', 'score 8 up', 'score 7 up', 'source anime', 'source cartoon', 'source furry',
  'english text', 'japanese text', 'korean text', 'chinese text',
  'very awa', 'awa', 'hd', '4k', '8k', '8k render', '8k image', '8k wallpaper', 'raw photo',
  'alternate costume', 'official alternate hairstyle', 'official alternate costume',
  'alternate hair color', 'cynematic shot', 'command spell', 'head wings', 'white sclera',
  'short face', 'short',
]);

const COUNT_TAGS_SET = new Set([
  '1girl', '1girls', '1boy', '1boys', '2girls', '2boys', '3girls', '3boys', '4girls', '4boys',
  '5girls', '6+girls', 'one girl', 'one boy', 'two girls', 'two boys', '1man', '1woman',
  '2men', '2women', 'multiple girls', 'multiple boys', 'multiple others', 'multiple people',
  'crowd', '1other', '2others', 'solo', 'girl', 'boy', 'solo focus', 'female focus', 'male focus',
  'no humans', 'couple',
]);

const COLOR_WORDS = '(?:blonde|platinum blonde|black|white|silver|grey|gray|brown|light brown|dark brown|red|crimson|scarlet|pink|light pink|hot pink|blue|light blue|dark blue|navy|cyan|aqua|teal|green|light green|dark green|emerald|mint|purple|light purple|dark purple|violet|lavender|orange|yellow|golden|amber|peach|beige|chestnut|auburn|ginger|burgundy|magenta|indigo|turquoise|multicolored|two-tone|split-color|gradient|streaked|colored|tinted|rainbow|pastel|neon|pale|dark|light|bright|deep)';
const HAIR_LEN_MOD = '(?:very\\s+short|short|medium|long|very\\s+long|absurdly\\s+long|ridiculously\\s+long|shoulder-length|waist-length|floor-length|messy|wavy|curly|straight|spiky|fluffy|frizzy|slicked-back|swept|parted|asymmetrical|layered|feathered|bob|hime|pixie|wolf|mullet|afro|dreadlocks|floating|flowing|blown|wet|damp|oily|disheveled|bedhead|unbound|loose|tied|braided|matted)';

const APPEARANCE_RE = new RegExp(
  '^(?:' +
  `(?:${HAIR_LEN_MOD}\\s+)?${COLOR_WORDS}\\s+hair|` +
  `${COLOR_WORDS}\\s+${HAIR_LEN_MOD}\\s+hair|` +
  `${COLOR_WORDS}\\s+inner\\s+hair|` +
  `${HAIR_LEN_MOD}\\s+hair|` +
  `hair\\s+(?:over\\s+(?:one\\s+eye|eyes|shoulder|shoulders)|between\\s+eyes|behind\\s+ear|intakes|flaps|flips|tubes|bun|buns|rings|spread\\s+out|down|up|slicked\\s+back)|` +
  `(?:twintails|low\\s+twintails|short\\s+twintails|long\\s+twintails|ponytail|high\\s+ponytail|low\\s+ponytail|side\\s+ponytail|short\\s+ponytail|braided\\s+ponytail|folded\\s+ponytail|half\\s+updo|updo|topknot|chignon|hair\\s+bun|double\\s+bun|single\\s+bun|side\\s+bun|cone\\s+hair\\s+bun|braid|braids|single\\s+braid|twin\\s+braids|french\\s+braid|crown\\s+braid|side\\s+braid|long\\s+braid|short\\s+braid|front\\s+braid|dutch\\s+braid|ahoge|antenna\\s+hair|cowlick|sidelocks|drill\\s+hair|twin\\s+drills|single\\s+drill|ringlets|bangs|bang|long\\s+bangs|short\\s+bangs|blunt\\s+bangs|parted\\s+bangs|swept\\s+bangs|crossed\\s+bangs|choppy\\s+bangs|asymmetrical\\s+bangs|side-swept\\s+bangs|flipped\\s+hair|hime\\s+cut|bob\\s+cut|bowl\\s+cut|buzz\\s+cut|undercut|forehead|wide\\s+forehead|bald|balding|hair\\s+streaks|colored\\s+inner\\s+hair|multicolored\\s+hair|two-tone\\s+hair|gradient\\s+hair|split-color\\s+hair|ombre\\s+hair|streaked\\s+hair|low-tied\\s+long\\s+hair|one\\s+side\\s+up|two\\s+side\\s+up|quad\\s+tails)|` +
  `${COLOR_WORDS}\\s+eyes?|` +
  `${COLOR_WORDS}\\s+eyelashes|` +
  `(?:heterochromia|mismatched\\s+eyes|multicolored\\s+eyes|gradient\\s+eyes|two-tone\\s+eyes|tsurime|tareme|sanpaku|slit\\s+pupils|long\\s+eyelashes|colored\\s+eyelashes|thick\\s+eyebrows|short\\s+eyebrows|v-shaped\\s+eyebrows|cut\\s+eyebrows|eyebrows\\s+visible\\s+through\\s+hair|mole\\s+under\\s+eye|mole\\s+under\\s+mouth|beauty\\s+mark|freckles)|` +
  `(?:flat\\s+chest|flatchest|small\\s+breasts?|medium\\s+breasts?|large\\s+breasts?|big\\s+breasts?|huge\\s+breasts?|gigantic\\s+breasts?|hyper\\s+breasts?|hanging\\s+breasts?|sagging\\s+breasts?|petite|slender|slender\\s+figure|slim|slim\\s+waist|narrow\\s+waist|skinny|curvy|plump|chubby|voluptuous|small\\s+body|short\\s+body|tall\\s+(?:female|male)|short\\s+(?:female|male)|fat\\s+(?:man|male|female|woman)|muscular(?:\\s+(?:female|male))?|muscle\\s+(?:male|man|female)|toned(?:\\s+(?:male|female))?|abs|wide\\s+hips|thick\\s+thighs|long\\s+legs|loli|shota|child|young\\s+female|adolescent|rib|ribs|pubic\\s+bone)|` +
  `(?:pale\\s+skin|white\\s+skin|fair\\s+skin|tan|tanned|tanlines|dark\\s+skin|deep\\s+skin|dark-skinned|brown\\s+skin|black\\s+skin|olive\\s+skin|blue\\s+skin|green\\s+skin|red\\s+skin|purple\\s+skin|grey\\s+skin|colored\\s+skin)(?:\\s+(?:female|male|girl|boy))?|` +
  `(?:${COLOR_WORDS}\\s+)?halo|` +
  `(?:horse\\s+ears|horse\\s+tail|pointy\\s+ears|long\\s+pointy\\s+ears|elf\\s+ears|sharp\\s+teeth|fang|fangs|skin\\s+fang)` +
  ')$',
  'i'
);

function parseNaiNodes(input) {
  const s = String(input || '').replace(/\r\n/g, '\n').replace(/\n/g, ',');
  let i = 0;
  const len = s.length;
  function parseList(stopMode) {
    const nodes = [];
    let buf = '';
    const flushAtom = () => {
      const t = buf.trim();
      if (t) nodes.push({ type: 'atom', text: t });
      buf = '';
    };
    while (i < len) {
      if (stopMode === 'weight' && s[i] === ':' && s[i + 1] === ':') { flushAtom(); i += 2; return nodes; }
      if (stopMode === 'brace' && s[i] === '}') { flushAtom(); i++; return nodes; }
      if (stopMode === 'bracket' && s[i] === ']') { flushAtom(); i++; return nodes; }
      if (buf.trim() === '') {
        const rest = s.slice(i);
        const wm = rest.match(/^(-?\d+(?:\.\d*)?)::/);
        if (wm) {
          i += wm[0].length;
          const children = parseList('weight');
          nodes.push({ type: 'weight', weight: wm[1].replace(/\.$/, ''), children });
          continue;
        }
      }
      if (s[i] === '{') { if (buf.trim()) flushAtom(); i++; nodes.push({ type: 'brace', children: parseList('brace') }); continue; }
      if (s[i] === '[') { if (buf.trim()) flushAtom(); i++; nodes.push({ type: 'bracket', children: parseList('bracket') }); continue; }
      if (s[i] === ':' && s[i + 1] === ':') { flushAtom(); i += 2; continue; }
      if (s[i] === '}' || s[i] === ']') { flushAtom(); i++; continue; }
      if (s[i] === ',' || s[i] === '，' || s[i] === '、' || s[i] === '；') { flushAtom(); i++; continue; }
      buf += s[i];
      i++;
    }
    flushAtom();
    return nodes;
  }
  return parseList('root');
}

function fixUnbalancedParens(str) {
  let s = str;
  let open = 0, close = 0;
  for (const ch of s) { if (ch === '(') open++; else if (ch === ')') close++; }
  if (open !== close) {
    while (open > close && s.startsWith('(')) { s = s.slice(1).trim(); open--; }
    while (close > open && s.endsWith(')')) { s = s.slice(0, -1).trim(); close--; }
  }
  return s;
}

function shouldDropAtom(rawAtom, ctx) {
  const s = String(rawAtom || '').replace(/^[\s|]+|[\s|]+$/g, '').trim();
  if (!s) return 'empty';
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return 'dangling_number';
  if (/^__.*__$/.test(s) || /__[^_]+__/.test(s)) return 'wildcard_token';
  if (/^text\s*:/i.test(s) || /^[♡♥☆★\s.…!?,]+$/.test(s)) return 'text_noise';
  if (ctx.strictPure && (s.match(/[\u4e00-\u9fff\uac00-\ud7af]/g) || []).length >= 5) return 'cjk_sentence';

  const n = normTag(s);
  if (!n || /^[+\-.,:;!?~*|()]+$/.test(n)) return 'punct';
  if (/^(?:rating|artist|by|style|copyright|copylight)\s*:/i.test(n) || /\b(?:artist|copyright|copylight)\s*:/i.test(n)) return 'meta_prefix';
  if (/^year\s*20\d\d$/i.test(n) || /^20[0-2]\d$/i.test(n)) return 'year';
  if (/^by\s+[a-z0-9_().\- ]{2,40}$/i.test(n)) return 'by_artist';
  if (QUALITY_STYLE_SET.has(n)) return 'quality_style';
  if (ctx.stripCounts && COUNT_TAGS_SET.has(n)) return 'count';
  if (ctx.artistSet.has(n)) return 'artist_dict';
  if (ctx.strictPure && ctx.charSet.has(n)) return 'char_dict';
  if (ctx.stripAppearance && APPEARANCE_RE.test(n)) return 'appearance';
  if (/^(?:best|amazing|ultra|master|high|low|worst|hyper)\s*(?:quality|detailed|detail|res|aesthetic|illustration|shadow|illumination)/.test(n)) return 'quality_fuzzy';
  if (ctx.strictPure && /(?:film photography|analog film|film grain|film tint|desaturated colors|faded and desaturated)/i.test(n)) return 'photo_style';
  if (n.includes(' (')) {
    const base = n.slice(0, n.indexOf(' (')).trim();
    const paren = n.slice(n.indexOf(' (') + 2).replace(/\)$/, '').trim();
    if (ctx.artistSet.has(base) && !SAFE_COMMON_TAGS.has(base)) return 'artist_paren';
    if (ctx.strictPure) {
      if (ctx.charSet.has(base) && !SAFE_COMMON_TAGS.has(base)) return 'char_paren';
      if (ctx.charSet.has(paren) && !SAFE_COMMON_TAGS.has(paren)) return 'series_paren';
      if (/(?:arknights|blue archive|genshin|honkai|zenless|azur lane|fate|hololive|nijisanji|touhou|vocaloid|pokemon|persona|chainsaw man|jujutsu|frieren|bang dream|love live|idolmaster|nikke|wuthering|granblue|umamusume|girls' frontline|kancolle|kantai|overwatch|league of legends|final fantasy|nier|evangelion|re:zero|konosuba|naruto|bleach|one piece|dragon ball|bocchi|lycoris|spy x family|oshi no ko|dandadan|dungeon meshi|magical girl|starlight)/i.test(paren)) {
        return 'char_series_paren';
      }
    }
  }
  return null;
}

function renderCleanNodes(nodes, ctx, inWeight = false, braceDepth = 0) {
  const parts = [];
  for (const node of nodes) {
    if (node.type === 'atom') {
      const cleanRaw = fixUnbalancedParens(node.text.replace(/^[\s|]+|[\s|]+$/g, '').replace(/\.+$/, '').replace(/\s+/g, ' ').trim());
      if (!cleanRaw) continue;
      const reason = shouldDropAtom(cleanRaw, ctx);
      if (reason) {
        ctx.audit[reason] = (ctx.audit[reason] || 0) + 1;
        continue;
      }
      const key = normTag(cleanRaw);
      if (ctx.seen.has(key)) continue;
      ctx.seen.add(key);
      parts.push(cleanRaw);
    } else if (node.type === 'weight') {
      const inner = renderCleanNodes(node.children, ctx, true, braceDepth);
      if (!inner) continue;
      const w = parseFloat(node.weight);
      if (inWeight || !Number.isFinite(w) || w <= 0.3 || w >= 2.3 || Math.abs(w - 1.0) < 0.01) {
        parts.push(inner);
      } else {
        parts.push(`${w}::${inner}::`);
      }
    } else if (node.type === 'brace') {
      const inner = renderCleanNodes(node.children, ctx, inWeight, braceDepth + 1);
      if (!inner) continue;
      parts.push(braceDepth === 0 ? `{${inner}}` : inner);
    } else if (node.type === 'bracket') {
      const inner = renderCleanNodes(node.children, ctx, inWeight, braceDepth + 1);
      if (!inner) continue;
      parts.push(braceDepth === 0 ? `[${inner}]` : inner);
    }
  }
  return parts.join(', ');
}

function determineSlotIdx(pathStr, defaultSlot = 0) {
  if (/画师|画风|各种风格/.test(pathStr)) return 3;
  if (/服饰|服装|穿搭|衣柜/.test(pathStr)) return 1;
  if (/人外|种族/.test(pathStr)) return 4;
  if (/视角|打光|构图|漫画|氛围/.test(pathStr)) return 2;
  return defaultSlot;
}

function detectModeIdx(rawText, cpLen) {
  if (cpLen >= 3) return 3;
  if (cpLen === 2) return 2;
  const low = String(rawText || '').toLowerCase();
  if (/3girls|4girls|multiple girls|multiple boys|3boys|threesome|gangbang/.test(low)) return 3;
  if (/2girls|2boys|1girl,\s*1boy|1boy,\s*1girl|couple|hetero|yuri|yaoi|2cut|sex|vaginal|fellatio|paizuri/.test(low)) return 2;
  if (cpLen === 1 || /1girl|1boy|solo/.test(low)) return 1;
  return 0;
}

function buildShardedPack(dirName, cfg, rawEntries, artistSet, charSet) {
  const shardSize = 1500;
  const paths = [];
  const pathMap = new Map();
  const rows = [];
  const seenIds = new Set();
  const seenDedup = new Set();
  const audit = { strippedCounts: 0, strippedAppearance: 0, strippedArtists: 0, strippedQuality: 0, fixedSyntax: 0, excludedByPath: 0, skippedUnusable: 0, deduped: 0 };

  for (const e of rawEntries) {
    const pathStr = (Array.isArray(e.path) ? e.path.filter(Boolean).join(' / ') : String(e.path || '')).trim() || '未分组';
    if (cfg.excludePathRe && cfg.excludePathRe.test(pathStr)) { audit.excludedByPath++; continue; }

    if (cfg.strictKoreanFilter) {
      const allRaw = [e.tags || '', ...(e.characterPrompts || []).map((c) => (typeof c === 'string' ? c : c?.prompt || ''))].join('\n');
      if ((allRaw.match(/[\uac00-\ud7af]/g) || []).length >= 6) { audit.skippedUnusable++; continue; }
      if ((allRaw.match(/\|/g) || []).length >= 6) { audit.skippedUnusable++; continue; }
      if (/\b(?:limbless|amputee|snuff|guro|gore|decapitation|strangling|choke_hold)\b/i.test(allRaw)) { audit.skippedUnusable++; continue; }
    }

    const slotIdx = determineSlotIdx(pathStr, cfg.defaultSlot || 0);
    if (slotIdx === 3 && !cfg.allowStyleSlot) { audit.excludedByPath++; continue; }

    const rawAudit = {};
    const mainCtx = {
      artistSet,
      charSet,
      strictPure: Boolean(cfg.strictPure),
      stripCounts: Boolean(cfg.stripCounts),
      stripAppearance: slotIdx !== 4,
      audit: rawAudit,
      seen: new Set(),
    };
    const cleanMain = renderCleanNodes(parseNaiNodes(e.tags || ''), mainCtx);

    const charSlots = [];
    for (const cp of (Array.isArray(e.characterPrompts) ? e.characterPrompts : [])) {
      const rawP = typeof cp === 'string' ? cp : (cp?.prompt || '');
      if (cfg.strictKoreanFilter && /\b(?:limbless|stump|gelatin hair|artificial vagina)\b/i.test(rawP)) continue;
      const cCtx = { ...mainCtx, seen: new Set() };
      const cc = renderCleanNodes(parseNaiNodes(rawP), cCtx);
      if (cc) charSlots.push(cc);
    }

    audit.strippedCounts += rawAudit.count || 0;
    audit.strippedAppearance += rawAudit.appearance || 0;
    audit.strippedArtists += (rawAudit.artist_dict || 0) + (rawAudit.artist_paren || 0) + (rawAudit.meta_prefix || 0) + (rawAudit.by_artist || 0);
    audit.strippedQuality += (rawAudit.quality_style || 0) + (rawAudit.quality_fuzzy || 0) + (rawAudit.year || 0);

    const totalCleanLen = (cleanMain + ' ' + charSlots.join(' ')).trim().length;
    if (totalCleanLen < (cfg.minCleanLen || 4)) { audit.skippedUnusable++; continue; }

    const title = String(e.title || `条目 ${rows.length + 1}`).trim();
    const dedupKey = `${title.normalize('NFC')}||${cleanMain.normalize('NFC')}||${charSlots.join('|').normalize('NFC')}`;
    const id = String(e.id || `${cfg.packId}_${rows.length + 1}`).trim();
    if (seenIds.has(id) || seenDedup.has(dedupKey)) { audit.deduped++; continue; }
    seenIds.add(id);
    seenDedup.add(dedupKey);

    let pIdx = pathMap.get(pathStr);
    if (pIdx === undefined) { pIdx = paths.length; pathMap.set(pathStr, pIdx); paths.push(pathStr); }

    const modeIdx = detectModeIdx(e.tags || '', charSlots.length);
    const fullTxt = cleanMain + ' ' + charSlots.join(' ');
    let flags = 0;
    if (e.isNew) flags |= 1;
    if (/\bpov\b/i.test(fullTxt)) flags |= 2;
    if (/[\u4e00-\u9fff\uac00-\ud7af]/.test(fullTxt)) flags |= 4;
    if (slotIdx === 1) flags |= 8;
    if (cfg.model === 'NAI-V4.5' || e._model === 'NAI-V4.5') flags |= 16;

    const aspect = (e.imageWidth && e.imageHeight)
      ? (e.imageWidth > e.imageHeight * 1.15 ? 'landscape' : (e.imageHeight > e.imageWidth * 1.15 ? 'portrait' : 'square'))
      : (/横图|宽屏/.test(title) ? 'landscape' : (/竖图|长图/.test(title) ? 'portrait' : ''));

    // Build relative thumb path matching verified official R2 structure
    let thumb = '';
    const imgName = String(e.image || '').trim();
    if (imgName) {
      const codexPrefix = e.assetCodexId || e._codexId || cfg.codexId;
      if (cfg.thumbMode === 'images_raw') {
        thumb = `${codexPrefix}/${imgName}`;
      } else {
        thumb = `${codexPrefix}/${imgName.replace(/\.(jpg|jpeg|png)$/i, '.webp')}`;
      }
    }

    // Never include noisy raw upstream negative prompts for pure packs (chatu8 has user's own UC)
    const cleanNeg = '';
    rows.push([id, title, pIdx, slotIdx, modeIdx, flags, cleanMain, charSlots, cleanNeg, aspect, thumb]);
  }

  // Write directory + shards strictly compliant with sync_packs.py
  const outDir = path.join(REPO_ROOT, dirName);
  const shardDir = path.join(outDir, 'shards');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(shardDir, { recursive: true });

  const pathCounts = new Array(paths.length).fill(0);
  const l1Map = new Map();
  let newCount = 0;
  let previewCount = 0;
  for (const r of rows) {
    pathCounts[r[2]]++;
    const l1 = paths[r[2]].split(' / ')[0];
    l1Map.set(l1, (l1Map.get(l1) || 0) + 1);
    if (r[5] & 1) newCount++;
    if (r[10]) previewCount++;
  }

  const shardMetas = [];
  for (let idx = 0, off = 0; off < rows.length; idx++, off += shardSize) {
    const chunk = rows.slice(off, off + shardSize);
    const relFile = `shards/egg_${String(idx).padStart(2, '0')}.json.gz`;
    const jsonBuf = Buffer.from(JSON.stringify(chunk), 'utf8');
    const gzBuf = zlib.gzipSync(jsonBuf, { level: 6 });
    fs.writeFileSync(path.join(outDir, relFile), gzBuf);
    const pathIndices = [...new Set(chunk.map((r) => r[2]))].sort((a, b) => a - b);
    shardMetas.push({
      file: relFile,
      index: idx,
      count: chunk.length,
      bytes: gzBuf.length,
      pathIndices,
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const manifest = {
    schema: 'egg-sharded-v2',
    indexVersion: 2,
    packId: cfg.packId,
    name: cfg.name,
    model: cfg.model,
    version: cfg.version,
    updatedAt: today,
    count: rows.length,
    newCount,
    previewCount,
    hasPreviews: previewCount > 0,
    shardSize,
    assetBaseUrl: cfg.assetBaseUrl,
    pathCounts,
    l1Counts: [...l1Map.entries()].map(([name, count]) => ({ name, count })),
    uiDefaults: {
      blurByDefault: true,
      perImageToggle: true,
      blurRadiusPx: 22,
    },
    credits: cfg.credits,
    audit,
    paths,
    shards: shardMetas,
  };
  fs.writeFileSync(path.join(outDir, 'egg_manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Built pack [${dirName}]: ${rows.length} entries, ${paths.length} paths, ${shardMetas.length} shard(s), previews=${previewCount}`);
  return { manifest, rows };
}

// ---- 3. Extract all normalized English atomic tags from all packs in repo to build pruned tag_zh_dict.json.gz ----
function collectAllNormalizedTagsFromRepo() {
  const usedTags = new Set();
  const extractFromStr = (str) => {
    if (!str) return;
    const nodes = parseNaiNodes(str);
    const walk = (list) => {
      for (const n of list) {
        if (n.type === 'atom') {
          const clean = n.text.replace(/^[\s|]+|[\s|]+$/g, '').replace(/\.+$/, '').trim();
          const norm = normTag(clean);
          if (norm && norm.length >= 2 && /[a-z]/.test(norm)) {
            usedTags.add(norm);
            // Also index without target#/source#/mutual# prefix so NAI interaction tags translate too!
            const hashIdx = norm.indexOf('#');
            if (hashIdx > 0 && hashIdx < 8) usedTags.add(norm.slice(hashIdx + 1).trim());
          }
        } else if (n.children) {
          walk(n.children);
        }
      }
    };
    walk(nodes);
  };

  for (const dirent of fs.readdirSync(REPO_ROOT, { withFileTypes: true })) {
    if (!dirent.isDirectory() || dirent.name.startsWith('.') || ['inbox', 'scripts', 'tests', 'dict'].includes(dirent.name)) continue;
    const mfPath = path.join(REPO_ROOT, dirent.name, 'egg_manifest.json');
    if (!fs.existsSync(mfPath)) continue;
    const mf = JSON.parse(fs.readFileSync(mfPath, 'utf8'));
    for (const s of (mf.shards || [])) {
      const gz = fs.readFileSync(path.join(REPO_ROOT, dirent.name, s.file));
      const rows = JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
      for (const r of rows) {
        extractFromStr(r[6] || '');
        if (Array.isArray(r[7])) r[7].forEach(extractFromStr);
      }
    }
  }
  return usedTags;
}

async function buildPrunedTagZhDict(man, usedTags, releaseId) {
  const zhBooks = [
    'tag_zh/core.json',
    'tag_zh/suozhang.json',
    'tag_zh/suozhang_r18.json',
    'tag_zh/suozhang_nai5.json',
    'tag_zh/suozhang_nai5_r18.json',
    'tag_zh/mengshen_r18.json',
    'tag_zh/nai5_community_pack.json',
    'tag_zh/nai45_community_pack.json',
    'tag_zh/composition_style.json',
  ];
  const mergedD = {}; // manual + standard dictionary
  const mergedA = {}; // AI fallback

  for (const book of zhBooks) {
    if (!man.files[book]) continue;
    const data = await fetchCasJson(man, book);
    for (const [k, v] of Object.entries(data.a || {})) {
      const nk = normTag(k);
      if (usedTags.has(nk) && typeof v === 'string' && v.trim() && !mergedA[nk]) {
        mergedA[nk] = v.trim();
      }
    }
    for (const [k, v] of Object.entries(data.d || {})) {
      const nk = normTag(k);
      if (usedTags.has(nk) && typeof v === 'string' && v.trim()) {
        mergedD[nk] = v.trim();
      }
    }
    for (const [k, v] of Object.entries(data.m || {})) {
      const nk = normTag(k);
      if (usedTags.has(nk) && typeof v === 'string' && v.trim()) {
        mergedD[nk] = v.trim();
      }
    }
  }
  // Remove duplicates from A that already exist in D
  for (const k of Object.keys(mergedD)) delete mergedA[k];

  const dictObj = {
    schema: 1,
    d: mergedD,
    a: mergedA,
  };
  const dictDir = path.join(REPO_ROOT, 'dict');
  fs.mkdirSync(dictDir, { recursive: true });
  const rawJson = Buffer.from(JSON.stringify(dictObj), 'utf8');
  const gz = zlib.gzipSync(rawJson, { level: 9 });
  fs.writeFileSync(path.join(dictDir, 'tag_zh_dict.json.gz'), gz);

  const dCount = Object.keys(mergedD).length;
  const aCount = Object.keys(mergedA).length;
  const meta = {
    schema: 1,
    updatedAt: new Date().toISOString().slice(0, 10),
    codexRelease: releaseId,
    usedUniqueTags: usedTags.size,
    translatedDictCount: dCount,
    translatedAiCount: aCount,
    totalTranslated: dCount + aCount,
    coveragePct: Number((((dCount + aCount) / Math.max(1, usedTags.size)) * 100).toFixed(1)),
    gzipBytes: gz.length,
    rawBytes: rawJson.length,
    file: 'dict/tag_zh_dict.json.gz',
    credits: {
      note: '仅用于前端界面中文释义展示，绝不发送到生图提示词。标准词库源自 Auto-NovelAI-Refactor（GPL-3.0）与 Danbooru 标签体系，长尾词条中文整理源自法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）。',
      sources: [
        { name: '法典图鉴 · NovelAI Tag Atlas', url: 'https://novelai.quicktagcloud.com/' },
        { name: 'Auto-NovelAI-Refactor (GPL-3.0)', url: 'https://github.com/zhulinyv/Auto-NovelAI-Refactor' },
      ],
    },
  };
  fs.writeFileSync(path.join(dictDir, 'tag_zh_meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
  console.log(`Built pruned Chinese tag dict: ${dCount} dict + ${aCount} ai = ${dCount + aCount}/${usedTags.size} (${meta.coveragePct}%), gzip=${(gz.length / 1024).toFixed(1)} KB`);
}

(async () => {
  const charSet = loadCharacterBlacklist();
  const { cur, man } = await loadOfficialManifest();
  const artistSet = await loadArtistBlacklist(man);
  console.log(`Loaded blacklists: chars=${charSet.size}, artists=${artistSet.size}, release=${cur.release}`);

  // 1. 所长 N5 常规 + 色色合集
  const szN5 = await fetchCasJson(man, 'suozhang_nai5.json');
  const szN5R18 = await fetchCasJson(man, 'suozhang_nai5_r18.json');
  const szN5Entries = [
    ...(szN5.entries || []).map((e) => ({ ...e, _codexId: 'suozhang_nai5', _model: 'NAI-V5', path: ['戒红所 · N5常规', ...(e.path || [])] })),
    ...(szN5R18.entries || []).map((e) => ({ ...e, _codexId: 'suozhang_nai5_r18', _model: 'NAI-V5', path: ['戒红所 · N5色色', ...(e.path || [])] })),
  ];
  buildShardedPack('suozhang_n5', {
    packId: 'codex_suozhang_n5',
    codexId: 'suozhang_nai5',
    name: '一般所长（戒红所） · N5常规+色色法典（2026.11.30）',
    model: 'NAI-V5',
    version: szN5.version || '2026.11.30',
    assetBaseUrl: 'https://assets.quicktagcloud.com/cards/',
    thumbMode: 'cards_webp',
    excludePathRe: /(?:编纂者常用画师组|编纂者OC|各种风格|画风搜集|质量词|r18g|重口)/i,
    strictPure: false,
    stripCounts: false,
    minCleanLen: 4,
    credits: {
      authors: ['一般所长（戒红所）'],
      contributors: ['Enter（法典图鉴整理）'],
      sourceTitle: '法典图鉴 · 所长 N5 常规 + 色色法典',
      sourceUrl: 'https://novelai.quicktagcloud.com/?c=suozhang_nai5',
      note: '原法典内容与例图版权归原作者一般所长（戒红所）所有，整理来源：法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）。本分片包仅做通用化清洗与分发。',
    },
  }, szN5Entries, artistSet, charSet);

  // 2. 梦神 · 涩涩法典
  const msR18 = await fetchCasJson(man, 'mengshen_r18.json');
  const msEntries = (msR18.entries || []).map((e) => ({
    ...e,
    _codexId: 'mengshen_r18',
    _model: 'NAI-V4.5',
    path: ['梦神 · 涩涩法典', ...(e.path || [])],
  }));
  buildShardedPack('mengshen_r18', {
    packId: 'codex_mengshen_r18',
    codexId: 'mengshen_r18',
    name: '梦神 · 涩涩法典（纯动作标签精选）',
    model: 'NAI-V4.5/V5通用',
    version: '2026.12.08-codex',
    assetBaseUrl: 'https://assets.quicktagcloud.com/images/',
    thumbMode: 'images_raw',
    strictPure: false,
    stripCounts: false,
    minCleanLen: 4,
    credits: {
      authors: ['梦神'],
      contributors: ['无间的种（配图数据提供）', 'Enter（法典图鉴整理）'],
      sourceTitle: '法典图鉴 · 梦神涩涩法典',
      sourceUrl: 'https://novelai.quicktagcloud.com/?c=mengshen_r18',
      note: '原法典版权归原作者梦神（数据维护）及无间的种（配图提供）所有，整理来源：法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）与 prompt-vault-gallery。',
    },
  }, msEntries, artistSet, charSet);

  // 3. 韩网精选图包 · 纯内容清洗版（严格剔除共创、画风、杂图、R18G、韩文漫画）
  const n5Pack = await fetchCasJson(man, 'nai5_community_pack.json');
  const n45Pack = await fetchCasJson(man, 'nai45_community_pack.json');
  const krEntries = [
    ...(n5Pack.entries || [])
      .filter((e) => e.path?.[0] === '所长 · N5韩网图包' && !e.path.includes('R18G'))
      .map((e) => ({ ...e, _codexId: 'nai5_community_pack', _model: 'NAI-V5' })),
    ...(n5Pack.entries || [])
      .filter((e) => e.path?.[0] === '梦神 · N5社区图包' && e.path?.[1] !== '𝑨𝒂𝒂𝒍𝒊𝒄𝒆.𝒆𝒙𝒆')
      .map((e) => ({ ...e, _codexId: 'nai5_community_pack', _model: 'NAI-V5', path: ['梦神 · N5韩网整理', ...(e.path || []).slice(1)] })),
    ...(n45Pack.entries || [])
      .filter((e) => e.path?.[0] === '梦神 · 社区图包' && !e.path.includes('R18G'))
      .map((e) => ({ ...e, _codexId: e.assetCodexId || 'mengshen_pack', _model: 'NAI-V4.5', path: ['梦神 · V4.5韩网精选', ...(e.path || []).slice(1)] })),
  ];
  buildShardedPack('korean_packs_pure', {
    packId: 'codex_korean_packs_pure',
    codexId: 'nai5_community_pack',
    name: '所长 & 梦神 · 韩网精选图包（纯内容去画师换角版）',
    model: 'NAI-V4.5/V5通用',
    version: n5Pack.version || '2026.11.12',
    assetBaseUrl: 'https://assets.quicktagcloud.com/cards/',
    thumbMode: 'cards_webp',
    strictKoreanFilter: true,
    strictPure: true,
    stripCounts: true,
    minCleanLen: 12,
    credits: {
      authors: ['一般所长（戒红所）', '梦神'],
      contributors: ['Enter（法典图鉴整理）', '韩网原图作者社区'],
      sourceTitle: '法典图鉴 · V5 / V4.5 韩网精选图包（纯内容清洗版）',
      sourceUrl: 'https://novelai.quicktagcloud.com/?c=nai5_community_pack',
      note: '素材整理自所长（韩网N5作品筛选整理1–10）与梦神（N5/V4.5韩网精选整理），来源站点：法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）。本包已通过双黑名单清洗去除画师串、画风质量词与原角色外貌，仅保留服装/场景/动作/构图/互动用于通用换角，版权归各原作者与整理者所有。',
    },
  }, krEntries, artistSet, charSet);

  // 4. 凉夏之夜 · 构图风格
  const comp = await fetchCasJson(man, 'composition_style.json');
  const compEntries = (comp.entries || []).map((e) => ({
    ...e,
    _codexId: 'composition_style',
    _model: 'NAI-V4.5',
    path: ['凉夏之夜 · 构图风格', ...(e.path || [])],
  }));
  buildShardedPack('composition_style', {
    packId: 'codex_composition_style',
    codexId: 'composition_style',
    name: '凉夏之夜 · 构图风格（镜头与场景氛围串）',
    model: '通用',
    version: comp.version || '2025.10.19',
    assetBaseUrl: 'https://assets.quicktagcloud.com/cards/',
    thumbMode: 'cards_webp',
    defaultSlot: 2,
    strictPure: false,
    stripCounts: false,
    minCleanLen: 4,
    credits: {
      authors: ['凉夏之夜'],
      contributors: ['Enter（法典图鉴整理）'],
      sourceTitle: '法典图鉴 · 构图风格（场景串）',
      sourceUrl: 'https://novelai.quicktagcloud.com/?c=composition_style',
      note: '原词条与例图版权归原作者凉夏之夜所有，整理来源：法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）。',
    },
  }, compEntries, artistSet, charSet);

  // 5. Build shared pruned Chinese tag dictionary covering ALL packs in egg-sharded-v2-
  const usedTags = collectAllNormalizedTagsFromRepo();
  await buildPrunedTagZhDict(man, usedTags, cur.release);
})();
