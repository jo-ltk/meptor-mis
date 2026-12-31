import { PAPER } from "@/lib/fixed-colours"

/**
 * Text from a photo, a screenshot or a scanned PDF, read inside this browser (tesseract.js). The picture is never sent anywhere: it may
 * show a payment, and that cannot be known before it is read. Loaded only when a picture is dropped; its files come from this site.
 */
const MAX_SIDE = 2400
const MIN_SIDE = 1400
const SCAN_PAGES = 3

export type PictureText = {
  text: string
  /** 0 to 100, as tesseract reports it. */
  confidence: number
}

function draw(source: CanvasImageSource, width: number, height: number) {
  const longest = Math.max(width, height)
  const scale = longest > MAX_SIDE ? MAX_SIDE / longest : longest < MIN_SIDE ? Math.min(2, MIN_SIDE / longest) : 1
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext("2d")!
  // A see-through screenshot would otherwise turn black.
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function read(pages: HTMLCanvasElement[], signal: AbortSignal): Promise<PictureText> {
  const { createWorker } = await import("tesseract.js")
  signal.throwIfAborted()
  const failed = Promise.withResolvers<never>()
  failed.promise.catch(() => {})
  signal.addEventListener("abort", () => failed.reject(signal.reason), { once: true })
  const starting = createWorker("eng", 1, {
    workerPath: new URL("tesseract.js/dist/worker.min.js", import.meta.url).href,
    corePath: new URL("tesseract.js-core/tesseract-core-simd-lstm.wasm.js", import.meta.url).href,
    // It adds "/eng.traineddata.gz" to this; after the "?" that is ignored, so the file may have any name.
    langPath: `${new URL("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", import.meta.url).href}?`,
    workerBlobURL: false,
    cacheMethod: "none",
    errorHandler: failed.reject,
  })
  const stop = () => void starting.then((w) => w.terminate()).catch(() => {})
  try {
    // A stopped or broken worker never answers, so the wait has to end by itself.
    const worker = await Promise.race([starting, failed.promise])
    const texts: string[] = []
    let sum = 0
    for (const page of pages) {
      signal.throwIfAborted()
      const { data } = await Promise.race([worker.recognize(page), failed.promise])
      texts.push(data.text)
      sum += data.confidence
    }
    return { text: texts.join("\n").trim(), confidence: sum / pages.length }
  } finally {
    stop()
  }
}

export async function readPicture(file: File, signal: AbortSignal): Promise<PictureText> {
  const image = await createImageBitmap(file)
  const canvas = draw(image, image.width, image.height)
  image.close()
  return read([canvas], signal)
}

export async function readScan(file: File, signal: AbortSignal): Promise<PictureText> {
  const { getDocumentProxy } = await import("unpdf")
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()))
  const pages: HTMLCanvasElement[] = []
  for (let n = 1; n <= Math.min(pdf.numPages, SCAN_PAGES); n++) {
    signal.throwIfAborted()
    const page = await pdf.getPage(n)
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: MAX_SIDE / Math.max(size.width, size.height) })
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise
    pages.push(canvas)
  }
  void pdf.cleanup()
  return read(pages, signal)
}
