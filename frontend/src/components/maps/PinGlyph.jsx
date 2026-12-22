/**
 * PinGlyph - the category-coloured map pin as an inline SVG, for DOM markers (picked location, mini map, place
 * card). The same shape and rules as the GPU pins of ClusterLayer (images.js): white outline, inner dot in
 * white or near-black (whichever reads better), red badge for critical priority, yellow outline when selected.
 */
import { readableInk, safeColor } from '@/components/charts/palette'

export const PIN_PATH =
  'M14 1.2C7.1 1.2 1.6 6.6 1.6 13.3c0 8.3 10.4 19.2 11.5 20.3a1.3 1.3 0 0 0 1.8 0c1.1-1.1 11.5-12 11.5-20.3C26.4 6.6 20.9 1.2 14 1.2Z'

export function PinGlyph({ color, critical = false, selected = false, size = 'md' }) {
  const fill = safeColor(color, '#6a7a77')
  const scale = (size === 'lg' ? 1.3 : 1) * (selected ? 1.2 : 1)
  return (
    <svg
      aria-hidden
      focusable="false"
      width={Math.round(28 * scale)}
      height={Math.round(36 * scale)}
      viewBox="0 0 28 36"
      className="civic-map-pin block overflow-visible drop-shadow-sm"
    >
      <path d={PIN_PATH} fill={fill} stroke={selected ? '#f5b700' : '#ffffff'} strokeWidth={selected ? 2.6 : 2} />
      <circle cx="14" cy="13.2" r="4.4" fill={readableInk(fill)} />
      {critical ? <circle cx="23" cy="5.5" r="4.6" fill="#d3341f" stroke="#ffffff" strokeWidth="1.6" /> : null}
    </svg>
  )
}

export default PinGlyph
