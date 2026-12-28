/**
 * 18 大电商视觉出图工具的可视化示意图组件（纯矢量组件，零外链、零切片、HiDPI 清晰）。
 * 让用户扫一眼卡片就能直观理解每个工具的输入与出图形态。
 */

import { useState } from 'react'
import { ecomToolPreviewUrl } from '../hostClient'

interface EcomToolPreviewProps {
  toolId: string
  className?: string
}

const PREVIEW_CAPTIONS: Record<string, string> = {
  product_suite: '主图 · 佩戴场景 · 细节特写',
  model_shot: '看见商品的实际携带效果',
  scene_photo: '把商品放进真实质感空间',
  white_bg: '场景原图 → 纯白主图',
  multi_angle: '01 — 03 多角度套图',
  virtual_tryon: '让版型与人物自然匹配',
  flat_to_scene: '从平面材质到立体生活',
  selling_point: '局部放大 · 精准卖点标注',
  handheld_pov: '第一视角真实开箱种草',
  packaging_box: '高端礼盒仪式感陈列',
  texture_macro: '超微距面料与工艺肌理',
  size_compare: '日常物件直观尺寸参照',
  color_variants: '多配色 SKU 统一棚拍',
  before_after: '使用前后直观视觉对比',
  promo_poster: '大促氛围 · 价格利益点',
  video_cover: '9:16 高点击率带货封面',
  detail_slice: '商详页结构化参数规格',
  festival_theme: '节日礼遇限定专题视觉',
}

export function EcomToolPreview({ toolId, className = '' }: EcomToolPreviewProps) {
  const [failed, setFailed] = useState(false)
  const cls = `pa-ecom__preview-svg ${className}`.trim()

  if (!failed) {
    return (
      <div className="pa-ecom__preview-photo-wrap">
        <img
          src={ecomToolPreviewUrl(toolId)}
          alt=""
          loading="lazy"
          decoding="async"
          className="pa-ecom__preview-img"
          onError={() => setFailed(true)}
        />
        {PREVIEW_CAPTIONS[toolId] && (
          <span className="pa-ecom__preview-pill">
            <span className="pa-ecom__preview-dot" aria-hidden="true" />
            {PREVIEW_CAPTIONS[toolId]}
          </span>
        )}
      </div>
    )
  }

  switch (toolId) {
    case 'product_suite':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-suite-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#f6dfd3" />
              <stop offset="100%" stopColor="#e8c3b0" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-suite-bg)" />
          {/* Left card: main product */}
          <rect x="8" y="34" width="84" height="122" rx="10" fill="#fffaf7" stroke="#ffffff" strokeWidth="2" />
          <rect x="16" y="42" width="68" height="86" rx="7" fill="#efe2d7" />
          <rect x="44" y="48" width="12" height="74" rx="4" fill="#ea580c" />
          <circle cx="50" cy="85" r="18" fill="#1f2937" stroke="#fb923c" strokeWidth="3" />
          <line x1="50" y1="85" x2="50" y2="74" stroke="#f8fafc" strokeWidth="2" strokeLinecap="round" />
          <line x1="50" y1="85" x2="59" y2="85" stroke="#fb923c" strokeWidth="2" strokeLinecap="round" />
          <text x="50" y="146" textAnchor="middle" fontSize="10" fill="#5c4033" fontWeight="600">主图单品</text>

          {/* Right card: macro texture */}
          <rect x="228" y="34" width="84" height="122" rx="10" fill="#fffaf7" stroke="#ffffff" strokeWidth="2" />
          <rect x="236" y="42" width="68" height="86" rx="7" fill="#c2410c" />
          <g stroke="#fb923c" strokeWidth="2" opacity="0.55">
            <line x1="238" y1="54" x2="302" y2="54" />
            <line x1="238" y1="68" x2="302" y2="68" />
            <line x1="238" y1="82" x2="302" y2="82" />
            <line x1="238" y1="96" x2="302" y2="96" />
            <line x1="238" y1="110" x2="302" y2="110" />
          </g>
          <rect x="252" y="72" width="36" height="24" rx="5" fill="#18181b" stroke="#fdba74" strokeWidth="2" />
          <text x="270" y="146" textAnchor="middle" fontSize="10" fill="#5c4033" fontWeight="600">细节特写</text>

          {/* Center hero card: wearing scene */}
          <rect x="74" y="18" width="172" height="154" rx="12" fill="#ffffff" stroke="#ffffff" strokeWidth="3" />
          <rect x="82" y="26" width="156" height="114" rx="8" fill="#524136" />
          <circle cx="152" cy="58" r="20" fill="#d6a584" />
          <path d="M106 140 C112 96 192 96 202 140 Z" fill="#27272a" />
          <rect x="148" y="96" width="32" height="14" rx="7" fill="#d6a584" />
          <circle cx="164" cy="103" r="10" fill="#18181b" stroke="#f97316" strokeWidth="2.5" />
          <text x="160" y="159" textAnchor="middle" fontSize="11.5" fill="#291a13" fontWeight="700">佩戴场景 · 全案 3 连出</text>
        </svg>
      )

    case 'model_shot':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-model-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#d99b26" />
              <stop offset="100%" stopColor="#925b14" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-model-bg)" />
          {/* Sunlit architectural arch */}
          <path d="M210 190 L210 78 A44 44 0 0 1 298 78 L298 190 Z" fill="#70440e" opacity="0.55" />
          {/* Model silhouette + backpack */}
          <circle cx="204" cy="48" r="17" fill="#e9c1a0" />
          <path d="M188 42 C192 26 218 26 220 44 C210 38 196 38 188 42 Z" fill="#1c1917" />
          <path d="M170 72 C178 64 226 64 236 80 L246 190 L164 190 Z" fill="#f8fafc" />
          <rect x="196" y="76" width="52" height="72" rx="12" fill="#18181b" stroke="#3f3f46" strokeWidth="2" />
          <rect x="206" y="92" width="32" height="12" rx="4" fill="#27272a" />
          <line x1="196" y1="86" x2="180" y2="128" stroke="#18181b" strokeWidth="7" strokeLinecap="round" />

          {/* Floating pill */}
          <rect x="14" y="14" width="136" height="24" rx="12" fill="rgba(255,255,255,0.92)" />
          <circle cx="26" cy="26" r="3" fill="#b45309" />
          <text x="35" y="30" fontSize="10.5" fill="#291a13" fontWeight="600">看见商品实际携带效果</text>

          {/* Inset single product card */}
          <rect x="18" y="64" width="94" height="112" rx="10" fill="#ffffff" />
          <rect x="24" y="70" width="82" height="80" rx="7" fill="#f8dfa4" />
          <rect x="46" y="84" width="38" height="52" rx="8" fill="#18181b" />
          <rect x="53" y="96" width="24" height="8" rx="3" fill="#3f3f46" />
          <text x="65" y="167" textAnchor="middle" fontSize="10.5" fill="#5c4033" fontWeight="700">单品原图</text>
        </svg>
      )

    case 'scene_photo':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-scene-wall" x1="0" y1="0" x2="0.9" y2="1">
              <stop offset="0%" stopColor="#94a3d8" />
              <stop offset="100%" stopColor="#6373b0" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-scene-wall)" />
          {/* Floor */}
          <rect x="0" y="140" width="320" height="50" fill="#dfd2c3" />
          {/* Sunlight stripe */}
          <polygon points="180,0 265,0 175,190 95,190" fill="#ffffff" opacity="0.16" />
          {/* Yellow cozy armchair in room */}
          <rect x="128" y="74" width="128" height="72" rx="32" fill="#facc15" stroke="#eab308" strokeWidth="2" />
          <rect x="148" y="106" width="88" height="36" rx="14" fill="#fde047" />
          <rect x="142" y="144" width="14" height="18" rx="4" fill="#92400e" />
          <rect x="228" y="144" width="14" height="18" rx="4" fill="#92400e" />
          {/* Plant branch */}
          <path d="M292 18 C275 48 265 65 256 84" stroke="#4d3a2b" strokeWidth="3" fill="none" />
          <circle cx="272" cy="42" r="7" fill="#65a30d" />
          <circle cx="288" cy="54" r="6" fill="#84cc16" />
          <circle cx="262" cy="64" r="6" fill="#65a30d" />

          {/* Floating pill */}
          <rect x="14" y="14" width="124" height="24" rx="12" fill="rgba(255,255,255,0.92)" />
          <circle cx="26" cy="26" r="3" fill="#4f46e5" />
          <text x="35" y="30" fontSize="10.5" fill="#1e293b" fontWeight="600">把商品放进真实空间</text>

          {/* Inset original photo */}
          <rect x="18" y="74" width="86" height="102" rx="10" fill="#ffffff" />
          <rect x="24" y="80" width="74" height="72" rx="7" fill="#e2e8f0" />
          <rect x="38" y="98" width="46" height="34" rx="14" fill="#facc15" />
          <text x="61" y="167" textAnchor="middle" fontSize="10.5" fill="#475569" fontWeight="700">商品原图</text>
        </svg>
      )

    case 'white_bg':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#ffffff" />
          {/* Subtle left original cue */}
          <rect x="0" y="0" width="72" height="190" fill="#f3ede6" />
          <line x1="72" y1="0" x2="72" y2="190" stroke="#e2d5c8" strokeDasharray="4 4" strokeWidth="1.5" />
          {/* Contact shadow */}
          <ellipse cx="182" cy="156" rx="48" ry="8" fill="#1c1917" opacity="0.12" />
          {/* Amber glass perfume bottle */}
          <rect x="164" y="32" width="36" height="20" rx="4" fill="#9a3412" />
          <rect x="174" y="52" width="16" height="10" fill="#d97706" />
          <rect x="144" y="62" width="76" height="90" rx="10" fill="#f59e0b" stroke="#fde68a" strokeWidth="3" />
          <rect x="154" y="72" width="56" height="70" rx="5" fill="#d97706" opacity="0.65" />
          <rect x="154" y="72" width="10" height="70" rx="3" fill="#ffffff" opacity="0.35" />

          {/* Bottom labels */}
          <rect x="10" y="156" width="54" height="22" rx="6" fill="#ffffff" stroke="#e2d5c8" />
          <text x="37" y="171" textAnchor="middle" fontSize="10" fill="#5c4033" fontWeight="600">原图场景</text>
          <rect x="236" y="156" width="70" height="22" rx="6" fill="#fef3c7" stroke="#f59e0b" />
          <text x="271" y="171" textAnchor="middle" fontSize="10" fill="#92400e" fontWeight="700">纯白主图</text>
        </svg>
      )

    case 'multi_angle':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#bec7b1" />
          {/* Top right index pill */}
          <rect x="234" y="14" width="72" height="24" rx="7" fill="rgba(255,255,255,0.9)" />
          <text x="270" y="30" textAnchor="middle" fontSize="10.5" fill="#374151" fontWeight="700">01 — 03</text>
          {/* Rotation arc */}
          <path d="M84 148 C128 172 192 172 238 148" fill="none" stroke="#4b5563" strokeWidth="1.8" strokeDasharray="5 4" />
          <polygon points="238,148 228,144 232,154" fill="#4b5563" />
          {/* Sneaker silhouette */}
          <path d="M76 122 C82 96 112 72 140 72 C158 72 172 90 198 94 C222 98 242 108 242 126 C242 138 228 142 198 142 L92 142 C78 142 74 134 76 122 Z" fill="#f5f1e6" stroke="#a3ad95" strokeWidth="2.5" />
          <path d="M116 96 C134 90 156 96 172 114 L126 122 Z" fill="#9ca98b" />
          <path d="M78 134 L240 134" stroke="#d6d1c4" strokeWidth="6" strokeLinecap="round" />
          {/* Angle tags */}
          <rect x="16" y="14" width="96" height="24" rx="12" fill="rgba(255,255,255,0.88)" />
          <text x="64" y="30" textAnchor="middle" fontSize="10.5" fill="#291a13" fontWeight="600">正 / 侧 / 背套图</text>
        </svg>
      )

    case 'virtual_tryon':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-tryon-bg" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#dbeafe" />
              <stop offset="68%" stopColor="#bfdbfe" />
              <stop offset="68%" stopColor="#1d4ed8" />
              <stop offset="100%" stopColor="#1e40af" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-tryon-bg)" />
          {/* Fashion model wearing red jacket */}
          <circle cx="132" cy="48" r="18" fill="#f3d2bc" />
          <path d="M112 46 C112 22 154 22 152 52 C142 36 122 36 112 46 Z" fill="#18181b" />
          {/* Red cropped jacket */}
          <path d="M96 82 C106 68 158 68 168 84 L178 138 L86 138 Z" fill="#dc2626" />
          <rect x="122" y="76" width="20" height="62" fill="#ffffff" />
          {/* Denim skirt/pants */}
          <rect x="102" y="138" width="60" height="52" fill="#1e3a5f" />

          {/* Floating pill */}
          <rect x="14" y="14" width="132" height="24" rx="12" fill="rgba(255,255,255,0.92)" />
          <circle cx="26" cy="26" r="3" fill="#dc2626" />
          <text x="35" y="30" fontSize="10.5" fill="#1e293b" fontWeight="600">版型颜色与人物匹配</text>

          {/* Inset garment flatlay card */}
          <rect x="196" y="70" width="110" height="106" rx="10" fill="#ffffff" />
          <rect x="202" y="76" width="98" height="74" rx="7" fill="#f1f5f9" />
          <path d="M214 96 L232 88 L250 96 L246 126 L218 126 Z" fill="#dc2626" />
          <rect x="260" y="94" width="28" height="36" rx="4" fill="#1e3a5f" />
          <text x="251" y="167" textAnchor="middle" fontSize="10.5" fill="#475569" fontWeight="700">服装素材 + 试穿</text>
        </svg>
      )

    case 'flat_to_scene':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <pattern id="ep-gingham" width="14" height="14" patternUnits="userSpaceOnUse">
              <rect width="14" height="14" fill="#f8fafc" />
              <rect width="7" height="14" fill="#93c5fd" opacity="0.55" />
              <rect width="14" height="7" fill="#60a5fa" opacity="0.45" />
            </pattern>
          </defs>
          {/* Garden sunlit backdrop */}
          <rect width="320" height="190" fill="#4d7c0f" />
          <circle cx="52" cy="36" r="28" fill="#84cc16" opacity="0.45" />
          <circle cx="280" cy="46" r="36" fill="#a3e635" opacity="0.3" />
          {/* Draped gingham round tablecloth */}
          <path d="M56 100 C56 76 264 76 264 100 L276 178 C220 194 100 194 44 178 Z" fill="url(#ep-gingham)" stroke="#dbeafe" strokeWidth="2" />
          <ellipse cx="160" cy="96" rx="104" ry="26" fill="url(#ep-gingham)" stroke="#ffffff" strokeWidth="2" />
          {/* Pitcher & lemons on table */}
          <ellipse cx="188" cy="92" rx="22" ry="8" fill="#ffffff" />
          <ellipse cx="144" cy="92" rx="11" ry="7" fill="#facc15" />
          <rect x="158" y="64" width="16" height="26" rx="6" fill="#fef08a" stroke="#eab308" strokeWidth="1.5" />

          {/* Bottom-right pill */}
          <rect x="166" y="152" width="142" height="24" rx="12" fill="rgba(255,255,255,0.92)" />
          <circle cx="178" cy="164" r="3" fill="#2563eb" />
          <text x="187" y="168" fontSize="10.5" fill="#1e293b" fontWeight="600">平面材质变立体生活</text>
        </svg>
      )

    case 'selling_point':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#f39c73" />
          {/* Sleek water bottle */}
          <rect x="142" y="24" width="36" height="22" rx="8" fill="#1d4ed8" />
          <rect x="134" y="46" width="52" height="122" rx="18" fill="#0ea5e9" stroke="#bae6fd" strokeWidth="2.5" />
          <rect x="144" y="62" width="10" height="90" rx="5" fill="#ffffff" opacity="0.32" />

          {/* Leader lines */}
          <line x1="160" y1="42" x2="218" y2="54" stroke="#ffffff" strokeWidth="2.5" />
          <line x1="160" y1="118" x2="104" y2="128" stroke="#ffffff" strokeWidth="2.5" />

          {/* Target reticles */}
          <circle cx="160" cy="42" r="6" fill="#ea580c" stroke="#ffffff" strokeWidth="2.5" />
          <circle cx="160" cy="118" r="6" fill="#ea580c" stroke="#ffffff" strokeWidth="2.5" />

          {/* Top-right zoomed callout box */}
          <rect x="210" y="22" width="96" height="72" rx="9" fill="#ffffff" />
          <rect x="216" y="28" width="84" height="42" rx="6" fill="#dbeafe" />
          <rect x="236" y="34" width="44" height="28" rx="8" fill="#1d4ed8" />
          <text x="258" y="85" textAnchor="middle" fontSize="10.5" fill="#291a13" fontWeight="700">杯盖防漏结构</text>

          {/* Bottom-left zoomed callout box */}
          <rect x="14" y="96" width="96" height="72" rx="9" fill="#ffffff" />
          <rect x="20" y="102" width="84" height="42" rx="6" fill="#e0f2fe" />
          <rect x="40" y="106" width="44" height="34" rx="8" fill="#0284c7" />
          <text x="62" y="159" textAnchor="middle" fontSize="10.5" fill="#291a13" fontWeight="700">防滑纹理细节</text>
        </svg>
      )

    case 'handheld_pov':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-pov-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fde6d2" />
              <stop offset="100%" stopColor="#e7c6ab" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-pov-bg)" />
          {/* Window sunlight bars */}
          <polygon points="20,0 78,0 44,190 0,190" fill="#ffffff" opacity="0.28" />
          <polygon points="102,0 160,0 126,190 68,190" fill="#ffffff" opacity="0.2" />
          {/* Stylized hand holding dropper serum */}
          <path d="M76 190 C92 142 126 122 154 120 L186 120 C200 120 206 132 198 144 L172 190 Z" fill="#e9bea0" />
          <rect x="142" y="42" width="38" height="88" rx="10" fill="#fef3c7" stroke="#d97706" strokeWidth="2.5" />
          <rect x="152" y="24" width="18" height="18" rx="4" fill="#291a13" />
          <rect x="132" y="96" width="24" height="13" rx="6" fill="#f1cbb0" />
          <rect x="134" y="112" width="24" height="12" rx="6" fill="#f1cbb0" />
          <rect x="14" y="14" width="128" height="24" rx="12" fill="rgba(255,255,255,0.9)" />
          <text x="78" y="30" textAnchor="middle" fontSize="10.5" fill="#291a13" fontWeight="600">第一视角 · 手持开箱</text>
        </svg>
      )

    case 'packaging_box':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-box-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#3f2419" />
              <stop offset="100%" stopColor="#1e110c" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-box-bg)" />
          <ellipse cx="160" cy="156" rx="110" ry="16" fill="#000000" opacity="0.35" />
          {/* Luxury gift box */}
          <rect x="82" y="76" width="156" height="78" rx="10" fill="#f5e6d3" stroke="#e5b77e" strokeWidth="2.5" />
          {/* Open lid tilted */}
          <polygon points="74,76 246,76 232,42 88,42" fill="#e5b77e" />
          {/* Gold silk ribbon */}
          <rect x="152" y="76" width="16" height="78" fill="#b45309" />
          <circle cx="148" cy="54" r="10" fill="none" stroke="#f5d5a7" strokeWidth="4" />
          <circle cx="172" cy="54" r="10" fill="none" stroke="#f5d5a7" strokeWidth="4" />
          {/* Product peeking inside */}
          <rect x="114" y="52" width="26" height="36" rx="5" fill="#9a3412" />
          <rect x="180" y="54" width="26" height="34" rx="5" fill="#d97706" />
          <rect x="14" y="14" width="102" height="24" rx="12" fill="rgba(229,183,126,0.22)" stroke="#e5b77e" />
          <text x="65" y="30" textAnchor="middle" fontSize="10.5" fill="#f5d5a7" fontWeight="600">高级礼盒陈列</text>
        </svg>
      )

    case 'texture_macro':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <pattern id="ep-weave" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(24)">
              <rect width="16" height="16" fill="#44332a" />
              <rect width="16" height="6" fill="#7c5c49" opacity="0.7" />
              <rect width="6" height="16" fill="#b97e47" opacity="0.45" />
            </pattern>
          </defs>
          <rect width="320" height="190" fill="url(#ep-weave)" />
          {/* Magnifier loupe */}
          <circle cx="172" cy="96" r="56" fill="#2b1b11" opacity="0.25" />
          <circle cx="168" cy="92" r="54" fill="url(#ep-weave)" stroke="#f5d5a7" strokeWidth="4" />
          <line x1="208" y1="132" x2="244" y2="168" stroke="#f5d5a7" strokeWidth="8" strokeLinecap="round" />
          <rect x="14" y="14" width="118" height="24" rx="12" fill="rgba(20,14,10,0.82)" stroke="#e5b77e" />
          <text x="73" y="30" textAnchor="middle" fontSize="10.5" fill="#f5d5a7" fontWeight="600">超微距材质工艺</text>
        </svg>
      )

    case 'size_compare':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#f1eae0" />
          <rect x="0" y="146" width="320" height="44" fill="#dfd2c0" />
          {/* Smartphone reference */}
          <rect x="48" y="66" width="44" height="80" rx="8" fill="#1e293b" stroke="#64748b" strokeWidth="2" />
          <rect x="53" y="74" width="34" height="62" rx="4" fill="#334155" />
          <text x="70" y="166" textAnchor="middle" fontSize="10" fill="#5c4033">手机 15cm</text>
          {/* Main product */}
          <rect x="128" y="48" width="64" height="98" rx="14" fill="#d97706" stroke="#fde68a" strokeWidth="2.5" />
          <line x1="204" y1="48" x2="204" y2="146" stroke="#9a3412" strokeWidth="1.8" />
          <line x1="198" y1="48" x2="210" y2="48" stroke="#9a3412" strokeWidth="1.8" />
          <line x1="198" y1="146" x2="210" y2="146" stroke="#9a3412" strokeWidth="1.8" />
          <text x="160" y="166" textAnchor="middle" fontSize="10.5" fill="#9a3412" fontWeight="700">商品 18cm</text>
          {/* Coffee cup reference */}
          <rect x="234" y="88" width="40" height="58" rx="6" fill="#ffffff" stroke="#b97e47" strokeWidth="2" />
          <path d="M274 100 C288 100 288 128 274 128" fill="none" stroke="#b97e47" strokeWidth="4" />
          <text x="254" y="166" textAnchor="middle" fontSize="10" fill="#5c4033">咖啡杯</text>
        </svg>
      )

    case 'color_variants':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#ece7e1" />
          {/* 4 SKU variants in a sleek row */}
          {[
            { x: 28, fill: '#fffbeb', stroke: '#d6d3d1', label: '奶油白' },
            { x: 96, fill: '#93c5fd', stroke: '#60a5fa', label: '雾霾蓝' },
            { x: 164, fill: '#d6bfa3', stroke: '#b97e47', label: '燕麦灰' },
            { x: 232, fill: '#27272a', stroke: '#52525b', label: '炭黑' },
          ].map((sku) => (
            <g key={sku.label}>
              <rect x={sku.x} y="42" width="56" height="96" rx="14" fill={sku.fill} stroke={sku.stroke} strokeWidth="2.5" />
              <rect x={sku.x + 14} y="28" width="28" height="14" rx="4" fill={sku.stroke} />
              <text x={sku.x + 28} y="158" textAnchor="middle" fontSize="10" fill="#44403c" fontWeight="600">{sku.label}</text>
            </g>
          ))}
          <rect x="96" y="168" width="128" height="14" rx="7" fill="rgba(41,26,19,0.08)" />
          <text x="160" y="179" textAnchor="middle" fontSize="9.5" fill="#5c4033" fontWeight="600">同构图多配色 SKU 齐列</text>
        </svg>
      )

    case 'before_after':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          {/* Left: BEFORE cluttered */}
          <rect x="0" y="0" width="160" height="190" fill="#9ca3af" />
          <rect x="22" y="72" width="46" height="28" rx="4" fill="#6b7280" transform="rotate(-14 45 86)" />
          <rect x="74" y="96" width="54" height="32" rx="4" fill="#4b5563" transform="rotate(18 100 112)" />
          <rect x="34" y="122" width="60" height="22" rx="4" fill="#d1d5db" transform="rotate(-8 64 133)" />
          <rect x="14" y="14" width="62" height="22" rx="6" fill="rgba(17,24,39,0.75)" />
          <text x="45" y="29" textAnchor="middle" fontSize="10" fill="#f9fafb" fontWeight="700">使用前</text>

          {/* Right: AFTER clean organized */}
          <rect x="160" y="0" width="160" height="190" fill="#fef3e2" />
          <rect x="188" y="64" width="106" height="84" rx="10" fill="#ffffff" stroke="#e5b77e" strokeWidth="2.5" />
          <rect x="200" y="78" width="34" height="56" rx="6" fill="#f5d5a7" />
          <rect x="244" y="78" width="38" height="24" rx="5" fill="#d97706" />
          <rect x="244" y="110" width="38" height="24" rx="5" fill="#b45309" />
          <rect x="244" y="14" width="62" height="22" rx="6" fill="#d97706" />
          <text x="275" y="29" textAnchor="middle" fontSize="10" fill="#ffffff" fontWeight="700">使用后</text>

          {/* Center divider */}
          <line x1="160" y1="0" x2="160" y2="190" stroke="#ffffff" strokeWidth="3" />
          <circle cx="160" cy="95" r="14" fill="#291a13" stroke="#f5d5a7" strokeWidth="2" />
          <text x="160" y="99" textAnchor="middle" fontSize="11" fill="#f5d5a7" fontWeight="700">⇄</text>
        </svg>
      )

    case 'promo_poster':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-promo-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7c2d12" />
              <stop offset="100%" stopColor="#29150e" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-promo-bg)" />
          {/* Badge */}
          <rect x="18" y="16" width="76" height="24" rx="12" fill="#f5d5a7" />
          <text x="56" y="32" textAnchor="middle" fontSize="11" fill="#291a13" fontWeight="800">限时直降</text>
          {/* Product showcase right */}
          <rect x="174" y="24" width="124" height="116" rx="14" fill="#fffaf5" />
          <rect x="214" y="42" width="44" height="80" rx="10" fill="#ea580c" />
          {/* Bold price left */}
          <text x="20" y="72" fontSize="14" fill="#f8eddf" fontWeight="700">年度爆款主推</text>
          <text x="18" y="114" fontSize="34" fill="#f5d5a7" fontWeight="800">¥99</text>
          <text x="92" y="112" fontSize="13" fill="#c9af96" textDecoration="line-through">¥199</text>
          {/* CTA bar */}
          <rect x="18" y="152" width="284" height="24" rx="8" fill="#e5b77e" />
          <text x="160" y="168" textAnchor="middle" fontSize="11" fill="#291a13" fontWeight="800">立即抢购 · 正品保障 7天无理由</text>
        </svg>
      )

    case 'video_cover':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#1e140f" />
          {/* 9:16 vertical phone frame */}
          <rect x="108" y="8" width="104" height="174" rx="14" fill="#3a2117" stroke="#e5b77e" strokeWidth="2.5" />
          <rect x="128" y="20" width="64" height="18" rx="9" fill="#e5b77e" />
          <text x="160" y="32" textAnchor="middle" fontSize="9.5" fill="#291a13" fontWeight="800">实测种草</text>
          <text x="160" y="58" textAnchor="middle" fontSize="13.5" fill="#f5d5a7" fontWeight="800">宝藏好物实测</text>
          <text x="160" y="75" textAnchor="middle" fontSize="11.5" fill="#ffffff" fontWeight="700">闭眼入不踩雷</text>
          <rect x="138" y="88" width="44" height="58" rx="10" fill="#f59e0b" />
          <circle cx="160" cy="117" r="13" fill="rgba(20,12,8,0.65)" stroke="#ffffff" strokeWidth="1.5" />
          <polygon points="157,111 167,117 157,123" fill="#ffffff" />
          <text x="160" y="169" textAnchor="middle" fontSize="9.5" fill="#f8eddf">9:16 抖音封面</text>
          {/* Side ratio callout */}
          <text x="54" y="98" textAnchor="middle" fontSize="11" fill="#c9af96" fontWeight="600">9:16 竖屏</text>
          <text x="266" y="98" textAnchor="middle" fontSize="11" fill="#c9af96" fontWeight="600">安全区大字</text>
        </svg>
      )

    case 'detail_slice':
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <rect width="320" height="190" fill="#fbf7f2" />
          <text x="20" y="28" fontSize="13" fill="#291a13" fontWeight="800">核心参数规格卡</text>
          <rect x="20" y="34" width="44" height="3" fill="#b97e47" />
          {/* Left mini product */}
          <rect x="20" y="48" width="96" height="122" rx="10" fill="#ffffff" stroke="#e5d4c2" strokeWidth="1.5" />
          <rect x="46" y="68" width="44" height="80" rx="10" fill="#c2410c" />
          {/* Right spec rows */}
          {[
            { y: 48, k: '材质', v: '食品级高弹亲肤' },
            { y: 80, k: '规格', v: '多色 / 多码可选' },
            { y: 112, k: '发货', v: '现货 48h 极速发' },
            { y: 144, k: '售后', v: '7天无理由退换' },
          ].map((row, idx) => (
            <g key={row.k}>
              <rect x="128" y={row.y} width="172" height="26" rx="6" fill={idx % 2 === 0 ? '#ffffff' : '#f3e8dc'} stroke="#ebdccc" />
              <text x="140" y={row.y + 17} fontSize="10.5" fill="#9a3412" fontWeight="700">{row.k}</text>
              <text x="180" y={row.y + 17} fontSize="10.5" fill="#291a13">{row.v}</text>
            </g>
          ))}
        </svg>
      )

    case 'festival_theme':
    default:
      return (
        <svg viewBox="0 0 320 190" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id="ep-fest-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#6b1d1d" />
              <stop offset="100%" stopColor="#2c0f12" />
            </linearGradient>
          </defs>
          <rect width="320" height="190" fill="url(#ep-fest-bg)" />
          {/* Golden moon & festive lantern */}
          <circle cx="242" cy="54" r="30" fill="#f5d5a7" opacity="0.9" />
          <circle cx="256" cy="46" r="24" fill="#6b1d1d" />
          <rect x="52" y="22" width="24" height="34" rx="10" fill="#dc2626" stroke="#f5d5a7" strokeWidth="2" />
          <line x1="64" y1="0" x2="64" y2="22" stroke="#f5d5a7" strokeWidth="2" />
          <line x1="64" y1="56" x2="64" y2="74" stroke="#f5d5a7" strokeWidth="2" />
          {/* Pedestal + festive gift */}
          <ellipse cx="160" cy="148" rx="76" ry="14" fill="#b45309" opacity="0.55" />
          <rect x="128" y="84" width="64" height="62" rx="10" fill="#f5e6d3" stroke="#e5b77e" strokeWidth="2.5" />
          <rect x="154" y="84" width="12" height="62" fill="#b91c1c" />
          <rect x="14" y="152" width="132" height="24" rx="12" fill="rgba(245,213,167,0.2)" stroke="#f5d5a7" />
          <text x="80" y="168" textAnchor="middle" fontSize="10.5" fill="#f5d5a7" fontWeight="700">节日礼遇 · 节庆专题</text>
        </svg>
      )
  }
}
