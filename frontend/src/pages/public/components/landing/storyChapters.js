/**
 * The landing's scroll story: five chapters, one per beat of the 3D street (components/three StreetScene):
 * report -> analyze -> prioritize -> route -> verify. One sentence each (content diet, redesign phase 5); the
 * full step-by-step pipeline lives on the How it works page.
 */
export const STORY_CHAPTERS = Object.freeze([
  {
    key: 'report',
    stage: 'report',
    title: 'You report it',
    summary: 'A photo, a line about the problem and a pin on the map. That is all it takes.',
  },
  {
    key: 'analyze',
    stage: 'analyze',
    title: 'The AI reads it',
    summary: 'It looks at the photo and the words together and works out what the problem is.',
  },
  {
    key: 'prioritize',
    stage: 'prioritize',
    title: 'It gets a priority',
    summary: 'Danger, location and how many people it affects decide how urgent it is.',
  },
  {
    key: 'route',
    stage: 'route',
    title: 'The right team gets it',
    summary: 'It goes straight to the department and the officer who can fix it.',
  },
  {
    key: 'verify',
    stage: 'verify',
    title: 'The fix is checked',
    summary: 'Before and after photos are compared, and you have the last word.',
  },
].map(Object.freeze))
