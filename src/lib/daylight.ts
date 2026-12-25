/** Light from 0 (night) to 1 (day), glow of the low sun from 0 to 1, and how high the sun is, from 0 at midnight to 1 at noon. */
export function daylight(minute: number, { sunrise, sunset }: { sunrise: number; sunset: number }) {
  // Minutes the sun is above the horizon already, or still will be; below zero at night.
  const up = Math.min(minute - sunrise, sunset - minute)
  const light = Math.min(Math.max((up + 25) / 50, 0), 1)
  return {
    // Neither dark nor white text can be read on the grey between these two.
    light: light > 0.45 && light < 0.75 ? 0.45 : light,
    glow: Math.max(0, 1 - Math.abs(up) / 75),
    height: (1 + Math.cos((2 * Math.PI * (minute - (sunrise + sunset) / 2)) / 1440)) / 2,
  }
}
