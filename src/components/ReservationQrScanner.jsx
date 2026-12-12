import { useEffect, useRef, useState } from 'react'

const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const reservationPattern = new RegExp(`^SIGELAB:RESERVA:${uuid}:${uuid}$`, 'i')

function frameReader(decode) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('El navegador no permite leer imágenes.')
  return (source, width, height) => {
    const scale = Math.min(1, 1280 / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    return decode(pixels.data, pixels.width, pixels.height)?.data.trim()
  }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

export default function ReservationQrScanner({ onRead, onClose, inventory = false }) {
  const video = useRef(null)
  const onReadRef = useRef(onRead)
  onReadRef.current = onRead
  const completed = useRef(false)
  const photoRead = useRef(0)
  const [camera, setCamera] = useState('starting')
  const [error, setError] = useState('')
  const [readingPhoto, setReadingPhoto] = useState(false)

  function accept(code) {
    const valid = inventory
      ? code.length > 0 && code.length <= 80 && !/[\r\n]/.test(code) && !/^sigelab:reserva:/i.test(code)
      : reservationPattern.test(code)
    if (!valid) {
      setError(inventory ? 'Ese código no corresponde a una etiqueta de inventario.' : 'Ese QR no corresponde a una reserva de LABFIS.')
      return false
    }
    if (!completed.current) {
      completed.current = true
      onReadRef.current(code)
    }
    return true
  }

  useEffect(() => () => { photoRead.current++ }, [])
  useEffect(() => {
    let inactive = false
    let stream, timer
    function stop() {
      clearTimeout(timer)
      stream?.getTracks().forEach(track => track.stop())
    }

    async function openCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamera('unavailable')
        return
      }
      try {
        const { default: decode } = await import('jsqr')
        if (inactive) return
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (inactive) { stop(); return }
        const preview = video.current
        preview.srcObject = stream
        await preview.play()
        if (inactive) return
        let detector
        if (inventory && globalThis.BarcodeDetector) {
          try { detector = new globalThis.BarcodeDetector() } catch { detector = null }
        }
        const read = frameReader(decode)
        setCamera('active')

        async function inspect() {
          if (inactive || completed.current) return
          try {
            if (preview.readyState >= 2 && preview.videoWidth && preview.videoHeight) {
              let label
              if (detector) {
                try {
                  const [detected] = await detector.detect(preview)
                  label = detected?.rawValue?.trim()
                } catch {
                  detector = null
                }
              }
              if (inactive || completed.current) return
              const code = label || read(preview, preview.videoWidth, preview.videoHeight)
              if (code && accept(code)) { stop(); return }
            }
            timer = setTimeout(inspect, 180)
          } catch {
            stop()
            setCamera('unavailable')
          }
        }
        inspect()
      } catch {
        stop()
        if (!inactive) setCamera('unavailable')
      }
    }

    openCamera()
    return () => { inactive = true; stop() }
  }, [inventory])

  async function readPhoto(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const attempt = ++photoRead.current
    let url
    setError('')
    setReadingPhoto(true)
    try {
      url = URL.createObjectURL(file)
      const [image, { default: decode }] = await Promise.all([loadImage(url), import('jsqr')])
      if (photoRead.current !== attempt || completed.current) return
      const code = frameReader(decode)(image, image.naturalWidth, image.naturalHeight)
      if (code) accept(code)
      else setError('La imagen no contiene un QR legible. Intenta con otra foto.')
    } catch {
      if (photoRead.current === attempt) setError('No se pudo leer la imagen. Intenta con otra foto.')
    } finally {
      if (url) URL.revokeObjectURL(url)
      if (photoRead.current === attempt) setReadingPhoto(false)
    }
  }

  return <section className="reservas-scanner" aria-label={inventory ? 'Lector de etiqueta de inventario' : 'Lector de QR de la reserva'}>
    <video ref={video} muted playsInline hidden={camera !== 'active'} aria-label={inventory ? 'Cámara para escanear inventario' : 'Cámara para escanear el QR'} />
    {camera === 'starting' && <p role="status">Iniciando la cámara…</p>}
    {camera === 'unavailable' && <p className="hint">{inventory ? 'La cámara no está disponible. Escribe el código o carga una foto de la etiqueta si contiene un QR.' : 'La cámara no está disponible. Puedes cargar una foto del QR.'}</p>}
    <label>{inventory ? 'Cargar foto del QR de inventario' : 'Cargar foto del QR'}<input type="file" accept="image/*" onChange={readPhoto} disabled={readingPhoto} /></label>
    {error && <p className="message error" role="alert">{error}</p>}
    <button type="button" className="secondary small" onClick={onClose}>Cerrar lector</button>
  </section>
}
