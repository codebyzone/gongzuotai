/**
 * 电商带货工坊共享定义：18 大高频电商视觉工具、提示词编排、商品档案结构与本地合规词预检。
 */

import { checkTextCompliance, type TextComplianceResult } from '../compliance'

export type EcomToolCategory = '主图与白底' | '模特与试穿' | '场景与角度' | '详情与转化' | '营销与运营'

export interface EcomToolDefinition {
  id: string
  name: string
  subtitle: string
  badge: string
  category: EcomToolCategory
  needsRef2?: boolean
  ref2Label?: string
  defaultCount: number
  supportsLocal: boolean
  promptPlaceholder: string
}

export interface EcomProduct {
  id: string
  name: string
  category: string
  price: string
  originPrice: string
  promo: string
  targetAudience: string
  sellingPoints: string[]
  painPoints: string[]
  notes: string
  createdAt: string
  updatedAt: string
}

export interface EcomAspectPreset {
  id: string
  label: string
  width: number
  height: number
}

export const ECOM_ASPECT_PRESETS: EcomAspectPreset[] = [
  { id: '1:1', label: '1:1 电商主图 (1024×1024)', width: 1024, height: 1024 },
  { id: '3:4', label: '3:4 小红书/商详 (896×1152)', width: 896, height: 1152 },
  { id: '4:3', label: '4:3 横版海报 (1152×896)', width: 1152, height: 896 },
  { id: '9:16', label: '9:16 抖音封面/竖屏 (768×1344)', width: 768, height: 1344 },
  { id: '16:9', label: '16:9 店铺横幅 (1344×768)', width: 1344, height: 768 },
]

export const ECOM_IMAGE_TOOLS: EcomToolDefinition[] = [
  {
    id: 'product_suite',
    name: '商品图片制作',
    subtitle: '主图 · 佩戴/使用场景 · 细节特写 3 连全案套图',
    badge: '套图3连',
    category: '主图与白底',
    defaultCount: 3,
    supportsLocal: false,
    promptPlaceholder: '如：橙色尼龙表带运动手表，暖阳户外质感，突出表扣金属细节',
  },
  {
    id: 'model_shot',
    name: '商品模特图',
    subtitle: '单品图生成真人模特实际携带、手持或穿戴效果',
    badge: '模特上身',
    category: '模特与试穿',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：亚洲青年男模特，简约白T恤，温暖建筑拱门自然光，展示背包上身比例',
  },
  {
    id: 'scene_photo',
    name: '商品场景图',
    subtitle: '把家具、家电或商品原图自然放进真实质感空间',
    badge: '真实空间',
    category: '场景与角度',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：现代极简客厅，午后斜射光影，原木边几与绿植点缀',
  },
  {
    id: 'white_bg',
    name: '商品白底主图',
    subtitle: '场景原图一键转为电商平台标准纯白主图',
    badge: '纯白主图',
    category: '主图与白底',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：保留玻璃瓶高光与底部柔和接触投影，主体居中占画面 80%',
  },
  {
    id: 'multi_angle',
    name: '商品多角度套图',
    subtitle: '单图生成正面 / 45°侧面 / 背面细节多角度展示',
    badge: '多角度3连',
    category: '场景与角度',
    defaultCount: 3,
    supportsLocal: false,
    promptPlaceholder: '如：莫兰迪浅绿纯色棚拍背景，柔和无影棚光，鞋型与织物材质一致',
  },
  {
    id: 'virtual_tryon',
    name: '虚拟试穿',
    subtitle: '上传服装平铺素材（+可选模特照），版型颜色自然匹配',
    badge: '双图试穿',
    category: '模特与试穿',
    needsRef2: true,
    ref2Label: '模特参考图（可选，留空则由 AI 生成匹配模特）',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：清冷感亚洲女模特，干净蓝白极简外景，自然站姿突出剪裁',
  },
  {
    id: 'flat_to_scene',
    name: '商品平铺转场景',
    subtitle: '从平面布料、桌布、床品或服饰材质变为立体生活场景',
    badge: '平面变立体',
    category: '场景与角度',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：法式花园木圆桌，午后阳光树影，搭配柠檬陶瓷水壶与餐盘',
  },
  {
    id: 'selling_point',
    name: '商品卖点图',
    subtitle: '局部放大细节框 + 中文卖点标签（支持本机零成本秒出 & AI）',
    badge: '本机秒出',
    category: '详情与转化',
    defaultCount: 1,
    supportsLocal: true,
    promptPlaceholder: '如：暖珊瑚色干净背景，清晰标注两大核心结构卖点',
  },
  {
    id: 'handheld_pov',
    name: '手持/开箱视角',
    subtitle: '真实第一视角手持、涂抹或开箱实拍感，适合美妆/3C/好物',
    badge: '实拍POV',
    category: '模特与试穿',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：自然光窗边桌面，干净手部持握商品，手机实拍轻种草质感',
  },
  {
    id: 'packaging_box',
    name: '礼盒包装陈列',
    subtitle: '搭配高级礼盒、丝带与赠礼氛围陈列，提升客单价与送礼质感',
    badge: '礼盒送礼',
    category: '场景与角度',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：米金丝带轻奢礼盒半开陈列，暖调桌面光影，高级送礼仪式感',
  },
  {
    id: 'texture_macro',
    name: '材质工艺微距',
    subtitle: '超微距特写聚焦面料织纹、金属拉丝、膏体质地与走线做工',
    badge: '工艺微距',
    category: '详情与转化',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：微距特写织物透气网眼与精密走线，侧逆光凸显立体肌理',
  },
  {
    id: 'size_compare',
    name: '尺寸容量参照',
    subtitle: '与手机、咖啡杯、手掌等日常物件并置，直观展示真实大小容量',
    badge: '比例参照',
    category: '详情与转化',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：商品与智能手机、咖啡杯并排摆放于浅木桌面，自然光清晰比例',
  },
  {
    id: 'color_variants',
    name: '多色/SKU矩阵图',
    subtitle: '同一构图光影下生成多配色/多规格齐列展示，适合颜色选择页',
    badge: 'SKU阵列',
    category: '主图与白底',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：奶油白、雾霾蓝、燕麦灰、炭黑 4 款配色整齐斜向排列棚拍',
  },
  {
    id: 'before_after',
    name: '使用前后对比图',
    subtitle: '左右/上下分屏呈现收纳、清洁、护理或收纳前后的直观视觉反差',
    badge: '对比种草',
    category: '详情与转化',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：左图凌乱桌面与右图整洁收纳对比，同一角度自然光，客观真实',
  },
  {
    id: 'promo_poster',
    name: '大促促销海报',
    subtitle: '主图 + 到手价 + 促销角标转化海报（支持本机零成本中文秒出 & AI）',
    badge: '本机秒出',
    category: '营销与运营',
    defaultCount: 1,
    supportsLocal: true,
    promptPlaceholder: '如：暖金国风大促氛围，突出主商品与限时优惠视觉层次',
  },
  {
    id: 'video_cover',
    name: '9:16 抖音封面',
    subtitle: '高点击率竖屏带货封面大字卡（支持本机零成本中文秒出 & AI）',
    badge: '本机秒出',
    category: '营销与运营',
    defaultCount: 1,
    supportsLocal: true,
    promptPlaceholder: '如：9:16 抖音带货爆款封面构图，留出顶部醒目大字安全区',
  },
  {
    id: 'detail_slice',
    name: '商详参数规格卡',
    subtitle: '商品小图 + 结构化材质/规格/售后参数卡（支持本机零成本秒出 & AI）',
    badge: '本机秒出',
    category: '详情与转化',
    defaultCount: 1,
    supportsLocal: true,
    promptPlaceholder: '如：简洁高级商详页参数信息排版，柔和暖白底色与清晰层次',
  },
  {
    id: 'festival_theme',
    name: '节日礼遇专题图',
    subtitle: '贴合春节/520/七夕/中秋/双11/圣诞的节日氛围电商主图',
    badge: '节日营销',
    category: '营销与运营',
    defaultCount: 1,
    supportsLocal: false,
    promptPlaceholder: '如：中秋暖月桂花雅致礼盒氛围，金秋暖光摄影，高级不俗气',
  },
]

export interface EcomPromptBuildInput {
  toolId: string
  productName?: string
  sellingPoints?: string[]
  promptExtra?: string
  count?: number
  hasRefImage?: boolean
  hasRef2?: boolean
}

/** 根据工具类型、商品卖点与补充描述生成单张或套图提示词列表。 */
export function buildEcomToolPrompts(input: EcomPromptBuildInput): string[] {
  const pname = input.productName?.trim() || '参考图中的主体商品'
  const points = (input.sellingPoints ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 4)
  const pointsClause = points.length ? `核心卖点：${points.join('；')}。` : ''
  const extraClause = input.promptExtra?.trim() ? `补充画面要求：${input.promptExtra.trim()}。` : ''
  const refClause = input.hasRefImage
    ? '严格保持参考图商品的外观造型、LOGO、配色与材质纹理完全一致，不变形不篡改商品细节。'
    : ''
  const baseTail = `${refClause}${pointsClause}${extraClause}商业级影棚摄影质感，构图克制高级，无乱码文字，无多余水印。`
  const count = Math.max(1, Math.min(4, Math.round(input.count ?? 1)))

  if (input.toolId === 'product_suite') {
    const shots = [
      `电商高转化主图摄影：${pname}，干净柔和浅暖色台面，自然侧逆光与微距质感阴影，主体居中醒目。${baseTail}`,
      `真实生活佩戴/使用场景图：将${pname}自然融入日常质感使用场景，真实光线与景深虚化，突出高级氛围。${baseTail}`,
      `超近景核心工艺细节特写：聚焦${pname}的关键材质、接缝、五金或结构做工，微距商业摄影锐利清晰。${baseTail}`,
      `整体氛围陈列图：${pname}搭配极简同色系道具摆拍，留白充足，适合详情页首屏视觉。${baseTail}`,
    ]
    return shots.slice(0, count)
  }

  if (input.toolId === 'multi_angle') {
    const angles = [
      `电商多角度展示（正面平视）：${pname}标准正面居中视角，纯色高级棚拍背景，柔和无影棚光。${baseTail}`,
      `电商多角度展示（45度侧面立体视角）：${pname}左前 45 度角展现轮廓与厚度层次，与正面一致的布光和纯色背景。${baseTail}`,
      `电商多角度展示（背面/底部结构细节视角）：${pname}背面与关键细节特写，保持材质和光影高度统一。${baseTail}`,
      `电商多角度展示（45度俯视全景）：${pname}俯拍展示顶部设计与整体比例，纯色棚拍背景。${baseTail}`,
    ]
    return angles.slice(0, count)
  }

  const singleMap: Record<string, string> = {
    model_shot: `电商真人模特上身/携带实拍图：自然亲和的亚洲模特真实展示${pname}的携带、穿戴或手持比例，温暖自然光，街拍/室内质感背景。${baseTail}`,
    scene_photo: `电商真实生活场景图：将${pname}自然融入高质感现代家居或商业生活空间，真实光影反射与自然落地阴影，构图饱满高级。${baseTail}`,
    white_bg: `电商标准纯白底主图：将${pname}完整抠出置于 #FFFFFF 纯白无瑕背景中央，主体占画面约 78%-82%，仅保留底部极柔和自然接触投影，轮廓干净锐利。${baseTail}`,
    virtual_tryon: `服装虚拟试穿商业摄影：${input.hasRef2 ? '让第二张参考图中的模特自然穿上第一张参考图中的服装，' : '由气质自然的专业亚洲模特试穿参考图中的服装，'}版型垂坠感、面料纹理、颜色与走线与原服装高度一致，自然光影贴合。${baseTail}`,
    flat_to_scene: `平面材质转立体生活场景图：把参考图中的平面花纹/布料/平铺商品自然铺展或应用于真实立体生活场景中，呈现逼真的布料褶皱、重力垂坠与午后自然光线。${baseTail}`,
    selling_point: `电商核心卖点展示图：干净柔和纯色/渐变背景，${pname}高清居中，画面留出左右对称视觉留白以突出核心结构细节与卖点层次。${baseTail}`,
    handheld_pov: `第一视角手持开箱种草实拍：自然窗边光线下干净手部自然持握或展示${pname}，真实生活化背景虚化，手机轻种草真实质感。${baseTail}`,
    packaging_box: `高端礼盒包装陈列摄影：${pname}与精致配套礼盒、丝带和衬纸半开优雅陈列，暖调桌面柔光，提升送礼仪式感与客单价。${baseTail}`,
    texture_macro: `商业微距工艺特写：极近距离微距拍摄${pname}的核心面料织纹、金属拉丝或材质肌理，侧逆光勾勒细腻质感与做工。${baseTail}`,
    size_compare: `真实尺寸比例参照实拍：将${pname}与日常智能手机、咖啡杯或手掌自然并置在干净浅色桌面，平视视角直观展现真实大小与容量。${baseTail}`,
    color_variants: `多色SKU矩阵陈列主图：将${pname}多款配色整齐斜向排列于同一影棚纯色背景，光线均匀统一，每款色彩辨识度高。${baseTail}`,
    before_after: `使用前后效果对比实拍：左右清晰分屏展示使用${pname}前后的直观场景改善，同一机位、同一光线，真实可信无过度修图。${baseTail}`,
    promo_poster: `电商大促氛围视觉主图：${pname}占据视觉焦点，搭配精致暖金/节庆光效与极简几何展台，上方与下方预留清晰海报文字排布安全区。${baseTail}`,
    video_cover: `抖音 9:16 竖屏爆款带货封面视觉：${pname}高清特写位于画面中下部，背景质感层次分明，顶部 28% 区域简洁留白便于叠加大字标题。${baseTail}`,
    detail_slice: `电商详情页规格展示背景图：干净暖白极简棚拍质感，${pname}优雅置于画面一侧，留出另一侧清爽留白区用于参数说明。${baseTail}`,
    festival_theme: `节日礼遇专题主图摄影：${pname}融入典雅节庆氛围布景，温暖光影与克制节日装饰元素烘托送礼高级感。${baseTail}`,
  }

  const prompt = singleMap[input.toolId] ?? `商业电商产品摄影：${pname}。${baseTail}`
  return Array.from({ length: count }, () => prompt)
}

export type { TextComplianceHit as EcomComplianceHit, TextComplianceResult as EcomComplianceResult } from '../compliance'

/** 本地高频电商极限词/医疗宣称词辅助预检（不代替平台最终审核）。 */
export function checkEcomCompliance(text: string): TextComplianceResult {
  return checkTextCompliance(text)
}
