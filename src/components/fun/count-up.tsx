/**
 * A figure ("₹1,23,456", "45.2%"). The page always holds the final value. With `roll`, on a freshly loaded page only, each digit rolls up
 * to it once (globals.css, .digit): the older version counted in the text itself, and staff read its half-way number as the real one.
 */
export function CountUp({ text, roll }: { text: string; roll?: boolean }) {
  if (!roll) return <span>{text}</span>
  return (
    <span>
      {[...text].map((c, i) =>
        c >= "0" && c <= "9" ? (
          <span key={i} className="digit" style={{ "--d": c } as React.CSSProperties}>
            {c}
          </span>
        ) : (
          c
        ),
      )}
    </span>
  )
}
