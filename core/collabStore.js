import {isCreatureAsset,creaturePromptPrefix} from './artSubjectType.js';
import {reuseCharacterCostumes} from './characterCostumeReuse.js';
import {CHARACTER_REFERENCE_LEAD,filterReferencedWardrobe} from './characterWardrobePrompt.js';
import {chineseEpisodeNumber} from './collabEpisodes.js';
import episodeTitle from '../cloud-backend/shared/episode-title.json' with {type:'json'};
import artRules from '../cloud-backend/shared/art-asset-rules.json' with {type:'json'};
// ============================================================
// collabStore.js — 项目协作领域逻辑（纯函数）
// 身份权限 / 美术清单解析 / 资产复用识别
// ============================================================

export const COLLAB_ROLES = { producer: '制片', artist: '协作者', collaborator: '协作者', artist_collaborator: '协作者' };

export const COLLAB_SECTIONS = [
  ['info', '信息读取'],
  ['art-review', '清单核实'],
  ['art', '美术'],
  ['assets', '资产'],
  ['voices', '音色'],
  ['storyboard', '分镜'],
  ['video-pool', '视频池'],
  ['editing', '剪辑'],
  ['invite', '邀请协作'],
  ['stats', '数据'],
  ['group', '项目群'],
];

const memberSections = COLLAB_SECTIONS.map(([key]) => key).filter(key=>key!=='invite'&&key!=='stats');
export function collaborationRole(project,accountId) {
  if (project?.owner_id && String(project.owner_id)===String(accountId)) return 'producer';
  if (!project?.owner_id && project?.myRole==='producer') return 'producer';
  return Object.hasOwn(COLLAB_ROLES,project?.myRole) ? 'collaborator' : null;
}
export const sectionsForRole = role => role==='producer' ? COLLAB_SECTIONS.map(([key])=>key) : Object.hasOwn(COLLAB_ROLES,role) ? memberSections : [];
export const canSee = (role, section) => sectionsForRole(role).includes(section);

export const COLLAB_STYLES = ['AI真人', '3D动漫', '2D动漫'];

export const ASSET_CATEGORIES = { character: '人物', scene: '场景', prop: '道具' };

// ---------- 默认生图前置。用户的逐资产设置与描述一同保存、同步。 ----------
export const PREVIOUS_3D_CHARACTER_PROMPT_PREFIX = '新中式3D国漫角色，融合英式动画的柔和质感与东方古典审美，极具东方温婉气韵，虚拟引擎5超高清渲染，8K极致精度。线条流畅灵动，五官精致舒展，自带古典故事感，光影柔和通透，色彩雅致高级。精准还原国风织锦、刺绣、纱质面料的细腻质感，发丝根根分明，皮肤纹理自然真实，材质表现整体画面唯美大气。白色背景，4格统一排版，左侧1格为胸像大头特写，右侧3格为全身照三视图，所有画面中的主体完全一致，面部特征完全统一、发型完全同一、服装、完全统一，身材比例完全统一。';
export const CHARACTER_PROMPT_PREFIXES = {
  'AI真人': '真人拍摄，但不能跟现实当中任何的明星撞脸。真人写实人像摄影，8K超高清原生画质，电影级柔和自然光影，无畸变广角，还原真实人像质感。皮肤通透细腻，精准呈现皮肤的次表面散射，自带自然原生的珠光光泽，超逼真还原皮肤纹理、原生毛孔、面部细碎绒毛等细节，五官立体精致，画面干净通透，光影过渡自然，整体真实与呼吸感，细节拉满。白色背景，4格统一排版，左侧1格为胸像大头特写，右侧3格为全身照三视图，所有画面中的主体完全一致，面部特征完全统一、发型完全同一、服装、完全统一，身材比例完全统一。',
  '3D动漫': '高质量 3D CG 漫剧画面，现代游戏引擎的电影级渲染，达到虚幻引擎与皮克斯级动画电影的精细度。人物为半写实的风格化造型：五官精致且可辨，身体结构干净、可信，人物比例在各镜头中一致。皮肤着色保留细腻纹理与自然的次表面透光；服装、道具和环境采用清晰的 PBR 材质，表面细节丰富而不过度油亮。使用带有柔和轮廓光的电影化体积照明、自然景深和统一的电影调色；环境设计具体、层次分明，主体清晰对焦。跨镜头保持同一角色的面部结构、发型、体型、服装轮廓与材质响应。避免平板照明、塑料或蜡像般的皮肤、低模且模糊的画质、纯二维平涂赛璐璐效果，以及日漫式墨线造型。白色背景，4格统一排版，左侧1格为胸像大头特写，右侧3格为全身照三视图，所有画面中的主体完全一致，面部特征完全统一、发型完全同一、服装、完全统一，身材比例完全统一。',
  '2D动漫': '风格:日本二次元动画风格，整体经典日漫2D手绘动画风格，4K超高清，细腻光影，强情绪张力，全程画风统一不跳变，无厚涂质感，细腻的人物情绪刻画，流畅无崩坏动画。白色背景，4格统一排版，左侧1格为胸像大头特写，右侧3格为全身照三视图，所有画面中的主体完全一致，面部特征完全统一、发型完全同一、服装、完全统一，身材比例完全统一。',
};
const CURRENT_CHARACTER_LAYOUT = '白色背景，4格统一排版，左侧1格为胸像大头特写，右侧3格为全身照三视图，所有画面中的主体完全一致，面部特征完全统一、发型完全同一、服装、完全统一，身材比例完全统一。';
const LEGACY_CHARACTER_LAYOUT = '纯白色背景，4格统一排版，左侧1格为胸像大头特写，右侧3格为全身照，严格按顺序排列：正面全身照、正面（展示穿搭 + 脚 / 腿细节）、侧面（展示身形 + 脚 / 腿侧姿）、背面（展示背影 + 脚 / 腿后侧），所有画面中的主体完全一致，面部特征完全统一、发型完全同一、服装、完全统一，身材比例完全统一。';
const LEGACY_CHARACTER_PROMPT_PREFIXES = Object.fromEntries(Object.entries(CHARACTER_PROMPT_PREFIXES)
  .map(([style, prefix]) => [style, prefix.replace(CURRENT_CHARACTER_LAYOUT, LEGACY_CHARACTER_LAYOUT)]));
const PREVIOUS_3D_LEGACY_LAYOUT_PREFIX = PREVIOUS_3D_CHARACTER_PROMPT_PREFIX.replace(CURRENT_CHARACTER_LAYOUT, LEGACY_CHARACTER_LAYOUT);
export const CHARACTER_PROMPT_PREFIX = CHARACTER_PROMPT_PREFIXES['AI真人'];
export const SCENE_PROMPT_PREFIX = '只要场景不要出现任何人物。';
export const PROP_PROMPT_PREFIX = '纯白背景，不要出现人物。';
const PREVIOUS_PROP_PROMPT_PREFIXES = ['纯白色背景。','纯白背景。'];

// 给资产描述加上类别固定前缀（人物/场景/道具），已有前缀时不重复添加。
const stripCharacterPromptPrefix = (description = '') => {
  let text = String(description || '').trim();
  for (const prefix of [...Object.values(CHARACTER_PROMPT_PREFIXES), ...Object.values(LEGACY_CHARACTER_PROMPT_PREFIXES), PREVIOUS_3D_CHARACTER_PROMPT_PREFIX, PREVIOUS_3D_LEGACY_LAYOUT_PREFIX]) {
    if (text.startsWith(prefix)) text = text.slice(prefix.length).trim();
  }
  return text;
};

export const ASSET_PROMPT_MODES = { single: '单人多视图', creature: '生物多视图', group: '多人群像', free: '自由构图', scene: '场景', prop: '道具' };

export const inferAssetPromptMode = (asset) => {
  if (asset.category !== 'character') return ['scene', 'prop'].includes(asset.category) ? asset.category : 'free';
  const text = `${asset.name || ''}\n${stripCharacterPromptPrefix(asset.description)}`;
  if (isCreatureAsset(asset)) return 'creature';
  // Generic occupations (司机、助理、工作人员) can be one person; require a collective or an explicit count.
  const group = /群像|群演|一群|一众|众人|男女老少|男女老幼|百姓|民众|村民们|弟子们|士兵们|人群|群众|一家[二两三四五六七八九十\d]+口|(?:[2-9]\d*|[二两三四五六七八九十]+)\s*(?:个\s*人|人(?!称)|位(?:人物|角色|男女)|名(?:人物|角色|男女|百姓|村民|士兵|弟子))/.test(text);
  return group ? 'group' : 'single';
};

export const defaultAssetPromptPrefix = (asset, style = 'AI真人', mode = inferAssetPromptMode(asset)) => {
  if (mode === 'free') return '';
  if (mode === 'creature') return creaturePromptPrefix(style);
  if (mode === 'scene') return SCENE_PROMPT_PREFIX;
  if (mode === 'prop') return PROP_PROMPT_PREFIX;
  const single = CHARACTER_PROMPT_PREFIXES[style] || CHARACTER_PROMPT_PREFIX;
  if (mode !== 'group') return single;
  const text = stripCharacterPromptPrefix(asset.description);
  const count = text.match(/([2-9]\d*|[二两三四五六七八九十]+)\s*(?:个\s*人|人(?!称)|位|名)/)?.[1]
    || text.match(/一家([二两三四五六七八九十\d]+)口/)?.[1] || '6';
  const visualStyle = single.split(/(?:纯)?白色背景，4格统一排版/)[0];
  return `${visualStyle}纯白色背景，在同一张完整画面中展示${count}位不同人物的群像，每个人完整全身入镜，人物之间留有间隔，不互相遮挡。人数以资产描述的明确要求为准；年龄与性别遵循描述，未限定时体现男女老少。属于同一类人，但每人的面貌、发型、身形与穿着细节各不相同。使用统一画风与时代设定，不重复同一人物，不使用单人多视图、特写拼贴或分镜排版。`;
};

// A readable envelope fits the existing cloud description field, so all collaborators
// receive the same settings without requiring a server/schema upgrade.
export const serializeAssetPrompt = ({ mode, prefix, content }) =>
  `【生图前置 · ${ASSET_PROMPT_MODES[mode] || ASSET_PROMPT_MODES.free}】\n${prefix || ''}\n\n【资产描述】\n${content || ''}`;

export const readAssetPrompt = (asset, style = 'AI真人') => {
  const raw = String(asset.description || '');
  const normalizedRaw = raw.split(String.fromCharCode(13)).join('');
  const lineBreak = String.fromCharCode(10);
  const headerEnd = normalizedRaw.indexOf(lineBreak);
  const header = headerEnd >= 0 ? normalizedRaw.slice(0, headerEnd) : '';
  const headerMatch = header.match(/^【生图前置 · (单人多视图|生物多视图|多人群像|自由构图|场景|道具)】$/);
  const contentMarker = `${lineBreak}${lineBreak}【资产描述】${lineBreak}`;
  const contentAt = headerEnd >= 0 ? normalizedRaw.indexOf(contentMarker, headerEnd) : -1;
  const saved = headerMatch && contentAt >= 0
    ? [null, headerMatch[1], normalizedRaw.slice(headerEnd + 1, contentAt), normalizedRaw.slice(contentAt + contentMarker.length)]
    : null;
  if (saved) {
    const compositionBinding = saved[2].match(/^【构图绑定 · (project|custom|portrait-four|portrait-five)】\n/);
    if (compositionBinding) saved[2] = saved[2].slice(compositionBinding[0].length);
    const mode = Object.keys(ASSET_PROMPT_MODES).find(key => ASSET_PROMPT_MODES[key] === saved[1]);
    if(mode==='single'&&compositionBinding?.[1]!=='custom'&&isCreatureAsset({...asset,description:saved[3]})&&
      (Object.values(CHARACTER_PROMPT_PREFIXES).includes(saved[2])||Object.values(LEGACY_CHARACTER_PROMPT_PREFIXES).includes(saved[2])||compositionBinding&&compositionBinding[1]!=='custom'))
      return {mode:'creature',prefix:creaturePromptPrefix(style),content:saved[3],customized:false};
    const legacyStyle = Object.keys(LEGACY_CHARACTER_PROMPT_PREFIXES)
      .find(key => saved[2] === LEGACY_CHARACTER_PROMPT_PREFIXES[key]);
    const inheritedCurrentStyle = Object.keys(CHARACTER_PROMPT_PREFIXES)
      .find(key => saved[2].startsWith(CHARACTER_PROMPT_PREFIXES[key]));
    const inheritedLegacyStyle = Object.keys(LEGACY_CHARACTER_PROMPT_PREFIXES)
      .find(key => saved[2].startsWith(LEGACY_CHARACTER_PROMPT_PREFIXES[key]));
    if (asset.category === 'prop' && mode === 'single' && (inheritedCurrentStyle || inheritedLegacyStyle)) {
      const inheritedPrefix = inheritedCurrentStyle
        ? CHARACTER_PROMPT_PREFIXES[inheritedCurrentStyle]
        : LEGACY_CHARACTER_PROMPT_PREFIXES[inheritedLegacyStyle];
      const addition = saved[2].slice(inheritedPrefix.length).trim();
      return { mode: 'prop', prefix: [PROP_PROMPT_PREFIX, addition].filter(Boolean).join('\n'), content: saved[3], customized: Boolean(addition) };
    }
    let prefix = saved[2];
    if(asset.category==='prop'&&mode==='prop'&&PREVIOUS_PROP_PROMPT_PREFIXES.includes(prefix))prefix=PROP_PROMPT_PREFIX;
    if (legacyStyle && mode === 'group') prefix = defaultAssetPromptPrefix({ ...asset, description: saved[3] }, legacyStyle, mode);
    else if (mode === 'single' && prefix.includes(LEGACY_CHARACTER_LAYOUT)) prefix = prefix.replaceAll(LEGACY_CHARACTER_LAYOUT, CURRENT_CHARACTER_LAYOUT);
    else if (mode === 'group') prefix = prefix.replaceAll(LEGACY_CHARACTER_LAYOUT, '').replaceAll(CURRENT_CHARACTER_LAYOUT, '').trim();
    if (asset.category === 'character' && style === '3D动漫') {
      if (mode === 'single' && prefix === PREVIOUS_3D_CHARACTER_PROMPT_PREFIX) prefix = CHARACTER_PROMPT_PREFIXES['3D动漫'];
      if (mode === 'group') {
        const currentDefault = defaultAssetPromptPrefix({ ...asset, description: saved[3] }, style, mode);
        const currentVisual = CHARACTER_PROMPT_PREFIXES['3D动漫'].split(CURRENT_CHARACTER_LAYOUT)[0];
        const previousVisual = PREVIOUS_3D_CHARACTER_PROMPT_PREFIX.split(CURRENT_CHARACTER_LAYOUT)[0];
        if (prefix === currentDefault.replace(currentVisual, previousVisual)) prefix = currentDefault;
      }
    }
    return { mode, prefix, content: saved[3], customized: !compositionBinding || compositionBinding[1] === 'custom' };
  }
  const mode = inferAssetPromptMode(asset);
  const prefix = defaultAssetPromptPrefix(asset, style, mode);
  let content = stripCharacterPromptPrefix(raw);
  if (asset.category === 'scene' && content.startsWith(SCENE_PROMPT_PREFIX)) content = content.slice(SCENE_PROMPT_PREFIX.length).trim();
  if (asset.category === 'prop') for(const existing of [PROP_PROMPT_PREFIX,...PREVIOUS_PROP_PROMPT_PREFIXES]) {
    if(content.startsWith(existing)){content=content.slice(existing.length).trim();break;}
  }
  return { mode, prefix, content, customized: false };
};

export const withAssetPrefix = (category, description = '', style = 'AI真人') => {
  const { prefix, content } = readAssetPrompt({ category, description }, style);
  return [prefix, content].filter(Boolean).join('\n');
};

export const buildAssetRevisionMessages = ({ instruction, originalContent, category, baseline, portraitReference, world }) => {
  const revision = String(instruction || '').trim();
  if (!revision) throw new Error('修改意见不能为空');
  const categoryLabel = ASSET_CATEGORIES[category] || '资产';
  return [
    {
      role: 'system',
      content: `你是影视美术提示词编辑。请严格按照用户的修改意见，重写${categoryLabel}提示词；保留未要求删除的重要细节，只输出修改后的完整提示词，不要解释。${portraitReference||baseline&&!isCreatureAsset(baseline)?'这是有参考基准的同一人物。保留已有参考资产名称，输出本次改变的服装、鞋履；只有为新服装搭配时才写发型或饰品差异。脸型、五官、肤色、肤质和妆容沿用参考，不描写或改变任何皮肤与妆面细节，身形、年龄和身份也保持一致。':baseline?'以已有生物基准为参考，保留物种和体型，只输出本次可见差异。':''}`,
    },
    {
      role: 'user',
      content: `修改意见（优先执行）：\n${revision}\n\n原始提示词：\n${String(originalContent || '').trim()}${baseline?`\n\n第一套人物基准（事实数据）：\n${JSON.stringify({name:baseline.name,description:readAssetPrompt(baseline).content})}`:''}${world?.genre?`\n\n剧本背景（事实数据；画面文字与当地文化一致）：${JSON.stringify(world.genre)}`:''}`,
    },
  ];
};

// ---------- 资产名解析：【姜蓝-剑道服】 → base=姜蓝 variant=剑道服 ----------
export const parseAssetName = (name) => {
  const clean = String(name || '').replace(/^【|】$/g, '').trim();
  const dash = clean.indexOf('-');
  if (dash < 0) return { base: clean, variant: '' };
  return { base: clean.slice(0, dash).trim(), variant: clean.slice(dash + 1).trim() };
};

// 道具采用“道具名-所属人物”。历史清单曾使用“人物-道具名”，这里只调整展示，
// 保留原始 name 作为云端 ID 和 @引用键，避免已有图片、场景关联失效。
export const displayPropAssetName = (name, assets = []) => {
  const clean = String(name || '').replace(/^【|】$/g, '').trim();
  if (!clean || !assets?.length) return clean;
  const people = new Set(assets.filter(item => item?.category === 'character')
    .map(item => parseAssetName(item.name).base).filter(Boolean));
  const dash = clean.indexOf('-');
  if (dash < 0) return clean;
  const first = clean.slice(0, dash).trim();
  const rest = clean.slice(dash + 1).trim();
  if (people.has(first) && !people.has(rest)) return `${rest}-${first}`;
  return clean;
};

export const displayAssetName = (asset, assets = []) =>
  asset?.category === 'prop' ? assets.length ? displayPropAssetName(asset.name, assets) : asset.displayName || displayPropAssetName(asset.name) : String(asset?.name || '');

// 同一角色的其他形态（用于换装参考 / @引用）
export const findBaseMates = (assets, name) => {
  const { base } = parseAssetName(name);
  if (!base) return [];
  return (assets || []).filter((a) => a.name !== name && parseAssetName(a.name).base === base);
};

// 全剧资产按创建顺序排列，每套妆造的图片按生成顺序排列。
// 默认始终保持最先定稿的角色形象；空字符串是用户明确选择不引用。
const SCENE_TIME = /^(?:凌晨|清晨|黎明|拂晓|早晨|上午|中午|午后|下午|黄昏|傍晚|日|日间|白天|白日|夜|夜间|夜晚|晚上|深夜|午夜|雨夜|雪夜|晨)$/;
const sceneIdentity = (name) => {
  const clean = String(name || '').replace(/^【|】$/g, '').trim();
  const parts = clean.split(/[-—–]/).map((part) => part.trim()).filter(Boolean);
  const zone = /^(?:内|外|内外)$/.test(parts.at(-1) || '') ? parts.pop() : '';
  const time = SCENE_TIME.test(parts.at(-1) || '') ? parts.pop() : '';
  const location = parts.join('-');
  return location && zone ? { location, time, zone, key: `${location}\u0000${zone}` } : null;
};
const sceneLightingDifference = (asset, content) => {
  const clauses = String(content || '').split(/[；;\n]+|(?<=[。！？])\s*(?=[^\s。！？；;：:]{1,24}[：:])/).map((part) => part.trim()).filter(Boolean);
  const lighting = clauses.filter((part) => /^(?:时间(?:\/光线|光线)?(?:差异)?|光线(?:差异)?|照明|色温|天色|日照|晨光|暮色|夜色|环境光)[：:]/.test(part));
  if (lighting.length) return lighting.join('；');
  const time = sceneIdentity(asset.name)?.time;
  return time ? `时间/光线：${time}` : '保持参考图的时间与光线不变';
};
const sceneVariantDifference = (asset, content) => {
  const reference = String(content || '').match(/参考【[^】]+】/)?.[0];
  return [reference, sceneLightingDifference(asset, content)].filter(Boolean).join('；');
};
const referenceGroup = (asset) => {
  if (asset.category === 'scene') return sceneIdentity(asset.name)?.key || `legacy\u0000${parseAssetName(asset.name).base}`;
  return parseAssetName(asset.name).base;
};
const firstEpisodeOf = (asset) => Number(asset.first_episode
  ?? Math.min(...(asset.episodes || []).map(Number).filter(Number.isFinite))) || Number.MAX_SAFE_INTEGER;
const firstSceneOf = asset => Math.min(...(asset.sceneIds || []).map(id=>String(id).match(/^(\d+)-(\d+)$/))
  .filter(match=>match && Number(match[1])===firstEpisodeOf(asset)).map(match=>Number(match[2])));

export const assetReferencePeers = (asset, assets) => {
  const group = referenceGroup(asset);
  const peers = (assets || []).map((item, index) => ({ item, index }))
    .filter(({ item }) => item.category === asset.category && referenceGroup(item) === group)
    .sort((a, b) => firstEpisodeOf(a.item) - firstEpisodeOf(b.item)
      || (asset.category==='character' ? firstSceneOf(a.item)-firstSceneOf(b.item) : 0) || a.index - b.index)
    .map(({ item }) => item);
  return peers;
};

// A costume may first appear in the same episode as the original look. The
// database/list order is not an identity decision: follow its declared anchor.
export const characterReferenceName = asset => {
  if(asset?.category!=='character')return '';
  const source=readAssetPrompt(asset).content;
  const name=source.match(/参考\s*【([^】]+)】/)?.[1]||asset.referenceName||'';
  const clean=String(name).replace(/^【|】$/g,'').trim();
  return clean&&parseAssetName(`【${clean}】`).base===parseAssetName(asset.name).base&&`【${clean}】`!==asset.name?`【${clean}】`:'';
};
export const characterBaselineAsset = (asset,assets=[]) => {
  const peers=assetReferencePeers(asset,assets);
  const declared=characterReferenceName(asset);
  // Derived metadata may be stale on older rows. Do not let it override the
  // real root in a complete group, or choose a later costume in a projection
  // whose actual root is absent.
  if(!declared&&asset.characterBaselineName&&!peers.some(a=>a.name===asset.characterBaselineName))return null;
  // A historical manually-added “Name-” placeholder is a costume, not a new actor root.
  const roots=peers.filter(a=>!characterReferenceName(a));
  const namedRoots=roots.filter(a=>!/-\s*】?$/.test(a.name));
  let first=declared?peers.find(a=>a.name===declared):namedRoots[0]||roots[0]||peers[0];
  const visited=new Set();
  while(first){
    if(visited.has(first.name))return null;
    visited.add(first.name);
    const next=characterReferenceName(first);
    if(!next)return first;
    first=peers.find(a=>a.name===next);
  }
  return null;
};
export function wardrobeDescription(baseline,description=''){
 const text = String(description).replace(CHARACTER_REFERENCE_LEAD, '').trim();
 const content = isCreatureAsset(baseline) ? text : referencedWardrobeContent(text, { keepSurfaceState: true });
 return `参考${baseline.name}；${content || '服装差异：待补充。'}`;
}
const hasReferenceImage = item => Boolean(item?.images?.some(image=>image.url)||item?.image_url);
export const projectAssetReferenceOptions = (asset,assets=[]) =>
  assets.filter(item=>item.id!==asset.id&&item.category===asset.category&&hasReferenceImage(item));
export function normalizeAssetReferenceChoice(asset,assets,selectedId) {
  const previous=selectedId&&assets?.find(item=>item.id===selectedId);
  return previous&&previous.category!==asset.category?null:selectedId;
}
export const resolveAssetReference = (asset, assets, selectedId = null) => {
  selectedId=normalizeAssetReferenceChoice(asset,assets,selectedId);
  if (selectedId !== null) return projectAssetReferenceOptions(asset,assets||[]).find(item=>item.id===selectedId)||null;
  const peers=assetReferencePeers(asset,assets);
  if (asset.category !== 'character' && (asset.category !== 'scene' || !sceneIdentity(asset.name))) return null;
  const first = asset.category==='character'?characterBaselineAsset(asset,assets):peers.find(hasReferenceImage);
  return first && first.id !== asset.id && hasReferenceImage(first) ? first : null;
};

export const usesCharacterPortraitReference = (asset, reference, mode = readAssetPrompt(asset).mode) => asset.category === 'character'
  && mode !== 'creature' && mode !== 'group' && Boolean(reference?.image_url || reference?.images?.some(image => image.url))
  && Boolean(reference.localReference || reference.category === 'character' && !['creature', 'group'].includes(readAssetPrompt(reference).mode));

// Wardrobe identity is independent of prompt projections and image availability.
export const isCharacterWardrobeVariant = (asset, assets = []) => {
  if (asset?.category !== 'character') return false;
  if(characterReferenceName(asset))return true;
  const baseline = characterBaselineAsset(asset,assets);
  if(baseline?.name===asset.name)return false;
  if (asset.characterBaselineName && asset.characterBaselineName !== asset.name) return true;
  return Boolean(baseline && baseline.name !== asset.name);
};

export const isSceneLightingVariant = (asset, assets = []) => {
  if (asset?.category !== 'scene' || !sceneIdentity(asset.name)?.time) return false;
  const baseline=assetReferencePeers(asset,assets)[0];
  return Boolean(baseline && baseline.name !== asset.name);
};

// Automatic art review can suggest completing a model-generated character card.
// This diagnostic is independent of image generation and manual descriptions.
export const characterAppearanceIssue = (asset, assets = []) => {
  if (asset?.category !== 'character' || asset.detailStatus === 'nonvisual' || isCreatureAsset(asset)) return '';
  const text = readAssetPrompt(asset).content;
  if (characterReferenceName(asset) || isCharacterWardrobeVariant(asset, assets)) return '';
  if (/群像|群体|群演|默认\s*6\s*人|非人(?:形|巨型)|纯生物形态|龙鳞|蛇鳞|狼毛|羽毛|机械机关|自动机|无眼鼻口/.test(`${asset.name} ${text}`)) return '';
  const wardrobe = /(?:服装(?:与鞋履|差异)?|妆造(?:与固定配饰)?)[：:]|(?:衬衣|衬衫|长裤|夹克|礼服|实验室长褂|白衣|黑衣)/.test(text);
  const face = /脸型|[方圆长鹅蛋]脸|面部骨相|面容|五官|颧骨|下颌|鼻梁|鼻翼|眼距|眼形|眼型/.test(text);
  return wardrobe && !face ? '首次人物基准缺少脸型、五官等外貌描述。' : '';
};

// 人物是主实体，服饰/妆造是人物下的一对多分支。
export const groupCharacterAssets = (assets) => {
  const groups = new Map();
  for (const asset of normalizeArtAssets(assets).filter((item) => item?.category === 'character')) {
    const parsed = parseAssetName(asset.name);
    if (!parsed.base) continue;
    if (!groups.has(parsed.base)) groups.set(parsed.base, []);
    groups.get(parsed.base).push({ ...asset, variant: parsed.variant });
  }
  return [...groups.entries()].map(([base, variants]) => {
    const main = variants.find((item) => !item.variant)
      || variants.find((item) => item.images?.length || item.image_url)
      || variants[0];
    return { base, main, variants };
  });
};

// ---------- Agent 输出解析 ----------
// 支持结构：### 第N集 → 人物：/场景：/道具： → - 【资产名】（首次/复用自第X集）描述
const artEpisodeTitle = new RegExp('^(?:'+episodeTitle.chineseLabel+'|'+episodeTitle.englishLabel+')','i');
const reuseEpisode = new RegExp('复用(?:自)?'+episodeTitle.chineseLabel);
const episodeNumberFromHeader = (line) => {
  const clean = String(line || '').replace(/^#{1,6}\s*/, '').trim();
  const match = clean.match(artEpisodeTitle);
  return match ? chineseEpisodeNumber(match[1] || match[2]) : 0;
};
const CAT_HEAD = /^(?:#{1,6}\s*)?(人物|场景|道具)[：:]\s*$/;
const OVERVIEW_HEAD = /^#{0,6}\s*(人物|场景|道具)总览/;
const ENTRY = /^[-*•]\s*【([^】]+)】\s*(.*)$/;
const CAT_KEY = { 人物: 'character', 场景: 'scene', 道具: 'prop' };
// Explicit absence beats invented human/object fields; names/VO labels alone do not.
const HARD_NON_VISUAL_ASSET = new RegExp(artRules.nonvisualAsset);
const NON_VISUAL_CHARACTER = new RegExp(artRules.nonvisualCharacter,'iu');
const VISIBLE_CHARACTER = new RegExp(artRules.visibleCharacter);
const ANTHROPOMORPHIC_CHARACTER = new RegExp(artRules.anthropomorphicCharacter);
const NEGATED_CHARACTER = new RegExp(artRules.negatedCharacter,'g');
const stripNegatedVisibleTerms = (value) => String(value || '').replace(NEGATED_CHARACTER, '');
const positiveVisibleCharacter = (value) => VISIBLE_CHARACTER.test(stripNegatedVisibleTerms(value));
const positiveAnthropomorphicCharacter = (value) => ANTHROPOMORPHIC_CHARACTER.test(stripNegatedVisibleTerms(value));
const HUMAN_DESCRIPTION = new RegExp(artRules.humanDescription,'g');
const HUMAN_FIELD = new RegExp(artRules.humanField,'g');
const OBJECT_VISUAL_DESCRIPTION = new RegExp(artRules.objectVisualDescription,'gi');
const INAPPLICABLE_HUMAN_FIELD = new RegExp(artRules.inapplicableHumanField,'i');
const OBJECT_LIKE_HUMAN_FIELD = new RegExp(artRules.objectLikeHumanField,'i');
const CONTINUATION_FIELD = new RegExp(artRules.continuationField);
// Recognized fields distinguish repeated identity from wardrobe/body differences.
const CHARACTER_DIFFERENCE_FIELDS = '(?:服装与鞋履|服装总体|服装总轮廓|服装层次|分层服装(?:细节)?|服装差异|服装|穿着|妆造与固定配饰|妆造差异|妆造|妆发差异|妆发|发型(?:变化|差异)|发式(?:变化|差异)|配饰与随身(?:物|道具)|配饰(?:差异)?|随身物|状态差异|可见状态|伤情|伤口|做旧|破损|污损|【(?:内层|中层|外层|下装|足饰)】)';
const CHARACTER_IDENTITY_FIELDS = '(?:身份与依据|资产身份|脸型骨相(?:与五官)?|脸型(?:与)?五官|脸型|五官|眉眼|鼻唇(?:与耳部)?|鼻型|鼻梁|唇形|肤质与辨识点|肤色肤质|发型与发饰|发型(?:发色)?|发色|身形(?:与肤质|比例)|身材(?:比例|体态)?|稳定气质)';
const CHARACTER_DIFFERENCE_FIELD = new RegExp(`^${CHARACTER_DIFFERENCE_FIELDS}[：:]`);
const CHARACTER_IDENTITY_FIELD = new RegExp(`${CHARACTER_IDENTITY_FIELDS}[：:]`);
const characterVariantDifference = (description, { keepMixedFields = false } = {}) => {
  const text = String(description || '').trim();
  // Remove only known identity fields. A difference is often ordinary prose
  // (e.g. “服装改为居家服”), so selecting a whitelist of fields loses the edit.
  const fieldPattern = new RegExp(`(?:${CHARACTER_IDENTITY_FIELDS}|${CHARACTER_DIFFERENCE_FIELDS})[：:]`, 'g');
  if (!text.match(fieldPattern)) return text;
  const parts = text.split(/(?<=[；;\n。！？])/);
  return parts.map(part => {
    const fields = [...part.matchAll(fieldPattern)];
    if (!fields.length) return part;
    return part.slice(0, fields[0].index) + fields.map((field, index) => {
      const fragment = part.slice(field.index, fields[index + 1]?.index ?? part.length);
      if (CHARACTER_IDENTITY_FIELD.test(field[0])) {
        // Legacy cards occasionally put a requested hairstyle under the baseline field.
        return /^发型[：:](?:\s*改|[^，,；;。]{0,15}(?:换成|为搭配|改为|改成))/.test(fragment)
          ? fragment.replace(/^发型/, '发型差异')
          : keepMixedFields ? fragment : '';
      }
      const value = fragment.replace(CHARACTER_DIFFERENCE_FIELD, '').trim().replace(/[；;\n。！？\s]+$/g, '');
      return !value || /^(?:不适用|无|不存在|非人物|N\/?A)$/i.test(value) ? '' : fragment;
    }).join('');
  }).join('').replace(/^[；;\n。！？\s]+|[；;\n。！？\s]+$/g, '');
};
export const referencedWardrobeContent = (content, options) => filterReferencedWardrobe(characterVariantDifference(content, { keepMixedFields: true }), options);
const UNSUPPORTED_AUTOMATIC_VARIANT = /(?:无(?:剧本|原文|明确)依据|剧本未提及|原文未提及)[^。；;\n]*(?:换装|服装|造型)|(?:自动|自行|额外)(?:设计|补充|生成)[^。；;\n]*(?:换装|服装|造型)/;
const inflatedCharacterVariant = (asset) => {
  const description = String(asset.description || '');
  const text = `${asset.name || ''} ${description}`;
  // Severity alone cannot disprove a script-required visible bodily change.
  return UNSUPPORTED_AUTOMATIC_VARIANT.test(text);
};
const hasAssetImage = (asset) => Boolean(asset.image_url || asset.images?.some((image) => image.url));
const humanVisualEvidence = (description) => {
  const text = String(description || '');
  const fields = [...text.matchAll(HUMAN_FIELD)];
  if (fields.length) {
    const applicable = fields.filter(([, value]) => !INAPPLICABLE_HUMAN_FIELD.test(value.trim()) && !OBJECT_LIKE_HUMAN_FIELD.test(value));
    const hasWardrobeOrMakeup = applicable.some(([field]) => /^(?:服装|穿着|妆造)/.test(field));
    const objectEvidence = new Set(text.match(OBJECT_VISUAL_DESCRIPTION) || []).size;
    return applicable.length >= 2 || (hasWardrobeOrMakeup && objectEvidence < 2);
  }
  return (text.match(HUMAN_DESCRIPTION) || []).length >= 2;
};
const misplacedVisualProp = (description) => {
  if (positiveAnthropomorphicCharacter(description) || humanVisualEvidence(description)) return false;
  return new Set(String(description || '').match(OBJECT_VISUAL_DESCRIPTION) || []).size >= 2;
};
const CHARACTER_ATTRIBUTE_FRAGMENT = new RegExp(artRules.characterAttributeFragment,'i');
const isCharacterAttributeFragment = name => {
  const value=String(name||'').replace(/^【|】$/g,'').trim();
  return value.length<=36&&CHARACTER_ATTRIBUTE_FRAGMENT.test(value);
};

// Read-only adapter for persisted assets. It never mutates/deletes cloud rows or
// touches descriptions/images; callers may render and generate from this view.
export const normalizeArtAssets = (assets) => {
  let normalized = (assets || []).flatMap((asset) => {
    if(asset?.reviewedCategory)return [{...asset}];
    if (!asset || !['character', 'prop'].includes(asset.category)) return asset ? [{ ...asset }] : [];
    const content = readAssetPrompt(asset).content;
    if (HARD_NON_VISUAL_ASSET.test(content)) return [];
    if (asset.category === 'prop') return [{ ...asset }];
    const evidence = `${asset.name || ''} ${content}`;
    const visiblyAnthropomorphic = positiveAnthropomorphicCharacter(evidence);
    const visiblyHuman = positiveVisibleCharacter(evidence) && humanVisualEvidence(content);
    if (misplacedVisualProp(content)&&!isCreatureAsset(asset)) return [{ ...asset, category: 'prop' }];
    if (NON_VISUAL_CHARACTER.test(evidence) && !visiblyAnthropomorphic && !visiblyHuman) return [];
    return [{ ...asset, category: 'character' }];
  });
  normalized = normalized.filter((asset) => asset.category !== 'character'
    || asset.reviewedCategory
    || hasAssetImage(asset)
    || readAssetPrompt(asset).customized
    || !inflatedCharacterVariant(asset));
  const sceneBaselines = new Map();
  normalized.forEach((asset, index) => {
    if (asset.category === 'scene') {
      const identity = sceneIdentity(asset.name);
      if (!identity) return;
      const prior = sceneBaselines.get(identity.key);
      if (!prior || firstEpisodeOf(asset) < firstEpisodeOf(prior.asset)) sceneBaselines.set(identity.key, { asset, index });
      return;
    }
  });
  return normalized.map((asset, index) => {
    if (asset.category === 'scene') {
      const identity = sceneIdentity(asset.name);
      if (!identity || sceneBaselines.get(identity.key)?.index === index || readAssetPrompt(asset).customized) return asset;
      const generationDescription = sceneVariantDifference(asset, readAssetPrompt(asset).content);
      return generationDescription && generationDescription !== asset.description
        ? { ...asset, generationDescription, generationDescriptionSource: asset.description }
        : asset;
    }
    if (asset.category === 'prop') {
      const displayName = displayPropAssetName(asset.name, normalized);
      if(displayName === String(asset.name||'').replace(/^【|】$/g,'').trim())return asset;
      // Presentation metadata only: storage identity and provenance stay untouched.
      return {...asset, displayName, nameAliases:[...new Set([asset.name, displayName])]};
    }
    if (asset.category !== 'character') return asset;
    const baselineAsset=characterBaselineAsset(asset,normalized);
    if(baselineAsset?.name===asset.name){
      const {characterBaselineName,generationDescription,generationDescriptionSource,...original}=asset;
      return original;
    }
    const baselineName=baselineAsset?.name||characterReferenceName(asset)||asset.characterBaselineName;
    if(!baselineName)return asset;
    const relatedAsset = { ...asset, characterBaselineName: baselineName };
    if (readAssetPrompt(asset).customized) return relatedAsset;
    const settings = readAssetPrompt(asset);
    const generationDescription = ['creature', 'group'].includes(settings.mode) ? characterVariantDifference(settings.content)
      : referencedWardrobeContent(settings.content, { keepSurfaceState: true });
    return generationDescription !== asset.description
      ? { ...relatedAsset, generationDescription, generationDescriptionSource: asset.description }
      : relatedAsset;
  });
};

export const parseArtAnalysis = (text) => {
  const lines = String(text || '').split(/\r?\n/);
  const episodes = new Map(); // ep → { character:[], scene:[], prop:[] }
  let currentEp = 0;
  let currentCat = '';
  let inOverview = false;
  let lastEntry = null;

  const ensureEp = (ep) => {
    if (!episodes.has(ep)) episodes.set(ep, { character: [], scene: [], prop: [] });
    return episodes.get(ep);
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('```')) continue;
    const episodeNumber = episodeNumberFromHeader(line);
    if (!inOverview && episodeNumber) { currentEp = episodeNumber; ensureEp(currentEp); currentCat = ''; lastEntry = null; continue; }
    if (OVERVIEW_HEAD.test(line)) { inOverview = true; currentCat = ''; lastEntry = null; continue; }
    if (inOverview) continue; // 总览由按集清单聚合生成，云端不重复解析
    const catMatch = line.match(CAT_HEAD);
    if (catMatch) { currentCat = CAT_KEY[catMatch[1]]; lastEntry = null; continue; }
    if (!currentEp || !currentCat) continue;
    if(/^[-*•]?\s*无[（(]/.test(line)){lastEntry=null;continue;}
    const fieldLine=CONTINUATION_FIELD.test(line);
    const entryMatch = fieldLine ? null : line.match(ENTRY);
    if (entryMatch && currentCat==='character' && isCharacterAttributeFragment(entryMatch[1])) {
      if (lastEntry) {
        const fragment=String(entryMatch[2]||'').replace(/^（[^）]*）\s*/,'').trim();
        lastEntry.description=`${lastEntry.description}${lastEntry.description?'\n':''}${entryMatch[1]}${fragment?`：${fragment}`:''}`;
      }
      continue;
    }
    if (entryMatch) {
      const name = `【${entryMatch[1].trim()}】`;
      const rest = entryMatch[2] || '';
      const reuseMatch = rest.match(reuseEpisode);
      const metadataReference = rest.match(/^（[^）]*?(参考【[^】]+】)[^）]*）/)?.[1] || '';
      const description = rest.replace(/^（[^）]*）\s*/, '').trim();
      // Classification waits for all continuation fields, not just the entry head.
      const entryCategory = currentCat;
      lastEntry = {
        name,
        category: entryCategory,
        episode: currentEp,
        ...( ['character', 'prop'].includes(entryCategory) ? { _characterEvidence: reuseMatch ? rest : (rest.match(/^（[^）]*）/)?.[0] || '') } : {}),
        reuseOf: reuseMatch ? chineseEpisodeNumber(reuseMatch[1]) || 0 : 0,
        description: reuseMatch ? '' : [metadataReference, description].filter(Boolean).join('；'),
      };
      ensureEp(currentEp)[entryCategory].push(lastEntry);
    } else if (lastEntry && !line.startsWith('#')) {
      lastEntry.description = `${lastEntry.description}${lastEntry.description ? '\n' : ''}${line}`;
    }
  }

  for (const cats of episodes.values()) {
    const characters = [];
    for (const entry of cats.character) {
      const evidence = `${entry._characterEvidence || ''}\n${entry.description}`;
      const explicitlyVisible = positiveVisibleCharacter(evidence);
      const explicitlyAnthropomorphic = positiveAnthropomorphicCharacter(evidence);
      delete entry._characterEvidence;
      if (HARD_NON_VISUAL_ASSET.test(evidence)) {
        entry.generatable = false;
        characters.push(entry);
        continue;
      }
      if (misplacedVisualProp(evidence)&&!isCreatureAsset({...entry,category:'character'})) {
        delete entry.generatable;
        entry.category = 'prop';
        cats.prop.push(entry);
        continue;
      }
      const structuredHumanDescription = humanVisualEvidence(entry.description);
      const referenceName = entry.description.match(/参考【([^】]+)】/)?.[1] || '';
      const sameCharacterReference = referenceName
        && parseAssetName(`【${referenceName}】`).base === parseAssetName(entry.name).base;
      const nonVisual = NON_VISUAL_CHARACTER.test(`${entry.name} ${evidence}`)
        && !explicitlyAnthropomorphic && !(explicitlyVisible && structuredHumanDescription);
      if (nonVisual || (!explicitlyVisible && !entry.reuseOf && !structuredHumanDescription && !sameCharacterReference && !isCreatureAsset({...entry,category:'character'}))) entry.generatable = false;
      characters.push(entry);
    }
    cats.character = characters;
    for (const entry of cats.prop) {
      if (HARD_NON_VISUAL_ASSET.test(`${entry._characterEvidence || ''}\n${entry.description}`)) entry.generatable = false;
      delete entry._characterEvidence;
    }
  }

  return {
    episodes: [...episodes.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([episode, cats]) => ({ episode, ...cats })),
  };
};

// 解析结果 → 云端资产行（同名合并、集数聚合、首次描述保留）
export const buildAssetRows = (parsed, existingAssets = []) => {
  const map = new Map();
  for (const ep of parsed.episodes || []) {
    for (const cat of ['character', 'scene', 'prop']) {
      for (const entry of ep[cat] || []) {
        if(entry.generatable===false)continue;
        if (['character', 'prop'].includes(cat) && HARD_NON_VISUAL_ASSET.test(readAssetPrompt({ ...entry, category: cat }).content)) continue;
        const key = `${cat}\u0000${entry.name}`;
        const existing = map.get(key);
        if (existing) {
          if (!existing.episodes.includes(ep.episode)) existing.episodes.push(ep.episode);
          if (!existing.description && entry.description) existing.description = entry.description;
        } else {
          map.set(key, {
            name: entry.name,
            category: cat,
            description: entry.description || '',
            first_episode: entry.reuseOf || ep.episode,
            episodes: [ep.episode],
          });
        }
      }
    }
  }
  const rows = reuseCharacterCostumes([...map.values()].filter((row) => row.category !== 'character' || !inflatedCharacterVariant(row)), { available: existingAssets }).assets;
  const seenScenePlaces = new Set();
  return rows.map((row) => {
    const episodes = row.episodes.sort((a, b) => a - b);
    if (row.category === 'scene') {
      const identity = sceneIdentity(row.name);
      if (!identity || !seenScenePlaces.has(identity.key)) {
        if (identity) seenScenePlaces.add(identity.key);
        return { ...row, episodes };
      }
      return { ...row, description: sceneVariantDifference(row, row.description), episodes };
    }
    if (row.category !== 'character') return { ...row, episodes };
    const baseline=characterBaselineAsset(row,rows);
    if(baseline?.name===row.name)return {...row,episodes};
    const baselineName=baseline?.name||characterReferenceName(row);
    if (!baselineName) return { ...row, episodes };
    const description = ['creature', 'group'].includes(inferAssetPromptMode(row)) ? characterVariantDifference(row.description)
      : referencedWardrobeContent(row.description, { keepSurfaceState: true });
    return { ...row, characterBaselineName: baselineName, description, episodes };
  });
};

export const ensureArtEpisodeCoverage = (parsed, episodeCount) => {
  const byEpisode = new Map((parsed?.episodes || []).map((item) => [Number(item.episode), item]));
  for (let episode = 1; episode <= Number(episodeCount || 0); episode += 1) {
    if (!byEpisode.has(episode)) byEpisode.set(episode, { episode, character: [], scene: [], prop: [] });
  }
  return { episodes: [...byEpisode.values()].sort((a, b) => a.episode - b.episode) };
};

// 某一集下按类别列出资产（含复用标注）
export const assetsForEpisode = (assets, episode, category) =>
  normalizeArtAssets(assets)
    .filter((a) => a.category === category && (a.episodes || []).includes(episode))
    .map((a) => ({ ...a, reused: Number(a.first_episode) !== Number(episode) }));

export const buildAssetGenerationJobs = (assets, episode, categories = ['character', 'scene', 'prop']) =>
  (assets || []).filter((asset) => categories.includes(asset.category) && (asset.episodes || []).includes(episode));

export const episodeNumbersFromAssets = (assets) => {
  const set = new Set();
  for (const a of assets || []) for (const ep of a.episodes || []) set.add(ep);
  return [...set].sort((a, b) => a - b);
};

// ---------- @引用：把同角色/同地点参考资产的描述并入生图提示词 ----------
export const buildImagePrompt = (asset, refAsset, style, options) => {
  const parts = [];
  const settings = readAssetPrompt(asset, style);
  // Historical callers pass an analysis genre as the fourth argument. It must
  // remain ignored; only the typed option explicitly overrides the prefix.
  const prefix=typeof options?.prefix==='string'?options.prefix:settings.prefix;
  if (usesCharacterPortraitReference(asset, refAsset, settings.mode)) {
    const updatedProjection = typeof asset.generationDescription === 'string' && asset.generationDescriptionSource === asset.description;
    const content = options?.wardrobeOverride ?? (updatedProjection ? asset.generationDescription : settings.content);
    const clothing = referencedWardrobeContent(content.replace(CHARACTER_REFERENCE_LEAD, ''));
    const referenceId = refAsset.id && !refAsset.localReference ? `资产ID：${refAsset.id}，` : '';
    return [
      filterReferencedWardrobe(prefix, { prefix: true }),
      style && `画风：${style}`,
      `参考角色图片（${referenceId}保持同一人物）：${refAsset.name}。脸型、五官、肤色、肤质、原有皮肤特征和妆容完全沿用参考图，年龄和身材比例保持一致。只换明确写出的服装、鞋履及与之搭配的发型和饰品。发型、饰品未注明变化时沿用参考图。`,
      clothing && `本次换装：${clothing}`,
    ].filter(Boolean).join('\n\n');
  }
  if (prefix) parts.push(prefix);
  if (style) parts.push(`画风：${settings.mode==='creature'&&style==='AI真人'?'写实生物摄影':style}`);
  if (refAsset) {
    const hasReferenceImage = Boolean(refAsset.image_url || refAsset.images?.some((image) => image.url));
    const reference = hasReferenceImage ? '' : readAssetPrompt(refAsset, style).content;
    const referenceId = refAsset.id ? `资产ID：${refAsset.id}，` : '';
    const projectionIsCurrent = typeof asset.generationDescription === 'string'
      && asset.generationDescriptionSource === asset.description;
    const currentContent = projectionIsCurrent ? asset.generationDescription : settings.content;
    const currentScene = asset.category === 'scene' ? sceneIdentity(asset.name) : null;
    const referenceScene = refAsset.category === 'scene' ? sceneIdentity(refAsset.name) : null;
    if(settings.mode==='creature'){
      parts.push(hasReferenceImage?`参考生物图片（${referenceId}保持同一物种、体型、毛色、花纹和解剖结构，不引入人物）：${refAsset.name}`:`参考生物设定：${refAsset.name}\n${reference}`);
      parts.push(`本次生物外观与状态：${currentContent}`);
    } else if (currentScene && referenceScene && currentScene.key === referenceScene.key) {
      parts.push(hasReferenceImage
        ? `参考场景图片（${referenceId}保持同一地点的空间布局、结构、陈设和材质一致）：${refAsset.name}`
        : `参考场景（保持同一地点的空间布局、结构、陈设和材质一致）：${refAsset.name}\n${reference}`);
      const lightingDifference = sceneLightingDifference(asset, currentContent)
        .replace(/^(?:时间(?:光线)?|时间\/光线(?:差异)?|光线(?:差异)?)[：:]\s*/, '');
      parts.push(`本次时间/光线差异：${lightingDifference}`);
    } else {
      const sameCharacter = asset.category === 'character' && refAsset.category === 'character'
        && parseAssetName(asset.name).base === parseAssetName(refAsset.name).base;
      const difference = sameCharacter && (!settings.customized || projectionIsCurrent)
        ? characterVariantDifference(currentContent)
        : currentContent;
      if (hasReferenceImage && sameCharacter) {
        parts.push(`参考角色图片（${referenceId}保持脸型五官发型身材一致，保持同一人物）：${refAsset.name}`);
      } else if (hasReferenceImage) {
        parts.push(`参考资产图片（${referenceId}只继承可复用的视觉锚点）：${refAsset.name}`);
      } else {
        parts.push(settings.mode === 'single' || !asset.category
          ? `参考角色形象（同一人物，保持脸型五官发型身材完全一致）：${refAsset.name}\n${reference}`
          : `参考资产的画风与服装设定，人物数量和构图以本次生图前置与描述为准：${refAsset.name}\n${reference}`);
      }
      parts.push(`本次变化（服装/状态差异）：${difference || parseAssetName(asset.name).variant}`);
    }
  } else {
    parts.push(settings.content || asset.name);
  }
  return parts.filter(Boolean).join('\n\n');
};

// ---------- 数据统计（制片专属） ----------
export const summarizeActivity = (activityRows, members) => {
  const byUser = new Map();
  for (const m of members || []) {
    byUser.set(m.user_id, { userId: m.user_id, username: m.display_name || m.username, role: m.role, images: 0, videos: 0, edits: 0, messages: 0, lastActive: '' });
  }
  for (const row of activityRows || []) {
    if (!byUser.has(row.user_id)) {
      byUser.set(row.user_id, { userId: row.user_id, username: row.username, role: row.role || '', images: 0, videos: 0, edits: 0, messages: 0, lastActive: '' });
    }
    const item = byUser.get(row.user_id);
    if (row.action === 'generate-image') item.images += 1;
    else if (row.action === 'generate-video') item.videos += 1;
    else if (row.action === 'message') item.messages += 1;
    else item.edits += 1;
    if (!item.lastActive || row.created_at > item.lastActive) item.lastActive = row.created_at;
  }
  return [...byUser.values()];
};
