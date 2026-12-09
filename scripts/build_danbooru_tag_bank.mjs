import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const SQLITE_PATH = 'E:\\Antigravity\\downloads\\ffdkj_tag.sqlite';
const REPO_ROOT = 'E:\\Antigravity\\projects\\egg-sharded-v2-';
const DICT_DIR = path.join(REPO_ROOT, 'dict');

const CATEGORIES = [
  { id: 0, key: 'pose', label: '动作/姿势' },
  { id: 1, key: 'expr', label: '表情/眼神' },
  { id: 2, key: 'outfit', label: '服装/穿搭' },
  { id: 3, key: 'scene', label: '场景/背景' },
  { id: 4, key: 'camera', label: '镜头/光影' },
  { id: 5, key: 'nsfw', label: '色色/互动' },
  { id: 6, key: 'prop', label: '道具/饰品' },
  { id: 7, key: 'fx', label: '氛围/特效' },
];

// Exclude tags that clash with character appearance / art style / gore / counts / meta
const EXCLUDE_EN_RE = new RegExp(
  '^(?:' +
  '(?:1|2|3|4|5|6\\+?)(?:girl|boy|other)s?|solo|multiple (?:girls|boys|others)|no humans|' +
  '(?:blonde|black|white|silver|grey|gray|brown|red|pink|blue|green|purple|orange|yellow|aqua|lavender|crimson|golden|amber|violet|emerald|dark|light|pale|multicolored|two-tone|gradient|streaked|colored|long|short|medium|very long|absurdly long|messy|wavy|curly|straight|spiky|bob|hime|floating|wet)\\s+(?:hair|eyes|eyelashes|eyebrows|skin)|' +
  '(?:twintails|ponytail|high ponytail|low ponytail|side ponytail|twin braids|single braid|braid|braids|ahoge|bangs|blunt bangs|sidelocks|hair between eyes|hair over one eye|parted bangs|drill hair|twin drills|hair bun|double bun|heterochromia|flat chest|small breasts|medium breasts|large breasts|huge breasts|gigantic breasts|pale skin|dark skin|dark-skinned|tan|tanned|furry|anthro|chibi|comic|4koma|2koma|monochrome|greyscale|sketch|lineart|watercolor|oil painting|pixel art|3d|realistic|photorealistic|parody|copyright|watermark|signature|artist name|speech bubble|english text|japanese text|korean text|chinese text|censored|bar censor|mosaic censoring|guro|gore|blood|amputee|limbless|snuff|scat|fart|vore|ryona|beheading|decapitation|corpse|dead)' +
  ')$',
  'i'
);

const EXCLUDE_GORE_RE = /\b(?:gore|guro|amputee|limbless|decapitat|snuff|scat|feces|poop|vore|corpse|mutilat|disembowel|necrophilia|bestiality|zoophilia|rape|loli|shota)\b/i;

function classifyTag(en, zh) {
  const e = en.toLowerCase();
  const z = zh;
  // 5: NSFW / adult interactions
  if (/(?:sex|penis|pussy|vagina|anal|fellatio|paizuri|handjob|footjob|boobjob|cum|semen|ejaculat|orgasm|ahegao|nipple|areola|nude|naked|topless|bottomless|undressing|clothes lift|skirt lift|pantyshot|panties aside|spread legs|spread pussy|doggystyle|cowgirl|missionary|mating press|bondage|shibari|bdsm|tentacle|futanari|masturbat|fingering|cunnilingus|deepthroat|bukkake|creampie|impregnat|lactat|breast milk|groping|breast grab|ass grab|spanking|collar|leash|gag|blindfold|vibrator|dildo|condom|erection|testicles|pubic hair|cameltoe|upskirt|wardrobe malfunction|nipple slip|clothes pull|bikini pull|lingerie|erotic|lewd|femdom|submissive|pussy juice|squirting|straddling|grinding|tribadism|69|threesome|gangbang|reverse cowgirl|standing sex|spooning)/i.test(e)
    || /(?:性交|阴茎|小穴|阴道|肛交|口交|乳交|手交|足交|精液|射精|高潮|阿黑颜|乳头|裸体|全裸|半裸|脱衣|掀裙|走光|掰开|后入|骑乘|传教士|种付|捆绑|紧缚|触手|扶他|自慰|舔穴|颜射|中出|母乳|揉胸|抓胸|打屁股|项圈|口球|按摩棒|避孕套|阴毛|露点|潮吹|爱液|淫乱|色情|情趣)/.test(z)) {
    return 5;
  }
  // 4: Camera / framing / lighting
  if (/(?:upper body|full body|cowboy shot|portrait|close-up|closeup|face focus|from above|from below|from behind|from side|profile|dutch angle|dynamic angle|pov|first-person|looking at viewer|looking back|looking down|looking up|looking away|looking to the side|foreshortening|perspective|vanishing point|wide shot|depth of field|bokeh|lens flare|blurry background|blurry foreground|lighting|backlighting|rim lighting|volumetric|cinematic|sunlight|moonlight|spotlight|shadow|chiaroscuro|silhouette|sunset|sunrise|twilight|dawn|dusk|night|lens|vignette|fish-eye|fisheye|panoramic|symmetrical|framing)/i.test(e)
    || /(?:半身|全身|七分身|特写|肖像|俯视|仰视|背面|侧面|侧脸|斜角|视角|第一人称|看镜头|回眸|透视|远景|景深|散景|镜头|光影|逆光|轮廓光|体积光|电影光|阳光|月光|聚光灯|阴影|剪影|黄昏|日落|日出|构图|对焦)/.test(z)) {
    return 4;
  }
  // 1: Expressions & eyes
  if (/(?:smile|grin|smug|blush|cry|tears|crying|frown|angry|sad|happy|shy|embarrassed|surprised|shocked|scared|nervous|nervous smile|confused|bored|sleepy|tired|yawning|pout|pouting|wink|one eye closed|closed eyes|half-closed eyes|wide-eyed|staring|glaring|sideways glance|heart-shaped pupils|heart pupils|sparkling eyes|glowing eyes|empty eyes|rolling eyes|cross-eyed|upturned eyes|open mouth|closed mouth|parted lips|tongue out|:d|:o|:p|;p|;d|>:|drooling|saliva|sweatdrop|laughing|giggling|smirk|seductive|flustered|aroused|drunk|yandere|tsundere|expressionless|blank stare|naughty face|evil smile|crazy smile|shaded face|endured face|panting|heavy breathing)/i.test(e)
    || /(?:微笑|笑容|大笑|露齿笑|坏笑|得意|脸红|害羞|羞涩|哭泣|流泪|泪水|皱眉|生气|愤怒|悲伤|开心|惊讶|震惊|害怕|紧张|困惑|无聊|困倦|打哈欠|鼓嘴|嘟嘴|眨眼|闭眼|眯眼|半闭眼|瞪视|斜视|爱心瞳|星星眼|发亮眼|空洞眼|翻白眼|张嘴|闭嘴|微张|吐舌|流口水|汗颜|喘息|冷漠|无表情|病娇|傲娇|挑逗|微醺|痴迷|表情|眼神)/.test(z)) {
    return 1;
  }
  // 2: Clothing / outfits / footwear / hosiery
  if (/(?:dress|skirt|shirt|blouse|t-shirt|sweater|cardigan|hoodie|jacket|coat|trench coat|blazer|suit|vest|waistcoat|uniform|school uniform|serafuku|sailor|kimono|yukata|hanfu|cheongsam|china dress|qipao|bikini|swimsuit|one-piece swimsuit|maid|apron|nurse|nun|miko|shrine maiden|witch|pirate|knight|armor|bodysuit|leotard|catsuit|plugsuit|latex|corset|bustier|camisole|tank top|crop top|tube top|halterneck|off-shoulder|sleeveless|long sleeves|puffy sleeves|detached sleeves|shorts|pants|jeans|leggings|tights|pantyhose|stockings|thighhighs|kneehighs|socks|garter|shoes|boots|high heels|sandals|loafers|sneakers|barefoot|gloves|mittens|scarf|necktie|bowtie|ribbon|choker|hat|cap|beret|hood|veil|cape|cloak|poncho|shawl|pajamas|nightgown|robe|bathrobe|towel|underwear|panties|bra|sports bra|gym uniform|bloomers|track jacket|turtleneck|overalls|suspenders|belt|sash|frills|lace|pleated|plaid|striped|polka dot|fishnet|see-through|sheer|wet clothes|open clothes|unbuttoned|tucked|cropped|oversized)/i.test(e)
    || /(?:连衣裙|裙子|短裙|长裙|衬衫|上衣|毛衣|开衫|卫衣|兜帽|夹克|外套|大衣|西装|马甲|制服|校服|水手服|和服|浴衣|汉服|旗袍|比基尼|泳装|泳衣|女仆|围裙|护士|修女|巫女|铠甲|盔甲|紧身衣|连体衣|束腰|吊带|露肩|无袖|长袖|短袖|袖套|短裤|长裤|牛仔裤|打底裤|连裤袜|丝袜|过膝袜|长筒袜|短袜|吊袜带|鞋子|靴子|高跟鞋|凉鞋|赤脚|手套|围巾|领带|领结|丝带|蝴蝶结|帽子|贝雷帽|头纱|披风|斗篷|睡衣|浴袍|浴巾|内衣|内裤|胸罩|运动服|体操服|背带|腰带|蕾丝|荷叶边|百褶|透视|半透明|湿衣|穿搭|服装|服饰)/.test(z)) {
    return 2;
  }
  // 0: Poses & Actions
  if (/(?:sitting|standing|lying|kneeling|squatting|crouching|leaning|bending|stretching|jumping|leaping|running|walking|dancing|flying|floating|swimming|diving|sleeping|napping|resting|eating|drinking|cooking|reading|writing|drawing|singing|playing|fighting|aiming|shooting|slashing|casting|praying|bowing|waving|pointing|saluting|clapping|hugging|embracing|holding hands|interlocked fingers|carrying|princess carry|piggyback|lap pillow|headpat|kiss|kissing|licking|biting|stroking|touching|grabbing|pulling|pushing|reaching|arms up|arms behind back|arms behind head|hands on hips|crossed arms|hand on own|hands up|raised|v|peace sign|heart hands|finger gun|thumbs up|shushing|finger to mouth|hand to own mouth|covering face|covering eyes|head tilt|turning around|arched back|crossed legs|leg up|leg lift|knees up|fetal position|all fours|on back|on stomach|on side|wariza|seiza|indian style|straddling|posing|pose|dynamic pose|contrapposto|tiptoes|balancing|climbing|falling|spinning|twirling|selfie|taking picture|holding |carrying |riding |driving )/i.test(e)
    || /(?:坐着|坐姿|站着|站立|躺着|卧姿|跪着|跪姿|蹲着|蹲姿|倚靠|前倾|弯腰|伸懒腰|跳跃|奔跑|行走|走路|跳舞|飞行|漂浮|游泳|睡觉|休息|吃饭|喝|做饭|阅读|看书|写字|画画|唱歌|弹奏|战斗|瞄准|祈祷|鞠躬|挥手|指着|敬礼|鼓掌|拥抱|抱住|牵手|十指相扣|公主抱|背着|膝枕|摸头|亲吻|接吻|舔|咬|抚摸|抓着|拉着|推|伸手|举手|双手|单手|叉腰|抱臂|比耶|剪刀手|比心|点赞|嘘声|歪头|回头|拱背|翘腿|抬腿|跪坐|盘腿|姿势|动作|自拍|拿着|握着|抱着|骑着)/.test(z)) {
    return 0;
  }
  // 3: Scenes / backgrounds / environments
  if (/(?:indoors|outdoors|bedroom|living room|classroom|school|library|cafe|coffee shop|restaurant|kitchen|bathroom|onsen|hot spring|pool|beach|ocean|sea|shore|river|lake|pond|waterfall|forest|woods|jungle|park|garden|flower field|meadow|mountain|cliff|desert|snowfield|city|street|alley|crosswalk|sidewalk|bridge|rooftop|balcony|window|doorway|hallway|corridor|stairs|elevator|train|subway|bus|car|ship|deck|castle|palace|church|cathedral|shrine|temple|torii|ruins|dungeon|cave|tavern|bar|office|hospital|laboratory|stage|concert|festival|fireworks|market|shop|mall|amusement park|ferris wheel|aquarium|museum|greenhouse|cyberpunk|steampunk|fantasy|sci-fi|space|starry sky|milky way|cloudy sky|blue sky|night sky|underwater|on bed|on floor|on couch|on sofa|on grass|at table|ryokan|tatami|shoji|simple background|gradient background|white background|black background|scenery|landscape|cityscape|architecture|interior|exterior)/i.test(e)
    || /(?:室内|室外|卧室|客厅|教室|学校|图书馆|咖啡厅|餐厅|厨房|浴室|温泉|泳池|海滩|沙滩|大海|海边|河边|湖边|瀑布|森林|树林|公园|花园|花海|草地|山峰|悬崖|沙漠|雪地|城市|街道|小巷|斑马线|桥梁|天台|屋顶|阳台|窗户|走廊|楼梯|电梯|电车|火车|地铁|汽车|船|甲板|城堡|宫殿|教堂|神社|寺庙|鸟居|废墟|地牢|洞穴|酒馆|酒吧|办公室|医院|实验室|舞台|祭典|烟花|商店|游乐园|水族馆|温室|太空|星空|银河|天空|水下|床上|地板|沙发|旅馆|榻榻米|背景|风景|场景)/.test(z)) {
    return 3;
  }
  // 7: Atmosphere / effects / weather
  if (/(?:petals|sakura|cherry blossoms|snow|snowflakes|rain|raindrops|water drops|splash|bubbles|steam|fog|mist|smoke|fire|flames|sparks|embers|lightning|electricity|magic|magic circle|aura|glowing|light particles|sparkles|glitter|feathers|falling leaves|autumn leaves|wind|wind lift|motion blur|motion lines|speed lines|sweat|sweatdrop|wet|dripping|rainbow|aurora|shooting star|floating|heart|hearts|musical note|flower|roses|confetti|lens|dust|sunbeam|god rays|bloom|vapor|frost|ice|crystals)/i.test(e)
    || /(?:花瓣|樱花|雪花|下雪|下雨|雨滴|水滴|水花|泡泡|蒸汽|雾气|烟雾|火焰|火花|闪电|雷电|魔法|魔法阵|光环|发光|光粒|闪光|羽毛|落叶|微风|速度线|汗水|湿润|湿身|彩虹|极光|流星|爱心|音符|五彩纸屑|光束|冰晶|特效|氛围)/.test(z)) {
    return 7;
  }
  // 6: Props & accessories
  if (/(?:sword|katana|blade|dagger|spear|lance|axe|hammer|bow|arrow|gun|rifle|pistol|staff|wand|shield|book|grimoire|scroll|notebook|pen|pencil|brush|phone|smartphone|laptop|camera|headphones|earphones|glasses|sunglasses|eyepatch|monocle|earrings|necklace|pendant|bracelet|ring|watch|hairpin|hairclip|hair ornament|hairband|headband|tiara|crown|halo|wings|tail|horns|cat ears|fox ears|rabbit ears|bunny ears|dog ears|wolf ears|umbrella|parasol|bag|backpack|handbag|suitcase|cup|mug|teacup|glass|wine glass|bottle|can|plate|bowl|fork|spoon|chopsticks|cake|ice cream|candy|lollipop|chocolate|coffee|tea|tea set|food|fruit|flower|bouquet|rose|plush|stuffed|doll|pillow|cushion|blanket|chair|desk|table|bed|mirror|clock|lantern|candle|lamp|guitar|violin|piano|microphone|ball|bicycle|skateboard|card|cards|dice|key|chain|fan|folding fan|cigarette|pipe|mask|blindfold)/i.test(e)
    || /(?:剑|刀|长枪|斧|锤|弓|箭|枪|手枪|步枪|法杖|魔杖|盾牌|书|魔法书|卷轴|笔|手机|电脑|相机|耳机|眼镜|墨镜|眼罩|耳环|项链|吊坠|手镯|戒指|手表|发卡|发饰|发箍|皇冠|王冠|光环|翅膀|尾巴|角|猫耳|狐耳|兔耳|雨伞|阳伞|包|背包|杯子|茶杯|酒杯|瓶子|蛋糕|冰淇淋|糖果|棒棒糖|巧克力|咖啡|茶|食物|水果|花束|玫瑰|玩偶|抱枕|枕头|椅子|桌子|镜子|灯笼|蜡烛|吉他|小提琴|钢琴|麦克风|自行车|卡牌|钥匙|扇子|折扇|香烟|面具|口罩)/.test(z)) {
    return 6;
  }
  return -1;
}

const db = new DatabaseSync(SQLITE_PATH, { readOnly: true });
const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").get().name;
console.log('SQLite table:', tbl);

// Pull all category=0 translated rows ordered by post_count DESC
const rows = db.prepare(`SELECT name, cn_name, post_count FROM ${tbl} WHERE category = 0 AND cn_name IS NOT NULL AND cn_name != '' ORDER BY post_count DESC`).all();
console.log('Total cat=0 translated tags in ffdkj:', rows.length);

// 1. Build curated categorized general tag bank (deduplicated & clean)
const curated = [];
const seenEn = new Set();
const catCounts = new Array(CATEGORIES.length).fill(0);

for (const r of rows) {
  const en = String(r.name || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const zh = String(r.cn_name || '').trim();
  const pc = Number(r.post_count) || 0;
  if (!en || !zh || en.length < 2 || pc < 400) continue;
  const low = en.toLowerCase();
  if (seenEn.has(low)) continue;
  if (EXCLUDE_EN_RE.test(low) || EXCLUDE_GORE_RE.test(low)) continue;
  const catIdx = classifyTag(low, zh);
  if (catIdx < 0) {
    // Keep only very popular uncategorized general tags (pc >= 3000) under fx/general? Better skip noise, or put >= 4000 in 7
    continue;
  }
  // Keep top richness while staying compact (~10k-14k high-signal tags)
  if (pc < 600 && catCounts[catIdx] >= 2200) continue;
  seenEn.add(low);
  catCounts[catIdx]++;
  curated.push([en, zh, catIdx, pc]);
}

fs.mkdirSync(DICT_DIR, { recursive: true });
const bankPayload = {
  schema: 1,
  categories: CATEGORIES.map((c) => c.label),
  updatedAt: new Date().toISOString().slice(0, 10),
  source: 'ffdkj-Danbooru_Tag-Chinese-English-Translation-Table (MIT)',
  sourceUrl: 'https://github.com/ffdkj/ffdkj-Danbooru_Tag-Chinese-English-Translation-Table',
  tags: curated, // [en, zh, catIdx, postCount]
};
const bankRaw = Buffer.from(JSON.stringify(bankPayload), 'utf8');
const bankGz = zlib.gzipSync(bankRaw, { level: 9 });
fs.writeFileSync(path.join(DICT_DIR, 'danbooru_tags_curated.json.gz'), bankGz);

console.log(`Built danbooru_tags_curated.json.gz: ${curated.length} tags, gzip=${(bankGz.length / 1024).toFixed(1)} KB`);
CATEGORIES.forEach((c) => console.log(`  [${c.id}] ${c.label}: ${catCounts[c.id]}`));

// 2. Also enrich existing dict/tag_zh_dict.json.gz with ffdkj cat=0 translations for higher coverage & accuracy!
const dictGzPath = path.join(DICT_DIR, 'tag_zh_dict.json.gz');
const metaPath = path.join(DICT_DIR, 'tag_zh_meta.json');
if (fs.existsSync(dictGzPath)) {
  const dictObj = JSON.parse(zlib.gunzipSync(fs.readFileSync(dictGzPath)).toString('utf8'));
  const ffMap = new Map();
  for (const r of rows) {
    const k = String(r.name || '').toLowerCase().replace(/_/g, ' ').replace(/\s*\(\s*/g, ' (').replace(/\s*\)\s*/g, ') ').replace(/\s+/g, ' ').trim();
    if (k && r.cn_name) ffMap.set(k, String(r.cn_name).trim());
  }
  // Collect all tags used across repo packs (re-scan quickly)
  let upgradedFromAi = 0;
  let newlyAdded = 0;
  // Upgrade AI translations where ffdkj has a curated Danbooru general tag entry
  for (const k of Object.keys(dictObj.a || {})) {
    if (ffMap.has(k)) {
      dictObj.d[k] = ffMap.get(k);
      delete dictObj.a[k];
      upgradedFromAi++;
    }
  }
  // Also add top 12000 general Danbooru tags into d so Moyutai manual/freeform editing translates almost everything!
  for (const item of curated) {
    const k = item[0].toLowerCase().replace(/\s*\(\s*/g, ' (').replace(/\s*\)\s*/g, ') ').replace(/\s+/g, ' ').trim();
    if (!Object.prototype.hasOwnProperty.call(dictObj.d, k)) {
      dictObj.d[k] = item[1];
      if (dictObj.a && Object.prototype.hasOwnProperty.call(dictObj.a, k)) delete dictObj.a[k];
      newlyAdded++;
    }
  }
  const newRaw = Buffer.from(JSON.stringify(dictObj), 'utf8');
  const newGz = zlib.gzipSync(newRaw, { level: 9 });
  fs.writeFileSync(dictGzPath, newGz);

  if (fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.updatedAt = new Date().toISOString().slice(0, 10);
    meta.translatedDictCount = Object.keys(dictObj.d).length;
    meta.translatedAiCount = Object.keys(dictObj.a).length;
    meta.totalTranslated = meta.translatedDictCount + meta.translatedAiCount;
    meta.gzipBytes = newGz.length;
    meta.rawBytes = newRaw.length;
    meta.curatedTagBank = {
      file: 'dict/danbooru_tags_curated.json.gz',
      count: curated.length,
      gzipBytes: bankGz.length,
      categories: CATEGORIES.map((c) => ({ label: c.label, count: catCounts[c.id] })),
    };
    meta.credits = {
      note: '仅用于前端界面中文释义与摸鱼台中文找标签，绝不发送中文到生图提示词。融合 ffdkj Danbooru 中英文对照表（MIT）、Auto-NovelAI-Refactor（GPL-3.0）与法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）。',
      sources: [
        { name: 'ffdkj · Danbooru Tag 中英文对照表 (MIT)', url: 'https://github.com/ffdkj/ffdkj-Danbooru_Tag-Chinese-English-Translation-Table' },
        { name: '法典图鉴 · NovelAI Tag Atlas', url: 'https://novelai.quicktagcloud.com/' },
        { name: 'Auto-NovelAI-Refactor (GPL-3.0)', url: 'https://github.com/zhulinyv/Auto-NovelAI-Refactor' },
      ],
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  }
  console.log(`Enriched tag_zh_dict.json.gz: upgraded ${upgradedFromAi} AI->dict, added ${newlyAdded} general tags, total dict=${Object.keys(dictObj.d).length} + ai=${Object.keys(dictObj.a).length}, gzip=${(newGz.length / 1024).toFixed(1)} KB`);
}
