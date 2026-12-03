import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

/** True inside the Android app, false in a browser. */
export const isNative = () => Capacitor.isNativePlatform()

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

/**
 * Gives the user a file. In a browser: open it in a new tab (`open`) or download it.
 * In the app, where a blob link does nothing: write it to the cache and open the share sheet,
 * which offers Save, Drive, Print and the PDF viewer.
 */
export async function saveOrShare(blob: Blob, fileName: string, how: 'open' | 'download' = 'download') {
  if (!isNative()) {
    const url = URL.createObjectURL(blob)
    if (how === 'open') window.open(url, '_blank')
    else {
      const a = document.createElement('a')
      a.href = url; a.download = fileName; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
    return
  }
  const { uri } = await Filesystem.writeFile({ path: fileName, data: await blobToBase64(blob), directory: Directory.Cache })
  try { await Share.share({ title: fileName, url: uri }) }
  catch { /* the share sheet was closed */ }
}
