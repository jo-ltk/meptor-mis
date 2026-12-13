const DEPTH = 12;
const WORDS = ["One", "Platform."];

/** The hero headline: every letter is a stack of 12 depth layers plus a face, so it can fly toward the viewer on scroll. */
export function HeroTitle3D() {
  const layers = Array.from({ length: DEPTH }, (_, i) => DEPTH - i);
  return (
    <span className="h3d" data-m="h3d" aria-hidden="true">
      {WORDS.map((word) => (
        <span className="w3" key={word}>
          {Array.from(word).map((ch, i) => (
            <span className="cw" key={i}>
              <span className="ch">
                {layers.map((n) => (
                  <span className={`d d${n}`} key={n}>
                    {ch}
                  </span>
                ))}
                <span className="f">{ch}</span>
              </span>
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}
