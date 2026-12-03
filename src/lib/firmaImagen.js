// Convierte la foto de una firma en papel (fondo claro, tinta oscura) en un PNG
// transparente con la tinta del mismo color y proporción que el lienzo donde
// firman técnico y cliente con el dedo. Así, en el reporte se ve igual que una
// firma capturada desde el celular.
const ANCHO = 680
const ALTO = 520
const TINTA = [22, 33, 58] // #16213a, igual que penColor del lienzo

function cargarImagen(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('No se pudo leer la imagen.'))
    }
    img.src = url
  })
}

export async function firmaDesdeFoto(file) {
  const img = await cargarImagen(file)
  // Se trabaja a un tamaño acotado: rápido y suficiente para una firma.
  const esc = Math.min(1, 1600 / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * esc))
  const h = Math.max(1, Math.round(img.height * esc))
  const src = document.createElement('canvas')
  src.width = w
  src.height = h
  const sctx = src.getContext('2d', { willReadFrequently: true })
  sctx.fillStyle = '#fff'
  sctx.fillRect(0, 0, w, h)
  sctx.drawImage(img, 0, 0, w, h)
  const data = sctx.getImageData(0, 0, w, h)
  const px = data.data

  // Luminancia de cada pixel y fondo estimado (percentil alto) para compensar
  // sombras/iluminación dispareja de la foto.
  const lum = new Uint8Array(w * h)
  const hist = new Uint32Array(256)
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const l = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2])
    lum[j] = l
    hist[l]++
  }
  let acum = 0
  let fondo = 255
  for (let l = 0; l < 256; l++) {
    acum += hist[l]
    if (acum >= lum.length * 0.7) {
      fondo = l
      break
    }
  }
  fondo = Math.max(fondo, 80)
  const umbralAlto = fondo * 0.85 // por encima: papel (transparente)
  const umbralBajo = fondo * 0.45 // por debajo: tinta plena

  let minX = w, minY = h, maxX = -1, maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = lum[y * w + x]
      let a = 0
      if (l <= umbralBajo) a = 255
      else if (l < umbralAlto) a = Math.round(((umbralAlto - l) / (umbralAlto - umbralBajo)) * 255)
      const i = (y * w + x) * 4
      px[i] = TINTA[0]
      px[i + 1] = TINTA[1]
      px[i + 2] = TINTA[2]
      px[i + 3] = a
      if (a > 60) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) throw new Error('No se detectó ninguna firma en la imagen. Prueba con una foto más clara.')
  sctx.putImageData(data, 0, 0)

  // Recorta a la firma y la centra en un lienzo con la proporción del pad.
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  const out = document.createElement('canvas')
  out.width = ANCHO
  out.height = ALTO
  const octx = out.getContext('2d')
  const k = Math.min((ANCHO * 0.9) / bw, (ALTO * 0.8) / bh)
  const dw = bw * k
  const dh = bh * k
  octx.imageSmoothingQuality = 'high'
  octx.drawImage(src, minX, minY, bw, bh, (ANCHO - dw) / 2, (ALTO - dh) / 2, dw, dh)
  return await new Promise((resolve) => out.toBlob(resolve, 'image/png'))
}
