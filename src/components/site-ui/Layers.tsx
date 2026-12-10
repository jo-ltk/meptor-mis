/** The page-transition curtain: three module-colour bands. */
export function Curtain() {
  return (
    <div className="curtain" aria-hidden="true" data-m="curtain">
      <i />
      <i />
      <i />
    </div>
  );
}

const DOTS = ["c1", "c2", "c3", "c4", "c1", "c3", "c2", "c4", "c1", "c3"];

/** The fixed layer that holds the pool of pearl-dot bursts for clicks and taps. */
export function BurstLayer({ groups = 3 }: { groups?: number }) {
  return (
    <div className="fx" aria-hidden="true" data-m="fx">
      {Array.from({ length: groups }, (_, g) => (
        <span className="fx-b" key={g}>
          {DOTS.map((c, i) => (
            <i className={`fx-p ${c}`} key={i} />
          ))}
        </span>
      ))}
    </div>
  );
}
