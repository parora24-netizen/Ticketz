/** One colour per track, in order of start: S1, S2, S3, S4. Shared by the tiles and Where we stand. */
export const TRACK_HUES = [
  { main: '#4f46e5', soft: '#eef0ff', deep: '#312e81' },
  { main: '#db2777', soft: '#fdecf4', deep: '#831843' },
  { main: '#0891b2', soft: '#e6f6fa', deep: '#164e63' },
  { main: '#ea580c', soft: '#fff1e8', deep: '#7c2d12' },
]
export type Hue = (typeof TRACK_HUES)[number]
