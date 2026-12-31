import { PHOTOS } from '@/data/photos.generated'

/** Each shot's photo, and the point of it that stays in frame however the box is cropped. */
export const SHOT_PHOTOS = Object.freeze({
  hero: { id: 'hero-skyline', focus: '50% 55%' },
  calm: { id: 'street-autos', focus: '50% 50%' },
  card: { id: 'banyan', focus: '50% 45%' },
  report: { id: 'pothole-road', focus: '50% 65%' },
  analyze: { id: 'drain', focus: '50% 55%' },
  prioritize: { id: 'fallen-tree', focus: '50% 55%' },
  route: { id: 'tanker', focus: '45% 55%' },
  verify: { id: 'manhole-covered', focus: '50% 50%' },
  // Signed-in screens: the officer's route card and the administrator's city picture (aerial views of Chennai).
  zone: { id: 'periamet-aerial', focus: '50% 50%' },
  city: { id: 'chennai-aerial', focus: '50% 55%' },
})

export function photoForShot(shot) {
  const entry = SHOT_PHOTOS[shot] ?? SHOT_PHOTOS.hero
  return { ...entry, photo: PHOTOS[entry.id] }
}
