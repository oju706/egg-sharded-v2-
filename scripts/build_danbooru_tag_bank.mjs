import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

const REPO_ROOT = process.env.REPO_ROOT || path.resolve(import.meta.dirname, '..');
const SQLITE_PATH = process.env.FFDKJ_SQLITE_PATH || 'E:\\Antigravity\\downloads\\ffdkj_tag.sqlite';
const DICT_DIR = path.join(REPO_ROOT, 'dict');
const CACHE_DIR = process.env.CODEX_CACHE_DIR || path.join(REPO_ROOT, 'scripts', 'data');

// 手机端友好体积预算：目标将 dict/tag_zh_dict.json.gz 控制在 2.5MB ~ 4.5MB（默认上限 4.2MB 留安全余量）
const TARGET_GZIP_MAX_BYTES = Math.round(4.2 * 1024 * 1024);
// ffdkj 常规标签（category=0）纳入全局词典的最低热度阈值
const FFDKJ_GENERAL_MIN_POSTS = 20;
// ffdkj 元数据标签（category=5，如 highres/comic/monochrome）纳入全局词典的最低热度阈值
const FFDKJ_META_MIN_POSTS = 500;
// 按热度分批合并并动态探测 gzip 体积的步长
const FFDKJ_BATCH_SIZE = 4000;
// 16 大类词库单大类软上限（保持整体精选库高信噪比，gzip 约 250~450KB）
const CURATED_MIN_POSTS = 250;
const CURATED_SOFT_CAP_PER_CAT = 1800;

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

// 16 实用大类 + 64 二级子分类（向后兼容旧前端 tagBankData.categories + tags[0..3]，扩展 subCategories + tags[4]=subIdx）
const TAXONOMY = [
  { id: 0, key: 'char_trait', label: '人物特征', subs: ['体型身材', '肤色肤质', '人外与种族', '年龄与气质'] },
  { id: 1, key: 'hair', label: '发型发色', subs: ['发色挑染', '发长发质', '束发编发', '刘海与细节'] },
  { id: 2, key: 'face_expr', label: '瞳色表情', subs: ['瞳色瞳孔', '笑颜与喜悦', '羞涩与哭泣', '冷怒与特殊表情'] },
  { id: 3, key: 'pose', label: '姿势动作', subs: ['站坐卧跪', '动态与运动', '日常行为', '体态与视线'] },
  { id: 4, key: 'hands_feet', label: '手脚细节', subs: ['手势与手指', '手臂动作', '腿部姿态', '足部与鞋袜互动'] },
  { id: 5, key: 'tops', label: '上装外套', subs: ['衬衫与T恤', '毛衣与卫衣', '外套与大衣', '礼服与连衣裙'] },
  { id: 6, key: 'bottoms', label: '下装裙裤', subs: ['短裙与百褶裙', '长裙与半身裙', '短裤与热裤', '长裤与牛仔裤'] },
  { id: 7, key: 'hosiery_lingerie', label: '袜鞋内衣', subs: ['丝袜与腿饰', '鞋靴与赤脚', '内衣与情趣', '泳装与贴身衣'] },
  { id: 8, key: 'costume_theme', label: '制服主题', subs: ['校园与水手服', '女仆与职业装', '和风与古风', '奇幻与战斗装'] },
  { id: 9, key: 'props_acc', label: '配饰道具', subs: ['头饰与发饰', '颈耳手饰', '武器与装备', '生活与食物道具'] },
  { id: 10, key: 'scene_indoor', label: '场景室内', subs: ['居室与家居', '校园与办公', '商业与餐饮', '奇幻与特殊室内'] },
  { id: 11, key: 'scene_outdoor', label: '场景室外', subs: ['自然与花景', '海滨与水域', '都市与街景', '古建与异界'] },
  { id: 12, key: 'camera', label: '镜头构图', subs: ['景别与画幅', '视角与机位', '构图与景深', '多格与画框'] },
  { id: 13, key: 'lighting', label: '光影氛围', subs: ['自然光与时段', '人造光与逆光', '阴影与色调', '天气与季节'] },
  { id: 14, key: 'magic_fx', label: '魔法特效', subs: ['元素与能量', '花瓣与粒子', '流体与汗湿', '速度线与符号'] },
  { id: 15, key: 'nsfw_interact', label: '互动与色色', subs: ['亲密与贴贴', '挑逗与走光', '体位与性行为', '束缚与特殊玩法'] },
];

// 仅剔除人数计数、画风/媒介冲突、水印文字、重口猎奇标签（放行发型发色、瞳色、身材、种族等进入对应新大类）
const EXCLUDE_EN_RE = new RegExp(
  '^(?:' +
  '(?:1|2|3|4|5|6\\+?)(?:girl|boy|other)s?|solo|multiple (?:girls|boys|others)|no humans|' +
  '(?:comic|4koma|2koma|monochrome|greyscale|sketch|lineart|watercolor|oil painting|pixel art|3d|realistic|photorealistic|parody|copyright|watermark|signature|artist name|speech bubble|english text|japanese text|korean text|chinese text|censored|bar censor|mosaic censoring|guro|gore|amputee|limbless|snuff|scat|fart|vore|ryona|beheading|decapitation|corpse|dead)' +
  ')$',
  'i'
);

const EXCLUDE_GORE_RE = /\b(?:gore|guro|amputee|limbless|decapitat|snuff|scat|feces|poop|vore|corpse|mutilat|disembowel|necrophilia|bestiality|zoophilia|rape|loli|shota)\b/i;

// 返回 [catIdx, subIdx]，未命中返回 null（所有英文短词均严格加 \b 整词边界，杜绝 queen(chess)/standing/backpack/selfie 等子串误分类！）
function classifyTag(en, zh) {
  const e = en.toLowerCase();
  const z = zh;

  // 0. 前置防误伤拦截：棋牌/桌游/动物/食物等明显道具，优先归入「配饰道具 -> 生活与食物道具」绝不误落人物气质
  if (/\b(?:chess|chess piece|chessboard|mahjong|shogi|board game|playing card|tarot|poker|domino|dartboard|puzzle|rubik's cube)\b|\((?:chess|shogi|mahjong)\)/i.test(e)
    || /(?:国际象棋|象棋|棋子|棋盘|麻将|将棋|桌游|扑克牌|塔罗牌)/.test(z)) {
    return [9, 3];
  }

  // 15: 互动与色色
  if (/\b(?:bondage|shibari|bdsm|tentacle|tentacles|collar|leash|gag|blindfold|vibrator|dildo|handcuffs|chained|tied up|restrained|spanking|femdom|submissive|mind break|hypnosis|aphrodisiac)\b/i.test(e)
    || /(?:捆绑|紧缚|触手|项圈|牵引绳|口球|眼罩|按摩棒|假阳具|手铐|锁链|束缚|打屁股|调教|催眠|媚药)/.test(z)) {
    return [15, 3];
  }
  if (/\b(?:sex|penis|pussy|vagina|anal|fellatio|paizuri|handjob|footjob|boobjob|cum|semen|ejaculation|orgasm|ahegao|doggystyle|cowgirl position|missionary|mating press|futanari|masturbation|fingering|cunnilingus|deepthroat|bukkake|creampie|impregnation|lactation|breast milk|pussy juice|squirting|straddling|grinding|tribadism|69|threesome|gangbang|reverse cowgirl|standing sex|spooning|erection|testicles|condom)\b/i.test(e)
    || /(?:性交|阴茎|小穴|阴道|肛交|口交|乳交|手交|足交|精液|射精|高潮|阿黑颜|后入|骑乘位|传教士|种付|扶他|自慰|舔穴|颜射|中出|母乳|潮吹|爱液|勃起|避孕套|3P|群交)/.test(z)) {
    return [15, 2];
  }
  if (/\b(?:nipples?|areolae?|nude|naked|topless|bottomless|undressing|clothes lift|skirt lift|pantyshot|panties aside|spread legs|spread pussy|groping|breast grab|ass grab|pubic hair|cameltoe|upskirt|wardrobe malfunction|nipple slip|clothes pull|bikini pull|erotic|lewd|flashing|exposure|seductive)\b/i.test(e)
    || /(?:乳头|乳晕|裸体|全裸|半裸|脱衣|掀裙|走光|掰开|揉胸|抓胸|摸臀|阴毛|露点|拉扯衣物|挑逗|色情|淫乱|暴露)/.test(z)) {
    return [15, 1];
  }
  if (/\b(?:kiss|kissing|french kiss|hug|hugging|embracing|cuddling|holding hands|interlocked fingers|princess carry|piggyback|lap pillow|headpat|kabedon|forehead kiss|cheek kiss|licking|biting|stroking|nuzzling|leaning on)\b/i.test(e)
    || /(?:亲吻|接吻|法式热吻|拥抱|抱住|相拥|牵手|十指相扣|公主抱|背着|膝枕|摸头|壁咚|轻咬|贴贴|依偎)/.test(z)) {
    return [15, 0];
  }

  // 12: 镜头构图
  if (/(?:split screen|multiple views|inset|border|frame|letterboxed|pillarboxed|panel|vignette|polaroid|photo frame)/i.test(e)
    || /(?:分屏|多视角|画中画|边框|画框|相框|拍立得|黑边|分镜)/.test(z)) {
    return [12, 3];
  }
  if (/(?:depth of field|bokeh|blurry background|blurry foreground|foreshortening|perspective|vanishing point|symmetrical|rule of thirds|framing|focus|off-center|fish-eye|fisheye|panoramic|wide-angle)/i.test(e)
    || /(?:景深|散景|虚化|透视|消失点|对称构图|三分法|构图|对焦|鱼眼|全景|广角)/.test(z)) {
    return [12, 2];
  }
  if (/(?:from above|from below|from behind|from side|profile|dutch angle|dynamic angle|pov|first-person|high angle|low angle|bird's-eye|worm's-eye|over-the-shoulder|straight-on|three-quarter view)/i.test(e)
    || /(?:俯视|仰视|背面|侧面|侧脸|斜角|荷兰角|第一人称|视角|高角度|低角度|鸟瞰|过肩视角|正面视角)/.test(z)) {
    return [12, 1];
  }
  if (/(?:upper body|full body|cowboy shot|portrait|close-up|closeup|face focus|wide shot|long shot|medium shot|bust shot|cropped|headshot|extreme close-up)/i.test(e)
    || /(?:半身|全身|七分身|特写|肖像|远景|中景|近景|胸像|大头照|截断)/.test(z)) {
    return [12, 0];
  }

  // 13: 光影氛围
  if (/(?:spring|summer|autumn|winter|rainy|snowy|cloudy|overcast|stormy|foggy|misty|windy|breeze|sunny|clear sky)/i.test(e)
    || /(?:春季|夏季|秋季|冬季|雨天|雪天|多云|阴天|暴风雨|起雾|大风|微风|晴朗)/.test(z)) {
    return [13, 3];
  }
  if (/(?:shadow|chiaroscuro|silhouette|high contrast|darkness|dim|gloomy|warm lighting|cool lighting|neon|pastel|cinematic|sepia|monochromatic|vibrant|saturated|atmospheric)/i.test(e)
    || /(?:阴影|明暗对比|剪影|高对比|暗调|昏暗|暖色调|冷色调|霓虹|柔和色调|电影感|氛围|色调)/.test(z)) {
    return [13, 2];
  }
  if (/(?:backlighting|rim lighting|volumetric|spotlight|lens flare|stage lights|candlelight|firelight|lantern light|neon lights|glowing light|bloom|tyndall|god rays|sunbeam|light rays)/i.test(e)
    || /(?:逆光|轮廓光|体积光|聚光灯|镜头光晕|舞台灯|烛光|火光|灯光|丁达尔|耶稣光|光束|光晕)/.test(z)) {
    return [13, 1];
  }
  if (/(?:sunlight|moonlight|sunset|sunrise|twilight|dawn|dusk|night|daylight|golden hour|blue hour|morning|afternoon|evening|midnight|lighting|dappled sunlight)/i.test(e)
    || /(?:阳光|月光|日落|黄昏|日出|黎明|暮色|夜晚|深夜|清晨|午后|傍晚|光影|斑驳阳光)/.test(z)) {
    return [13, 0];
  }

  // 14: 魔法特效
  if (/(?:motion blur|motion lines|speed lines|emphasis lines|heart|hearts|musical note|sweatdrop|anger vein|exclamation|question mark|sparkle symbol)/i.test(e)
    || /(?:动态模糊|速度线|集中线|爱心符号|音符|汗滴|青筋|感叹号|问号|漫画符号)/.test(z)) {
    return [14, 3];
  }
  if (/(?:water drops|splash|bubbles|steam|vapor|sweat|wet|dripping|rain|raindrops|puddle|ripple|foam|saliva|tears)/i.test(e)
    || /(?:水滴|水花|泡泡|蒸汽|汗水|湿润|湿身|滴水|雨滴|涟漪|水波|泪滴)/.test(z)) {
    return [14, 2];
  }
  if (/(?:petals|sakura|cherry blossoms|snowflakes|snow|light particles|sparkles|glitter|feathers|falling leaves|autumn leaves|confetti|dust|fireflies|floating petals|rose petals)/i.test(e)
    || /(?:花瓣|樱花|雪花|光粒|闪光|星尘|羽毛|落叶|枫叶|五彩纸屑|尘埃|萤火虫|飘落)/.test(z)) {
    return [14, 1];
  }
  if (/(?:fire|flames|sparks|embers|lightning|electricity|magic|magic circle|aura|glowing|frost|ice|crystals|smoke|fog|mist|rainbow|aurora|shooting star|energy|rune|spell|flame|explosion)/i.test(e)
    || /(?:火焰|火花|余烬|闪电|雷电|魔法|魔法阵|光环|发光|冰霜|冰晶|烟雾|雾气|彩虹|极光|流星|能量|符文|法术|爆炸)/.test(z)) {
    return [14, 0];
  }

  // 1: 发型发色
  if (/(?:bangs|sidelocks|ahoge|antenna hair|cowlick|hair between eyes|hair over one eye|hair over eyes|hair intakes|hair flaps|hair behind ear|forehead|parted bangs|blunt bangs|swept bangs)/i.test(e)
    || /(?:刘海|鬓角|呆毛|眼间发|遮眼发|耳后发|额头|齐刘海|斜刘海|中分|八字刘海)/.test(z)) {
    return [1, 3];
  }
  if (/(?:twintails|ponytail|braid|braids|hair bun|double bun|updo|half updo|topknot|chignon|drill hair|twin drills|ringlets|quad tails|low-tied|one side up|two side up|french braid|crown braid|side ponytail)/i.test(e)
    || /(?:双马尾|马尾|麻花辫|编发|辫子|丸子头|双丸子|盘发|半扎|发髻|螺旋卷|双钻头|侧马尾|低马尾|高马尾)/.test(z)) {
    return [1, 2];
  }
  if (/(?:long hair|short hair|medium hair|very long hair|absurdly long hair|bob cut|hime cut|pixie cut|wolf cut|wavy hair|curly hair|straight hair|messy hair|spiky hair|fluffy hair|floating hair|wet hair|disheveled|bald)/i.test(e)
    || /(?:长发|短发|中长发|超长发|波波头|姬发式|公主切|波浪发|卷发|直发|凌乱头发|蓬松头发|飘逸长发|湿发)/.test(z)) {
    return [1, 1];
  }
  if (/(?:hair|inner hair|hair streaks|ombre hair|gradient hair|multicolored hair|two-tone hair|split-color hair)/i.test(e)
    && (/(?:blonde|black|white|silver|grey|gray|brown|red|pink|blue|green|purple|orange|yellow|aqua|lavender|crimson|golden|amber|violet|emerald|cyan|teal|chestnut|auburn|multicolored|two-tone|gradient|streaked|colored|pastel|rainbow)/i.test(e)
      || /(?:金发|黑发|白发|银发|灰发|棕发|红发|粉发|蓝发|绿发|紫发|橙发|挑染|渐变发|双色发|内层染发|发色)/.test(z))) {
    return [1, 0];
  }

  // 2: 瞳色表情
  if (/(?:angry|frown|scowl|glaring|staring|yandere|tsundere|expressionless|blank stare|evil smile|crazy smile|smug|smirk|bored|sleepy|tired|yawning|pout|pouting|shaded face|disgust|annoyed|serious|determined|scared|terrified|shocked|surprised|confused)/i.test(e)
    || /(?:生气|愤怒|皱眉|瞪视|病娇|傲娇|无表情|冷漠|坏笑|得意|无聊|困倦|打哈欠|鼓嘴|嘟嘴|阴沉脸|嫌弃|严肃|惊讶|震惊|害怕|困惑)/.test(z)) {
    return [2, 3];
  }
  if (/(?:blush|shy|embarrassed|flustered|cry|crying|tears|sobbing|nervous|endured face|panting|heavy breathing|aroused|drunk|troubled|sad|depressed|lonely|melancholy)/i.test(e)
    || /(?:脸红|害羞|羞涩|慌张|哭泣|流泪|泪眼|紧张|忍耐|喘息|微醺|悲伤|忧郁|委屈)/.test(z)) {
    return [2, 2];
  }
  if (/(?:smile|smiling|grin|happy|laughing|giggling|cheerful|wink|one eye closed|open mouth|parted lips|tongue out|:d|:o|:p|;p|;d|gentle smile|warm smile|seductive smile)/i.test(e)
    || /(?:微笑|笑容|大笑|露齿笑|开心|愉快|眨眼|闭一只眼|张嘴|微张|吐舌|温柔笑|浅笑)/.test(z)) {
    return [2, 1];
  }
  if (/(?:eyes|pupils|iris|heterochromia|tsurime|tareme|sanpaku|closed eyes|half-closed eyes|wide-eyed|eyelashes|eyebrows|sideways glance|upturned eyes|rolling eyes|cross-eyed|empty eyes|glowing eyes|sparkling eyes|heart-shaped pupils|heart pupils|slit pupils)/i.test(e)
    || /(?:瞳|眼睛|异色瞳|吊眼|垂眼|三白眼|闭眼|半闭眼|眯眼|睁大眼|睫毛|眉毛|斜视|上目线|翻白眼|空洞眼|发光眼|星星眼|爱心瞳|竖瞳)/.test(z)) {
    return [2, 0];
  }

  // 0: 人物特征（严格整词边界 + 精准身体/种族/人设词，杜绝 standing/backpack/selfie/queen(chess)/ladybug 等误归）
  if (/\b(?:elf ears|pointy ears|cat ears|fox ears|rabbit ears|bunny ears|dog ears|wolf ears|animal ears|horse ears|cow ears|bear ears|mouse ears|horns|demon horns|dragon horns|oni horns|wings|angel wings|demon wings|bat wings|fairy wings|feathered wings|dragon wings|butterfly wings|cat tail|fox tail|dog tail|wolf tail|demon tail|dragon tail|rabbit tail|bunny tail|horse tail|cow tail|animal tail|halo|fang|fangs|sharp teeth|mermaid|succubus|angel|demon|demon girl|vampire|elf|dark elf|high elf|android|cyborg|robot|slime girl|ghost|furry|kemonomimi|monster girl|cat girl|fox girl|bunny girl|wolf girl|dragon girl|oni|kitsune|nekomimi|centaur|harpy|lamia|arachne)\b/i.test(e)
    || /(?:精灵耳|尖耳|猫耳|狐耳|兔耳|犬耳|狼耳|兽耳|恶魔角|龙角|羊角|鹿角|鬼角|牛角|天使翼|恶魔翼|蝙蝠翼|精灵翼|翅膀|猫尾|狐尾|龙尾|恶魔尾|尾巴|头顶光环|天使光环|虎牙|尖牙|人鱼|魅魔|吸血鬼|精灵族|机械娘|人外|兽娘|魔物娘)/.test(z)) {
    return [0, 2];
  }
  if (/\b(?:pale skin|white skin|fair skin|dark skin|dark-skinned|tanned|tanlines|olive skin|colored skin|blue skin|grey skin|red skin|green skin|purple skin|glossy skin|oiled|freckles|beauty mark|mole|mole under eye|mole under mouth|scar|facial scar|tattoo|bodypaint|blush stickers|sunburn)\b/i.test(e)
    || /(?:白皙皮肤|小麦色|黝黑皮肤|晒黑|晒痕|肤色|雀斑|泪痣|美人痣|伤疤|疤痕|纹身|油亮皮肤|彩绘皮肤)/.test(z)) {
    return [0, 1];
  }
  if (/\b(?:breasts|small breasts|medium breasts|large breasts|huge breasts|gigantic breasts|flat chest|cleavage|petite|slender|slim|curvy|plump|chubby|voluptuous|muscular|muscular female|muscular male|toned|abs|wide hips|thick thighs|long legs|narrow waist|navel|midriff|collarbone|shoulder blades|armpits|bare back|thigh gap|tall female|tall male|short stature|hourglass figure|pregnant)\b/i.test(e)
    || /(?:巨乳|大胸|爆乳|贫乳|平胸|中等胸|乳沟|娇小|纤细|苗条|丰满|微胖|肌肉|腹肌|宽胯|丰腴大腿|大长腿|细腰|肚脐|锁骨|肩胛骨|腋下|美背|绝对领域|沙漏身材)/.test(z)) {
    return [0, 0];
  }
  if (!/\b(?:chess|bee|ant|card|playing card|bug|bird|beetle|flower|motherboard|uniform|clothes|dress|outfit|costume|peak|pose|hand|sign)\b/i.test(e)
    && (/\b(?:gyaru|kogal|ojou-sama|onee-san|imouto|kuudere|tomboy|mature female|mature male|bishounen|bishoujo|idol|milf|ojisan|old man|old woman|elderly|toddler|teenager|young man|young woman|young girl|young boy|princess|maiden|bride|widow|aristocrat|noblewoman|regal|elegant|ganguro|gyaruo|onee gyaru)\b/i.test(e)
      || /(?:辣妹|大小姐|御姐|三无|假小子|熟女|美少女|美少年|人妻|老爷爷|老奶奶|优雅气质|高贵气质|书卷气|气质)/.test(z))) {
    return [0, 3];
  }

  // 8: 制服主题
  if (/(?:armor|knight|paladin|witch|mage|wizard|sorceress|pirate|ninja|adventurer|valkyrie|mecha|plugsuit|cyberpunk|steampunk|gothic lolita|lolita|royal|cloak|cape|capelet)/i.test(e)
    || /(?:铠甲|盔甲|骑士|魔女|魔法师|海盗|忍者|冒险者|女武神|机甲|驾驶服|哥特萝莉|洛丽塔|披风|斗篷|战甲)/.test(z)) {
    return [8, 3];
  }
  if (/(?:kimono|yukata|hanfu|cheongsam|china dress|qipao|miko|shrine maiden|hakama|haori|obi|furisode|samurai|japanese clothes|chinese clothes|traditional clothes)/i.test(e)
    || /(?:和服|浴衣|汉服|旗袍|巫女服|巫女|袴|羽织|腰带|振袖|武士|传统服饰|古风)/.test(z)) {
    return [8, 2];
  }
  if (/(?:maid|apron|nurse|nun|waitress|bunny girl|cheerleader|police|military|office lady|suit|business suit|doctor|lab coat|flight attendant|idol clothes|wedding dress|bride|priestess)/i.test(e)
    || /(?:女仆|围裙|护士|修女|服务员|兔女郎|啦啦队|警服|军装|OL|职场装|医生|白大褂|空姐|打歌服|婚纱|职业装)/.test(z)) {
    return [8, 1];
  }
  if (/(?:school uniform|serafuku|sailor|blazer|gym uniform|bloomers|track jacket|student|gakuran|sailor collar|school swimsuit|sukumizu)/i.test(e)
    || /(?:校服|水手服|西装校服|体操服|运动服|死库水|学生服|学院风)/.test(z)) {
    return [8, 0];
  }

  // 7: 袜鞋内衣
  if (/(?:bikini|swimsuit|one-piece swimsuit|bodysuit|leotard|catsuit|latex|spandex|wetsuit|micro bikini|sling bikini|rash guard)/i.test(e)
    || /(?:比基尼|泳装|泳衣|连体泳衣|紧身衣|连体衣|乳胶衣|胶衣|死库水)/.test(z)) {
    return [7, 3];
  }
  if (/(?:underwear|panties|bra|lingerie|corset|bustier|garter|babydoll|negligee|pajamas|nightgown|bathrobe|towel|sports bra|thong|g-string|lace trim|see-through|sheer)/i.test(e)
    || /(?:内衣|内裤|胸罩|情趣内衣|束腰|吊袜带|睡衣|睡裙|浴袍|浴巾|运动内衣|丁字裤|透视|半透明)/.test(z)) {
    return [7, 2];
  }
  if (/(?:shoes|boots|high heels|sandals|loafers|sneakers|barefoot|mary janes|knee boots|thigh boots|ankle boots|slippers|geta|zori|platform|pumps|stiletto)/i.test(e)
    || /(?:鞋子|靴子|高跟鞋|凉鞋|乐福鞋|运动鞋|赤脚|光脚|玛丽珍|长靴|短靴|拖鞋|木屐|厚底鞋)/.test(z)) {
    return [7, 1];
  }
  if (/(?:pantyhose|stockings|thighhighs|kneehighs|socks|tights|leggings|fishnet|leg warmers|loose socks|ankle socks|thigh strap|leg ribbon|anklet|zettai ryouiki|torn pantyhose)/i.test(e)
    || /(?:连裤袜|丝袜|过膝袜|长筒袜|短袜|打底裤|渔网袜|堆堆袜|腿环|破损丝袜|黑丝|白丝)/.test(z)) {
    return [7, 0];
  }

  // 5: 上装外套
  if (/(?:dress|sundress|evening gown|wedding dress|cocktail dress|minidress|maxi dress|summer dress|strapless dress|halter dress|backless dress|china dress|pinafore)/i.test(e)
    || /(?:连衣裙|礼服|晚礼服|吊带裙|露背裙|短连衣裙|长连衣裙|背带裙)/.test(z)) {
    return [5, 3];
  }
  if (/(?:jacket|coat|trench coat|blazer|overcoat|parka|windbreaker|cardigan|vest|waistcoat|bolero|shawl|poncho|fur trim|open jacket|cropped jacket|denim jacket|leather jacket)/i.test(e)
    || /(?:夹克|外套|大衣|风衣|西装外套|开衫|马甲|披肩|皮夹克|牛仔外套|羽绒服)/.test(z)) {
    return [5, 2];
  }
  if (/(?:sweater|hoodie|turtleneck|pullover|knit|ribbed sweater|virgin killer sweater|sweatshirt|oversized sweater)/i.test(e)
    || /(?:毛衣|卫衣|帽衫|高领毛衣|针织衫|露背毛衣|宽松毛衣)/.test(z)) {
    return [5, 1];
  }
  if (/(?:shirt|blouse|t-shirt|camisole|tank top|crop top|tube top|halterneck|off-shoulder|sleeveless|long sleeves|short sleeves|puffy sleeves|detached sleeves|collar|open shirt|unbuttoned|tucked|frills|lace|wet clothes|oversized shirt)/i.test(e)
    || /(?:衬衫|上衣|T恤|吊带|背心|露脐装|抹胸|露肩|无袖|长袖|短袖|泡泡袖|袖套|荷叶边|蕾丝|湿衣|解开纽扣)/.test(z)) {
    return [5, 0];
  }

  // 6: 下装裙裤
  if (/(?:jeans|pants|trousers|slacks|cargo pants|sweatpants|capri|overalls|bell-bottoms|wide-leg pants|high-waist pants)/i.test(e)
    || /(?:牛仔裤|长裤|西裤|工装裤|运动裤|背带裤|阔腿裤|喇叭裤)/.test(z)) {
    return [6, 3];
  }
  if (/(?:shorts|short shorts|denim shorts|bike shorts|dolphin shorts|hotpants|buruma|bloomers)/i.test(e)
    || /(?:短裤|牛仔短裤|热裤|安全裤|运动短裤|灯笼裤)/.test(z)) {
    return [6, 2];
  }
  if (/(?:long skirt|maxi skirt|midi skirt|pencil skirt|mermaid skirt|layered skirt|high-waist skirt|suspenders skirt)/i.test(e)
    || /(?:长裙|半身长裙|包臀裙|鱼尾裙|多层裙|高腰裙)/.test(z)) {
    return [6, 1];
  }
  if (/(?:skirt|miniskirt|microskirt|pleated skirt|plaid skirt|frilled skirt|bubble skirt|denim skirt|suspender skirt)/i.test(e)
    || /(?:裙子|短裙|超短裙|百褶裙|格纹裙|荷叶边裙|蓬蓬裙|牛仔裙)/.test(z)) {
    return [6, 0];
  }

  // 4: 手脚细节
  if (/(?:barefoot|feet|foot|toes|soles|tiptoes|foot focus|stepping|footjob|shoe dangle|taking off shoes)/i.test(e)
    || /(?:赤脚|脚部|脚趾|脚底|踮脚|足部|踩踏|脱鞋)/.test(z)) {
    return [4, 3];
  }
  if (/(?:crossed legs|leg up|leg lift|knees up|knees together|spread legs|thighs|leg focus|kneeling|wariza|seiza|indian style|m-shaped legs)/i.test(e)
    || /(?:翘腿|抬腿|屈膝|并膝|张腿|大腿|跪坐|鸭子坐|正坐|盘腿|M字腿)/.test(z)) {
    return [4, 2];
  }
  if (/(?:arms up|arms behind back|arms behind head|crossed arms|outstretched arms|raised arm|arm behind head|stretching|hug own legs|hugging own)/i.test(e)
    || /(?:举手|双手背在身后|抱头|抱臂|张开双臂|伸懒腰|环抱)/.test(z)) {
    return [4, 1];
  }
  if (/(?:hand|hands|finger|fingers|peace sign|\bv\b|heart hands|finger gun|thumbs up|shushing|finger to mouth|hand to own mouth|covering face|covering eyes|hands on hips|waving|pointing|clapping|saluting|praying|clenched hands|reaching|holding|grabbing|gloves|fingernails|nail polish)/i.test(e)
    || /(?:手势|手指|比耶|剪刀手|比心|手指枪|点赞|嘘声|手指放嘴边|捂脸|遮眼|叉腰|挥手|指着|鼓掌|敬礼|祈祷|握拳|伸手|手套|指甲|美甲)/.test(z)) {
    return [4, 0];
  }

  // 3: 姿势动作
  if (/(?:looking at viewer|looking back|looking down|looking up|looking away|looking to the side|head tilt|turning around|arched back|contrapposto|posing|pose|dynamic pose|leaning forward|leaning back|bending over|slouching)/i.test(e)
    || /(?:看镜头|回眸|回头|低头|抬头|移开视线|侧看|歪头|转身|拱背|姿势|动态姿势|前倾|后仰|弯腰|倚靠)/.test(z)) {
    return [3, 3];
  }
  if (/(?:eating|drinking|cooking|reading|writing|drawing|singing|playing|sleeping|napping|resting|bathing|selfie|taking picture|talking|listening|working|studying|shopping|cleaning|brushing|combing)/i.test(e)
    || /(?:吃饭|喝|做饭|阅读|看书|写字|画画|唱歌|弹奏|睡觉|打盹|休息|泡澡|自拍|拍照|交谈|听音乐|工作|学习|购物|打扫|梳头)/.test(z)) {
    return [3, 2];
  }
  if (/(?:jumping|leaping|running|walking|dancing|flying|floating|swimming|diving|fighting|aiming|shooting|slashing|casting|climbing|falling|spinning|twirling|balancing|riding|driving|skipping|chasing|dodging)/i.test(e)
    || /(?:跳跃|奔跑|行走|走路|跳舞|飞行|漂浮|游泳|潜水|战斗|瞄准|射击|挥砍|施法|攀爬|坠落|旋转|平衡|骑乘|驾驶)/.test(z)) {
    return [3, 1];
  }
  if (/(?:sitting|standing|lying|kneeling|squatting|crouching|fetal position|all fours|on back|on stomach|on side|leaning|bowing|curtsy|straddling)/i.test(e)
    || /(?:坐着|坐姿|站着|站立|躺着|卧姿|跪着|跪姿|蹲着|蹲姿|蜷缩|四肢着地|仰卧|俯卧|侧卧|鞠躬|行礼)/.test(z)) {
    return [3, 0];
  }

  // 9: 配饰道具
  if (/(?:hat|cap|beret|hood|veil|tiara|crown|hairpin|hairclip|hair ornament|hairband|headband|hair ribbon|hair bow|hair flower|headpiece|maid headdress|bonnet|headphones|earphones|glasses|sunglasses|eyepatch|monocle|mask)/i.test(e)
    || /(?:帽子|贝雷帽|兜帽|头纱|皇冠|王冠|发卡|发夹|发饰|发箍|发带|蝴蝶结|花饰|女仆头饰|耳机|眼镜|墨镜|眼罩|单片眼镜|面具|口罩)/.test(z)) {
    return [9, 0];
  }
  if (/(?:earrings|necklace|pendant|choker|bracelet|bangle|ring|watch|wristband|necktie|bowtie|ribbon|scarf|belt|sash|brooch|chain|jewelry|collar|armband)/i.test(e)
    || /(?:耳环|耳钉|项链|吊坠|项圈|手镯|手链|戒指|手表|领带|领结|丝带|围巾|腰带|胸针|链条|首饰|臂章)/.test(z)) {
    return [9, 1];
  }
  if (/(?:sword|katana|blade|dagger|spear|lance|axe|hammer|bow|arrow|gun|rifle|pistol|staff|wand|shield|scabbard|grimoire|weapon|scythe|whip|kunai|shuriken|crossbow)/i.test(e)
    || /(?:剑|武士刀|匕首|长枪|斧|锤|弓|箭|枪|手枪|步枪|法杖|魔杖|盾牌|剑鞘|魔法书|武器|镰刀|鞭子|苦无|手里剑)/.test(z)) {
    return [9, 2];
  }
  if (/(?:book|scroll|notebook|pen|pencil|brush|phone|smartphone|laptop|camera|umbrella|parasol|bag|backpack|handbag|suitcase|cup|mug|teacup|glass|wine glass|bottle|plate|bowl|fork|spoon|chopsticks|cake|ice cream|candy|lollipop|chocolate|coffee|tea|food|fruit|flower|bouquet|rose|plush|stuffed|doll|pillow|cushion|blanket|mirror|clock|lantern|candle|lamp|guitar|violin|piano|microphone|bicycle|skateboard|card|cards|dice|key|fan|folding fan|cigarette|pipe)/i.test(e)
    || /(?:书|卷轴|笔记本|笔|手机|电脑|相机|雨伞|阳伞|包|背包|手提包|行李箱|杯子|茶杯|酒杯|瓶子|蛋糕|冰淇淋|糖果|棒棒糖|巧克力|咖啡|茶|食物|水果|花束|玫瑰|玩偶|抱枕|枕头|镜子|时钟|灯笼|蜡烛|台灯|吉他|小提琴|钢琴|麦克风|自行车|卡牌|骰子|钥匙|扇子|折扇|香烟)/.test(z)) {
    return [9, 3];
  }

  // 10: 场景室内
  if (/(?:dungeon|castle interior|throne room|palace|cathedral|church|shrine interior|temple interior|laboratory|greenhouse|stage|concert|museum|aquarium|spaceship|cockpit|ballroom|tavern|inn)/i.test(e)
    || /(?:地牢|城堡内部|王座|宫殿|大教堂|教堂|实验室|温室|舞台|博物馆|水族馆|飞船|驾驶舱|舞厅|酒馆|旅馆)/.test(z)) {
    return [10, 3];
  }
  if (/(?:cafe|coffee shop|restaurant|bar|shop|store|mall|bakery|convenience store|supermarket|salon|arcade|karaoke|cinema|theater)/i.test(e)
    || /(?:咖啡厅|餐厅|酒吧|商店|商场|面包店|便利店|超市|游戏厅|电影院|剧院)/.test(z)) {
    return [10, 2];
  }
  if (/(?:classroom|school|library|office|hospital|infirmary|gymnasium|locker room|hallway|corridor|stairs|elevator|train interior|bus interior|subway)/i.test(e)
    || /(?:教室|学校|图书馆|办公室|医院|保健室|体育馆|更衣室|走廊|楼梯|电梯|车厢|电车内)/.test(z)) {
    return [10, 1];
  }
  if (/(?:indoors|bedroom|living room|kitchen|bathroom|onsen|hot spring|tatami|shoji|ryokan|on bed|on floor|on couch|on sofa|at table|window|doorway|chair|desk|table|bed|room|interior|curtains|bookshelf|fireplace|bathtub|shower)/i.test(e)
    || /(?:室内|卧室|客厅|厨房|浴室|温泉|榻榻米|障子|床上|地板|沙发|窗边|门廊|房间|窗帘|书架|壁炉|浴缸|淋浴)/.test(z)) {
    return [10, 0];
  }

  // 11: 场景室外
  if (/(?:castle|ruins|shrine|temple|torii|pagoda|cyberpunk|steampunk|fantasy|sci-fi|space|starry sky|milky way|planet|moon|floating island|cliff|cave|volcano|ancient|medieval)/i.test(e)
    || /(?:城堡|废墟|神社|寺庙|鸟居|宝塔|赛博朋克|蒸汽朋克|奇幻|科幻|太空|星空|银河|浮空岛|悬崖|洞穴|遗迹)/.test(z)) {
    return [11, 3];
  }
  if (/(?:city|street|alley|crosswalk|sidewalk|bridge|rooftop|balcony|cityscape|skyline|building|skyscraper|station|railroad|park|amusement park|ferris wheel|festival|fireworks|market|plaza|square|town|village)/i.test(e)
    || /(?:城市|街道|小巷|斑马线|人行道|桥梁|天台|屋顶|阳台|都市|摩天楼|车站|铁道|公园|游乐园|摩天轮|祭典|烟花|集市|广场|小镇|村庄)/.test(z)) {
    return [11, 2];
  }
  if (/(?:beach|ocean|sea|shore|coast|river|lake|pond|waterfall|pool|swimming pool|underwater|harbor|pier|dock|ship|deck|boat|island)/i.test(e)
    || /(?:海滩|沙滩|大海|海边|海岸|河边|湖边|池塘|瀑布|泳池|水下|港口|码头|船|甲板|小船|岛屿)/.test(z)) {
    return [11, 1];
  }
  if (/(?:outdoors|forest|woods|jungle|garden|flower field|meadow|grass|on grass|mountain|hill|desert|snowfield|tree|cherry tree|bamboo|sky|blue sky|cloudy sky|night sky|clouds|scenery|landscape|nature|simple background|gradient background|white background|black background)/i.test(e)
    || /(?:室外|森林|树林|丛林|花园|花海|草地|山峰|山丘|沙漠|雪地|树木|樱花树|竹林|天空|蓝天|夜空|云朵|风景|自然|纯色背景|渐变背景)/.test(z)) {
    return [11, 0];
  }

  return null;
}

// 加载由 import_codex_packs.mjs 产出的法典权威词表（m > d），支持 .json 与 .json.gz（CI 友好）
function loadCodexPriorityMaps() {
  const gzPath = path.join(CACHE_DIR, 'codex_dm_priority_v1.json.gz');
  const rawPath = path.join(CACHE_DIR, 'codex_dm_priority_v1.json');
  const mMap = new Map();
  const dMap = new Map();
  const target = fs.existsSync(gzPath) ? gzPath : (fs.existsSync(rawPath) ? rawPath : '');
  if (target) {
    try {
      const text = target.endsWith('.gz')
        ? zlib.gunzipSync(fs.readFileSync(target)).toString('utf8')
        : fs.readFileSync(target, 'utf8');
      const parsed = JSON.parse(text);
      for (const [k, v] of Object.entries(parsed.m || {})) {
        const nk = normTag(k);
        if (nk && typeof v === 'string' && v.trim()) mMap.set(nk, v.trim());
      }
      for (const [k, v] of Object.entries(parsed.d || {})) {
        const nk = normTag(k);
        if (nk && typeof v === 'string' && v.trim()) dMap.set(nk, v.trim());
      }
      console.log(`Loaded codex priority maps (${path.basename(target)}): m=${mMap.size}, d=${dMap.size}`);
    } catch (err) {
      console.warn('[warn] Failed to read codex priority map:', err.message);
    }
  }
  return { mMap, dMap };
}

const { mMap: codexMMap, dMap: codexDMap } = loadCodexPriorityMaps();

const db = new DatabaseSync(SQLITE_PATH, { readOnly: true });
const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").get().name;
console.log('SQLite table:', tbl);

// Pull all category=0 (general) and high-post category=5 (meta) translated rows ordered by post_count DESC
const rows = db.prepare(`SELECT name, cn_name, post_count FROM ${tbl} WHERE category = 0 AND cn_name IS NOT NULL AND cn_name != '' ORDER BY post_count DESC`).all();
const metaRows = db.prepare(`SELECT name, cn_name, post_count FROM ${tbl} WHERE category = 5 AND post_count >= ? AND cn_name IS NOT NULL AND cn_name != '' ORDER BY post_count DESC`).all(FFDKJ_META_MIN_POSTS);
console.log(`Total translated tags in ffdkj: cat=0 -> ${rows.length}, cat=5(>=${FFDKJ_META_MIN_POSTS}) -> ${metaRows.length}`);

// 1. Build 16-category + 2-level subcategory curated Danbooru tag bank (sorted by postCount DESC, prioritizing codex m > d > ffdkj)
const curated = [];
const seenEn = new Set();
const catCounts = new Array(TAXONOMY.length).fill(0);
const subCounts = TAXONOMY.map((c) => new Array(c.subs.length).fill(0));
let curatedCodexOverrideCount = 0;

for (const r of rows) {
  const en = String(r.name || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  const ffZh = String(r.cn_name || '').trim();
  const pc = Number(r.post_count) || 0;
  if (!en || !ffZh || en.length < 2 || pc < CURATED_MIN_POSTS) continue;
  const low = normTag(en);
  if (!low || seenEn.has(low)) continue;
  if (EXCLUDE_EN_RE.test(low) || EXCLUDE_GORE_RE.test(low)) continue;

  // 严格优先采用法典手工 m > 法典标准 d > ffdkj
  const codexZh = codexMMap.get(low) || codexDMap.get(low) || '';
  const zh = codexZh || ffZh;
  const matched = classifyTag(low, zh);
  if (!matched) continue;

  const [catIdx, subIdx] = matched;
  if (pc < 600 && catCounts[catIdx] >= CURATED_SOFT_CAP_PER_CAT) continue;

  seenEn.add(low);
  catCounts[catIdx]++;
  subCounts[catIdx][subIdx]++;
  if (codexZh) curatedCodexOverrideCount++;
  // 向后兼容：[en, zh, catIdx, postCount, subIdx, srcCode]（'c'=法典精译 / 'd'=D站词典）
  curated.push([en, zh, catIdx, pc, subIdx, codexZh ? 'c' : 'd']);
}

// 确保严格按 postCount DESC 排序（每个大类/子类内部自然保持热度降序）
curated.sort((a, b) => b[3] - a[3]);

fs.mkdirSync(DICT_DIR, { recursive: true });
const bankPayload = {
  schema: 2,
  categories: TAXONOMY.map((c) => c.label),
  subCategories: TAXONOMY.map((c) => c.subs),
  updatedAt: new Date().toISOString().slice(0, 10),
  source: '法典图鉴手工词库 + ffdkj-Danbooru_Tag-Chinese-English-Translation-Table (MIT)',
  sourceUrl: 'https://github.com/ffdkj/ffdkj-Danbooru_Tag-Chinese-English-Translation-Table',
  tags: curated, // [en, zh, catIdx, postCount, subIdx]
};
const bankRaw = Buffer.from(JSON.stringify(bankPayload), 'utf8');
const bankGz = zlib.gzipSync(bankRaw, { level: 9 });
fs.writeFileSync(path.join(DICT_DIR, 'danbooru_tags_curated.json.gz'), bankGz);

console.log(`Built danbooru_tags_curated.json.gz (schema=2, 16 cats): ${curated.length} tags (codexPriority=${curatedCodexOverrideCount}), gzip=${(bankGz.length / 1024).toFixed(1)} KB`);
TAXONOMY.forEach((c) => {
  const subSummary = c.subs.map((s, si) => `${s}:${subCounts[c.id][si]}`).join(', ');
  console.log(`  [${c.id}] ${c.label}: ${catCounts[c.id]} (${subSummary})`);
});

// 2. Enrich dict/tag_zh_dict.json.gz under strict precedence: codex m > codex d > ffdkj > codex AI a
const dictGzPath = path.join(DICT_DIR, 'tag_zh_dict.json.gz');
const metaPath = path.join(DICT_DIR, 'tag_zh_meta.json');
if (fs.existsSync(dictGzPath)) {
  const dictObj = JSON.parse(zlib.gunzipSync(fs.readFileSync(dictGzPath)).toString('utf8'));
  if (!dictObj.d || typeof dictObj.d !== 'object') dictObj.d = {};
  if (!dictObj.a || typeof dictObj.a !== 'object') dictObj.a = {};

  // 2.0 幂等防御：先重申法典标准 d 与法典手工 m（即便重复运行本脚本，也绝不允许 ffdkj 覆盖法典释义）
  for (const [k, v] of codexDMap.entries()) {
    dictObj.d[k] = v;
    if (Object.prototype.hasOwnProperty.call(dictObj.a, k)) delete dictObj.a[k];
  }
  for (const [k, v] of codexMMap.entries()) {
    dictObj.d[k] = v;
    if (Object.prototype.hasOwnProperty.call(dictObj.a, k)) delete dictObj.a[k];
  }

  // Build normalized ffdkj lookup map (cat=0 + high-post cat=5)
  const ffMap = new Map();
  const rankedCandidates = [];
  for (const r of rows) {
    const k = normTag(r.name);
    const zh = String(r.cn_name || '').trim();
    const pc = Number(r.post_count) || 0;
    if (!k || k.length < 2 || !zh) continue;
    if (!ffMap.has(k)) {
      ffMap.set(k, zh);
      if (pc >= FFDKJ_GENERAL_MIN_POSTS) rankedCandidates.push([k, zh, pc]);
    }
  }
  for (const r of metaRows) {
    const k = normTag(r.name);
    const zh = String(r.cn_name || '').trim();
    const pc = Number(r.post_count) || 0;
    if (!k || k.length < 2 || !zh) continue;
    if (!ffMap.has(k)) {
      ffMap.set(k, zh);
      rankedCandidates.push([k, zh, pc]);
    }
  }
  rankedCandidates.sort((a, b) => b[2] - a[2]);

  // 2a. Upgrade existing AI translations in dictObj.a -> dictObj.d ONLY when not in codex m/d (already guaranteed since m/d are in dictObj.d)
  let upgradedFromAi = 0;
  for (const k of Object.keys(dictObj.a)) {
    if (!Object.prototype.hasOwnProperty.call(dictObj.d, k) && ffMap.has(k)) {
      dictObj.d[k] = ffMap.get(k);
      delete dictObj.a[k];
      upgradedFromAi++;
    }
  }

  // 2b. Guarantee curated bank tags + atlas outfit/appearance whitelist tags are in dictObj.d (never overwriting existing dictObj.d!)
  let newlyAdded = 0;
  let atlasMatchedAdded = 0;
  const addToDictDIfMissing = (k, zh) => {
    if (!k || !zh) return false;
    // 严格保护：dictObj.d 中已有的法典手工 m 与法典标准 d 永不被覆盖
    if (Object.prototype.hasOwnProperty.call(dictObj.d, k)) return false;
    dictObj.d[k] = zh;
    if (Object.prototype.hasOwnProperty.call(dictObj.a, k)) delete dictObj.a[k];
    newlyAdded++;
    return true;
  };

  for (const item of curated) {
    addToDictDIfMissing(normTag(item[0]), item[1]);
  }

  const atlasWhitelistFile = path.join(CACHE_DIR, 'atlas_tag_whitelist_v1.json');
  if (fs.existsSync(atlasWhitelistFile)) {
    const atlasList = JSON.parse(fs.readFileSync(atlasWhitelistFile, 'utf8'));
    for (const nk of atlasList) {
      if (ffMap.has(nk) && addToDictDIfMissing(nk, ffMap.get(nk))) {
        atlasMatchedAdded++;
      }
    }
  }

  // 2c. Popularity-ordered batch expansion from ffdkj until hitting TARGET_GZIP_MAX_BYTES (4.2MB)
  const measureGzip = (level = 6) => zlib.gzipSync(Buffer.from(JSON.stringify(dictObj), 'utf8'), { level }).length;
  let estGzBytes = measureGzip(6);
  let ffdkjMinPostIncluded = FFDKJ_GENERAL_MIN_POSTS;
  let batchAdded = [];

  for (let i = 0; i < rankedCandidates.length; i++) {
    const [k, zh, pc] = rankedCandidates[i];
    if (Object.prototype.hasOwnProperty.call(dictObj.d, k)) continue;
    dictObj.d[k] = zh;
    if (Object.prototype.hasOwnProperty.call(dictObj.a, k)) delete dictObj.a[k];
    batchAdded.push(k);
    ffdkjMinPostIncluded = pc;

    if (batchAdded.length >= FFDKJ_BATCH_SIZE || i === rankedCandidates.length - 1) {
      estGzBytes = measureGzip(6);
      if (estGzBytes > TARGET_GZIP_MAX_BYTES) {
        // 回滚超预算批次，再尝试半批填充，保证最终 gzip 稳落在 2.5MB~4.5MB 手机友好区间
        for (const rk of batchAdded) delete dictObj.d[rk];
        const half = Math.floor(batchAdded.length / 2);
        for (let j = 0; j < half; j++) {
          const rk = batchAdded[j];
          dictObj.d[rk] = ffMap.get(rk);
        }
        if (measureGzip(6) > TARGET_GZIP_MAX_BYTES) {
          for (let j = 0; j < half; j++) delete dictObj.d[batchAdded[j]];
        } else {
          newlyAdded += half;
        }
        batchAdded = [];
        break;
      }
      newlyAdded += batchAdded.length;
      batchAdded = [];
    }
  }

  const newRaw = Buffer.from(JSON.stringify(dictObj), 'utf8');
  const newGz = zlib.gzipSync(newRaw, { level: 9 });
  fs.writeFileSync(dictGzPath, newGz);

  if (fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.updatedAt = new Date().toISOString().slice(0, 10);
    meta.priorityOrder = ['codex_manual_m', 'codex_dict_d', 'ffdkj_danbooru', 'codex_ai_a'];
    meta.translatedDictCount = Object.keys(dictObj.d).length;
    meta.translatedAiCount = Object.keys(dictObj.a).length;
    meta.totalTranslated = meta.translatedDictCount + meta.translatedAiCount;
    meta.gzipBytes = newGz.length;
    meta.rawBytes = newRaw.length;
    meta.ffdkjUpgradedFromAi = upgradedFromAi;
    meta.ffdkjNewlyAdded = newlyAdded;
    meta.ffdkjAtlasMatchedAdded = atlasMatchedAdded;
    meta.ffdkjMinPostCountIncluded = ffdkjMinPostIncluded;
    meta.curatedTagBank = {
      schema: 2,
      file: 'dict/danbooru_tags_curated.json.gz',
      count: curated.length,
      codexPriorityCount: curatedCodexOverrideCount,
      gzipBytes: bankGz.length,
      categories: TAXONOMY.map((c) => ({
        label: c.label,
        count: catCounts[c.id],
        subCategories: c.subs.map((s, si) => ({ label: s, count: subCounts[c.id][si] })),
      })),
    };
    meta.credits = {
      note: '仅用于前端界面中文释义与摸鱼台中文找标签，绝不发送中文到生图提示词。严格按法典手工校对 > 法典标准词库 > ffdkj Danbooru 中英文对照表（MIT）> AI 补全优先级融合，致谢法典图鉴（https://novelai.quicktagcloud.com/，站长 Enter）与 Auto-NovelAI-Refactor（GPL-3.0）。',
      sources: [
        { name: '法典图鉴 · NovelAI Tag Atlas', url: 'https://novelai.quicktagcloud.com/' },
        { name: 'Auto-NovelAI-Refactor (GPL-3.0)', url: 'https://github.com/zhulinyv/Auto-NovelAI-Refactor' },
        { name: 'ffdkj · Danbooru Tag 中英文对照表 (MIT)', url: 'https://github.com/ffdkj/ffdkj-Danbooru_Tag-Chinese-English-Translation-Table' },
      ],
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  }
  console.log(`Enriched tag_zh_dict.json.gz: upgraded ${upgradedFromAi} AI->dict, added ${newlyAdded} general/meta tags (atlasMatched=${atlasMatchedAdded}, minPost=${ffdkjMinPostIncluded}), total dict=${Object.keys(dictObj.d).length} + ai=${Object.keys(dictObj.a).length}, gzip=${(newGz.length / 1024 / 1024).toFixed(2)} MB`);
}
