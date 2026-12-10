import Image from "next/image";
import type { MediaKey } from "@/content/media";
import { media } from "@/content/media";

interface PhotoProps {
  name: MediaKey;
  /** next/image sizes hint */
  sizes: string;
  priority?: boolean;
  position?: string;
}

/** A photo that fills its frame (the frame element sets the shape, radius and crop). */
export function Photo({ name, sizes, priority, position }: PhotoProps) {
  const m = media[name];
  return (
    <Image
      className="ph-img"
      src={m.src}
      alt={m.alt}
      fill
      sizes={sizes}
      priority={priority}
      unoptimized={m.src.endsWith(".svg") || ("raw" in m && m.raw)}
      style={position ? { objectPosition: position } : undefined}
    />
  );
}
