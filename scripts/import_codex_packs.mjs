import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const REPO_ROOT = 'E:\\Antigravity\\projects\\egg-sharded-v2-';
const ATLAS_ZIP = 'E:\\同人图鉴\\同人图鉴_v5.35.0_系列作限定简称数据化终版_云端更新包.zip';
const CACHE_DIR = 'C:\\Users\\18825\\.gemini\\antigravity\\brain\\dc67a645-a736-4e6d-8d20-56e261af116d\\scratch\\codex_cache';
// 词条级 row[11] zhMap + row[12] note 版本后缀（用于触发前端 egg-storage.js 云端增量更新检测）
const ZH_MAP_VERSION_SUFFIX = '-zh2';
// 同人图鉴外貌标签纳入 AI 白名单的最低角色出现频次（服装库标签全量纳入）
const ATLAS_CHAR_TAG_MIN_FREQ = 2;
// row[11] 单条释义最大字符数上限，防止异常长说明撑爆分片
const MAX_ZH_MAP_VALUE_LEN = 120;
// row[12] 原作者效果备注最大字符数上限
const MAX_ENTRY_NOTE_LEN = 600;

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

// 扫描本地同人图鉴 ZIP 里的服装库（全量）+ 角色外貌正文高频英文标签（>=2次），生成词典白名单
function loadAtlasTagWhitelist(charSet) {
  const cacheFile = path.join(CACHE_DIR, 'atlas_tag_whitelist_v1.json');
  if (fs.existsSync(cacheFile)) {
    return new Set(JSON.parse(fs.readFileSync(cacheFile, 'utf8')));
  }
  const whitelist = new Set();
  if (!fs.existsSync(ATLAS_ZIP)) {
    console.warn(`[warn] ATLAS_ZIP not found, skip atlas whitelist: ${ATLAS_ZIP}`);
    return whitelist;
  }

  const charFreq = new Map();
  const entries = readZipEntries(ATLAS_ZIP, (n) => (
    /^shards\/(?:chars|outfits)_\d+\.json\.gz$/i.test(n)
    || /^(?:outfits|chars)\.json(?:\.gz)?$/i.test(n)
  ));

  const decodeBuf = (name, buf) => {
    const raw = name.toLowerCase().endsWith('.gz') ? zlib.gunzipSync(buf) : buf;
    return JSON.parse(raw.toString('utf8'));
  };

  for (const [name, buf] of entries) {
    let json;
    try {
      json = decodeBuf(name, buf);
    } catch {
      continue;
    }
    const isOutfitFile = /outfits/i.test(name);
    const outfitList = Array.isArray(json.outfits) ? json.outfits : (isOutfitFile && Array.isArray(json.records) ? json.records : []);
    for (const o of outfitList) {
      if (!Array.isArray(o) || typeof o[3] !== 'string' || !o[3].trim()) continue;
      for (const nk of extractNormalizedAtomsFromStr(o[3])) {
        if (!charSet.has(nk)) whitelist.add(nk);
      }
    }
    if (!isOutfitFile && Array.isArray(json.records)) {
      for (const r of json.records) {
        if (!Array.isArray(r) || typeof r[3] !== 'string' || !r[3].trim()) continue;
        const seenInRow = new Set();
        for (const nk of extractNormalizedAtomsFromStr(r[3])) {
          if (charSet.has(nk) || seenInRow.has(nk)) continue;
          seenInRow.add(nk);
          charFreq.set(nk, (charFreq.get(nk) || 0) + 1);
        }
      }
    }
  }

  for (const [nk, cnt] of charFreq.entries()) {
    if (cnt >= ATLAS_CHAR_TAG_MIN_FREQ) whitelist.add(nk);
  }

  fs.writeFileSync(cacheFile, JSON.stringify([...whitelist]), 'utf8');
  console.log(`Built atlas tag whitelist from ZIP: ${whitelist.size} tags (cached -> ${path.basename(cacheFile)})`);
  return whitelist;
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

// 从任意 NAI 提示词中提取归一化英文原子标签（同时剥离 target#/source#/mutual# 前缀）
function extractNormalizedAtomsFromStr(str) {
  const out = [];
  if (!str) return out;
  const nodes = parseNaiNodes(str);
  const walk = (list) => {
    for (const n of list) {
      if (n.type === 'atom') {
        const clean = n.text.replace(/^[\s|]+|[\s|]+$/g, '').replace(/\.+$/, '').trim();
        const norm = normTag(clean);
        if (norm && norm.length >= 2 && /[a-z]/.test(norm)) {
          out.push(norm);
          const hashIdx = norm.indexOf('#');
          if (hashIdx > 0 && hashIdx < 8) {
            const stripped = norm.slice(hashIdx + 1).trim();
            if (stripped && stripped.length >= 2 && /[a-z]/.test(stripped)) out.push(stripped);
          }
        }
      } else if (n.children) {
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return out;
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

// ---- 2.5. 法典站词典加载、noteTemplates 解析 & 词条级稀疏差异 zhMap / note 提取 ----
// 解析法典 entry.note（支持纯字符串或 [tplIdx, arg1, arg2, ...] 模板引用）
function resolveEntryNote(rawNote, noteTemplates) {
  if (rawNote === null || rawNote === undefined || rawNote === '') return '';
  let resolved = '';
  if (typeof rawNote === 'string') {
    resolved = rawNote;
  } else if (Array.isArray(rawNote) && rawNote.length > 0 && Array.isArray(noteTemplates)) {
    const tplIdx = Number(rawNote[0]);
    const tpl = Number.isInteger(tplIdx) ? noteTemplates[tplIdx] : null;
    if (Array.isArray(tpl)) {
      let out = '';
      for (let i = 0; i < tpl.length; i++) {
        out += String(tpl[i] ?? '');
        if (i + 1 < rawNote.length) out += String(rawNote[i + 1] ?? '');
      }
      resolved = out;
    } else if (typeof tpl === 'string') {
      let out = tpl;
      for (let i = 1; i < rawNote.length; i++) {
        out = out.replace(`{${i - 1}}`, String(rawNote[i] ?? ''));
      }
      resolved = out;
    }
  }
  const clean = String(resolved || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  return clean.length > MAX_ENTRY_NOTE_LEN ? `${clean.slice(0, MAX_ENTRY_NOTE_LEN - 1)}…` : clean;
}

async function loadCodexTagZhContext(man) {
  // 优先加载 tag_zh/core.json 及其声明的 shards，再自动吸纳 manifest 里其余全部 tag_zh/*.json（跳过 search-v1）
  const coreData = man.files['tag_zh/core.json'] ? await fetchCasJson(man, 'tag_zh/core.json') : null;
  const declaredShards = Array.isArray(coreData?.shards)
    ? coreData.shards.map((s) => `tag_zh/${String(s).replace(/^tag_zh\//, '').replace(/\.json$/i, '')}.json`)
    : [];
  const allManifestBooks = Object.keys(man.files || {})
    .filter((f) => f.startsWith('tag_zh/') && f.endsWith('.json') && !f.includes('search-v1/'))
    .sort();
  const zhBooks = [...new Set([
    ...(coreData ? ['tag_zh/core.json'] : []),
    ...declaredShards.filter((b) => man.files[b]),
    ...allManifestBooks,
  ])];

  // 严格分层存储：保证 法典手工 m > 法典标准 d（含 core.json + 全部 shards）
  const globalDMap = new Map();
  const globalMMap = new Map();
  const packZhMaps = new Map();   // codexId -> { m: Map, d: Map, a: Map }
  const bookPayloads = [];        // 供 buildPrunedTagZhDict 复用，避免重复读取

  for (const book of zhBooks) {
    if (!man.files[book]) continue;
    const data = (book === 'tag_zh/core.json' && coreData) ? coreData : await fetchCasJson(man, book);
    bookPayloads.push({ book, data });

    const codexId = book.replace(/^tag_zh\//, '').replace(/\.json$/i, '');
    const mMap = new Map();
    const dMap = new Map();
    const aMap = new Map();

    for (const [k, v] of Object.entries(data.a || {})) {
      const nk = normTag(k);
      if (nk && typeof v === 'string' && v.trim()) aMap.set(nk, v.trim());
    }
    for (const [k, v] of Object.entries(data.d || {})) {
      const nk = normTag(k);
      if (nk && typeof v === 'string' && v.trim()) {
        const val = v.trim();
        dMap.set(nk, val);
        if (!globalDMap.has(nk)) globalDMap.set(nk, val);
      }
    }
    for (const [k, v] of Object.entries(data.m || {})) {
      const nk = normTag(k);
      if (nk && typeof v === 'string' && v.trim()) {
        const val = v.trim();
        mMap.set(nk, val);
        globalMMap.set(nk, val);
      }
    }
    packZhMaps.set(codexId, { m: mMap, d: dMap, a: aMap });
  }

  // 合成权威法典词表（m 严格覆盖 d），并缓存到 CACHE_DIR 供 build_danbooru_tag_bank.mjs 复用
  const globalStdMap = new Map(globalDMap);
  for (const [nk, val] of globalMMap.entries()) {
    globalStdMap.set(nk, val);
  }
  const codexDmCachePath = path.join(CACHE_DIR, 'codex_dm_priority_v1.json');
  fs.writeFileSync(codexDmCachePath, JSON.stringify({
    m: Object.fromEntries(globalMMap),
    d: Object.fromEntries(globalDMap),
  }), 'utf8');

  console.log(`Loaded codex tag_zh context: ${bookPayloads.length} books, m=${globalMMap.size}, d=${globalDMap.size}, merged(m>d)=${globalStdMap.size}`);
  return { globalStdMap, globalDMap, globalMMap, packZhMaps, bookPayloads };
}

function sanitizeZhValue(rawVal, nk) {
  if (typeof rawVal !== 'string') return '';
  const v = rawVal.replace(/\s+/g, ' ').trim();
  if (!v || v.length > MAX_ZH_MAP_VALUE_LEN) return '';
  if (!/[\u4e00-\u9fff]/.test(v)) return '';
  if (normTag(v) === nk) return '';
  return v;
}

// 为单条彩蛋构建稀疏差异 zhMap（仅存通用标准词典没有或存在专属语境差异的映射，防止分片膨胀）
function buildEntryZhMap(e, cleanMain, charSlots, zhCtx, fallbackCodexId) {
  const zhMap = {};
  const atoms = [];
  const atomSet = new Set();
  for (const str of [cleanMain, ...(Array.isArray(charSlots) ? charSlots : [])]) {
    for (const nk of extractNormalizedAtomsFromStr(str)) {
      if (!atomSet.has(nk)) {
        atomSet.add(nk);
        atoms.push(nk);
      }
    }
  }
  if (!atoms.length) return null;

  const globalStdMap = zhCtx?.globalStdMap || new Map();

  // 1) 优先提取法典原词条自带的专属映射字段（兼容对象或按 token 顺序数组）
  const rawExplicit = e?.zhMap || e?.zhTags || e?.tagZh || e?.translations || null;
  if (rawExplicit && typeof rawExplicit === 'object') {
    if (Array.isArray(rawExplicit)) {
      for (let i = 0; i < Math.min(atoms.length, rawExplicit.length); i++) {
        const nk = atoms[i];
        const val = sanitizeZhValue(rawExplicit[i], nk);
        if (!val) continue;
        const stdZh = globalStdMap.get(nk);
        if (!stdZh || stdZh !== val) zhMap[nk] = val;
      }
    } else {
      for (const [k, v] of Object.entries(rawExplicit)) {
        const nk = normTag(k);
        if (!nk || !atomSet.has(nk)) continue;
        const val = sanitizeZhValue(v, nk);
        if (!val) continue;
        const stdZh = globalStdMap.get(nk);
        if (!stdZh || stdZh !== val) zhMap[nk] = val;
      }
    }
  }

  // 2) 从所属分包的 tag_zh/<codexId>.json 提取：
  //    a) 与通用标准词典存在语境差异的手工/分包释义；
  //    b) 通用标准词典 d 缺失的分包专属长句/长尾释义（packZh.a）
  if (zhCtx?.packZhMaps) {
    const candidateCodexIds = [...new Set([
      e?._zhCodexId,
      e?._codexId,
      e?.assetCodexId,
      fallbackCodexId,
    ].filter(Boolean))];
    const books = candidateCodexIds
      .map((cid) => zhCtx.packZhMaps.get(cid))
      .filter(Boolean);

    for (const nk of atoms) {
      if (Object.prototype.hasOwnProperty.call(zhMap, nk)) continue;
      const stdZh = globalStdMap.get(nk);
      let candZh = '';
      for (const bk of books) {
        candZh = bk.m.get(nk) || bk.d.get(nk) || bk.a.get(nk) || '';
        if (candZh) break;
      }
      const val = sanitizeZhValue(candZh, nk);
      if (!val) continue;
      // 稀疏差异写入：通用标准词典已有完全一致译文时绝不重复写入分片
      if (!stdZh || stdZh !== val) {
        zhMap[nk] = val;
      }
    }
  }

  return Object.keys(zhMap).length > 0 ? zhMap : null;
}

function buildShardedPack(dirName, cfg, rawEntries, artistSet, charSet, zhCtx = null) {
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
    // row[11]: 词条级稀疏差异中文释义映射（仅前端展示，绝不进入生图提示词）
    const zhMap = zhCtx ? buildEntryZhMap(e, cleanMain, charSlots, zhCtx, cfg.codexId) : null;
    // row[12]: 原作者效果备注（已展开 noteTemplates；仅前端详情/摸鱼台展示，绝不进入生图提示词）
    const resolvedNote = resolveEntryNote(e.note, e._noteTemplates || cfg.noteTemplates);

    if (resolvedNote) {
      rows.push([id, title, pIdx, slotIdx, modeIdx, flags, cleanMain, charSlots, cleanNeg, aspect, thumb, zhMap || null, resolvedNote]);
    } else if (zhMap) {
      rows.push([id, title, pIdx, slotIdx, modeIdx, flags, cleanMain, charSlots, cleanNeg, aspect, thumb, zhMap]);
    } else {
      rows.push([id, title, pIdx, slotIdx, modeIdx, flags, cleanMain, charSlots, cleanNeg, aspect, thumb]);
    }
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
  let zhMapCount = 0;
  let zhMapPairCount = 0;
  let noteCount = 0;
  for (const r of rows) {
    pathCounts[r[2]]++;
    const l1 = paths[r[2]].split(' / ')[0];
    l1Map.set(l1, (l1Map.get(l1) || 0) + 1);
    if (r[5] & 1) newCount++;
    if (r[10]) previewCount++;
    if (r[11] && typeof r[11] === 'object') {
      zhMapCount++;
      zhMapPairCount += Object.keys(r[11]).length;
    }
    if (typeof r[12] === 'string' && r[12].trim()) {
      noteCount++;
    }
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
  const baseVer = String(cfg.version || today).trim();
  const nextVersion = ((zhMapCount > 0 || noteCount > 0) && !/-zh\d+$/i.test(baseVer))
    ? `${baseVer}${ZH_MAP_VERSION_SUFFIX}`
    : baseVer;

  const manifest = {
    schema: 'egg-sharded-v2',
    indexVersion: 2,
    packId: cfg.packId,
    name: cfg.name,
    model: cfg.model,
    version: nextVersion,
    updatedAt: today,
    count: rows.length,
    newCount,
    previewCount,
    hasPreviews: previewCount > 0,
    zhMapCount,
    zhMapPairCount,
    hasZhMap: zhMapCount > 0,
    zhMapSchema: 1,
    zhMapMode: 'sparse-diff',
    noteCount,
    hasNotes: noteCount > 0,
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
  console.log(`Built pack [${dirName}]: ${rows.length} entries, ${paths.length} paths, ${shardMetas.length} shard(s), previews=${previewCount}, zhMap=${zhMapCount} (${zhMapPairCount} pairs), notes=${noteCount}, ver=${nextVersion}`);
  return { manifest, rows };
}

// ---- 3. Extract all normalized English atomic tags from all packs in repo to build expanded tag_zh_dict.json.gz ----
function collectAllNormalizedTagsFromRepo() {
  const usedTags = new Set();
  const extractFromStr = (str) => {
    for (const nk of extractNormalizedAtomsFromStr(str)) {
      usedTags.add(nk);
    }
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

async function buildPrunedTagZhDict(man, usedTags, releaseId, atlasWhitelist = new Set(), zhCtx = null) {
  const ctx = zhCtx || await loadCodexTagZhContext(man);
  // 严格保证优先级：法典手工 m > 法典标准 d（全量保留，不受 usedTags 裁剪）> AI 补全 a（彩蛋 + 同人图鉴白名单）
  const mergedD = Object.fromEntries(ctx.globalStdMap);
  const mergedA = {};

  const aiKeepSet = new Set(usedTags);
  for (const nk of atlasWhitelist) aiKeepSet.add(nk);

  for (const { data } of ctx.bookPayloads) {
    for (const [k, v] of Object.entries(data.a || {})) {
      const nk = normTag(k);
      if (nk && aiKeepSet.has(nk) && typeof v === 'string' && v.trim()
        && !Object.prototype.hasOwnProperty.call(mergedD, nk) && !mergedA[nk]) {
        mergedA[nk] = v.trim();
      }
    }
  }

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

  // 严格按彩蛋包实际使用的 usedTags 计算真实覆盖率
  let eggCovered = 0;
  for (const nk of usedTags) {
    if (Object.prototype.hasOwnProperty.call(mergedD, nk) || Object.prototype.hasOwnProperty.call(mergedA, nk)) {
      eggCovered++;
    }
  }

  const metaPath = path.join(dictDir, 'tag_zh_meta.json');
  const prevMeta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : {};

  const dCount = Object.keys(mergedD).length;
  const aCount = Object.keys(mergedA).length;
  const meta = {
    schema: 1,
    updatedAt: new Date().toISOString().slice(0, 10),
    codexRelease: releaseId,
    priorityOrder: ['codex_manual_m', 'codex_dict_d', 'ffdkj_danbooru', 'codex_ai_a'],
    usedUniqueTags: usedTags.size,
    eggCoveredTags: eggCovered,
    codexManualCount: ctx.globalMMap.size,
    codexDictCount: ctx.globalDMap.size,
    atlasWhitelistCount: atlasWhitelist.size,
    translatedDictCount: dCount,
    translatedAiCount: aCount,
    totalTranslated: dCount + aCount,
    coveragePct: Number(((eggCovered / Math.max(1, usedTags.size)) * 100).toFixed(1)),
    gzipBytes: gz.length,
    rawBytes: rawJson.length,
    file: 'dict/tag_zh_dict.json.gz',
    credits: {
      note: '仅用于前端界面中文释义与摸鱼台中文找标签，绝不发送中文到生图提示词。优先采用法典图鉴手工校对与标准词库（https://novelai.quicktagcloud.com/，站长 Enter），融合 Auto-NovelAI-Refactor（GPL-3.0）与 Danbooru 标签体系。',
      sources: [
        { name: '法典图鉴 · NovelAI Tag Atlas', url: 'https://novelai.quicktagcloud.com/' },
        { name: 'Auto-NovelAI-Refactor (GPL-3.0)', url: 'https://github.com/zhulinyv/Auto-NovelAI-Refactor' },
      ],
    },
    ...(prevMeta.curatedTagBank ? { curatedTagBank: prevMeta.curatedTagBank } : {}),
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  console.log(`Built expanded Chinese tag dict: ${dCount} dict(m=${ctx.globalMMap.size} > d=${ctx.globalDMap.size}) + ${aCount} ai = ${dCount + aCount} total | egg coverage=${eggCovered}/${usedTags.size} (${meta.coveragePct}%) | atlasWhitelist=${atlasWhitelist.size} | gzip=${(gz.length / 1024).toFixed(1)} KB`);
}

(async () => {
  const charSet = loadCharacterBlacklist();
  const atlasWhitelist = loadAtlasTagWhitelist(charSet);
  const { cur, man } = await loadOfficialManifest();
  const artistSet = await loadArtistBlacklist(man);
  const zhCtx = await loadCodexTagZhContext(man);
  console.log(`Loaded blacklists: chars=${charSet.size}, artists=${artistSet.size}, atlasWhitelist=${atlasWhitelist.size}, release=${cur.release}`);

  // 1. 所长 N5 常规 + 色色合集
  const szN5 = await fetchCasJson(man, 'suozhang_nai5.json');
  const szN5R18 = await fetchCasJson(man, 'suozhang_nai5_r18.json');
  const szN5Entries = [
    ...(szN5.entries || []).map((e) => ({ ...e, _codexId: 'suozhang_nai5', _model: 'NAI-V5', _noteTemplates: szN5.noteTemplates, path: ['戒红所 · N5常规', ...(e.path || [])] })),
    ...(szN5R18.entries || []).map((e) => ({ ...e, _codexId: 'suozhang_nai5_r18', _model: 'NAI-V5', _noteTemplates: szN5R18.noteTemplates, path: ['戒红所 · N5色色', ...(e.path || [])] })),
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
  }, szN5Entries, artistSet, charSet, zhCtx);

  // 2. 梦神 · 涩涩法典
  const msR18 = await fetchCasJson(man, 'mengshen_r18.json');
  const msEntries = (msR18.entries || []).map((e) => ({
    ...e,
    _codexId: 'mengshen_r18',
    _model: 'NAI-V4.5',
    _noteTemplates: msR18.noteTemplates,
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
  }, msEntries, artistSet, charSet, zhCtx);

  // 3. 韩网精选图包 · 纯内容清洗版（严格剔除共创、画风、杂图、R18G、韩文漫画）
  const n5Pack = await fetchCasJson(man, 'nai5_community_pack.json');
  const n45Pack = await fetchCasJson(man, 'nai45_community_pack.json');
  const krEntries = [
    ...(n5Pack.entries || [])
      .filter((e) => e.path?.[0] === '所长 · N5韩网图包' && !e.path.includes('R18G'))
      .map((e) => ({ ...e, _codexId: 'nai5_community_pack', _zhCodexId: 'nai5_community_pack', _model: 'NAI-V5', _noteTemplates: n5Pack.noteTemplates })),
    ...(n5Pack.entries || [])
      .filter((e) => e.path?.[0] === '梦神 · N5社区图包' && e.path?.[1] !== '𝑨𝒂𝒂𝒍𝒊𝒄𝒆.𝒆𝒙𝒆')
      .map((e) => ({ ...e, _codexId: 'nai5_community_pack', _zhCodexId: 'nai5_community_pack', _model: 'NAI-V5', _noteTemplates: n5Pack.noteTemplates, path: ['梦神 · N5韩网整理', ...(e.path || []).slice(1)] })),
    ...(n45Pack.entries || [])
      .filter((e) => e.path?.[0] === '梦神 · 社区图包' && !e.path.includes('R18G'))
      .map((e) => ({ ...e, _codexId: e.assetCodexId || 'mengshen_pack', _zhCodexId: 'nai45_community_pack', _model: 'NAI-V4.5', _noteTemplates: n45Pack.noteTemplates, path: ['梦神 · V4.5韩网精选', ...(e.path || []).slice(1)] })),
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
  }, krEntries, artistSet, charSet, zhCtx);

  // 4. 凉夏之夜 · 构图风格
  const comp = await fetchCasJson(man, 'composition_style.json');
  const compEntries = (comp.entries || []).map((e) => ({
    ...e,
    _codexId: 'composition_style',
    _model: 'NAI-V4.5',
    _noteTemplates: comp.noteTemplates,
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
  }, compEntries, artistSet, charSet, zhCtx);

  // 5. Build expanded Chinese tag dictionary covering ALL codex m>d + ALL packs + Atlas whitelist
  const usedTags = collectAllNormalizedTagsFromRepo();
  await buildPrunedTagZhDict(man, usedTags, cur.release, atlasWhitelist, zhCtx);
})();
