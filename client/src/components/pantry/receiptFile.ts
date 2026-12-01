// A receipt photo, made ready to send: phone cameras take 12 to 50 megapixel
// photos of several megabytes, which is slow over a home connection and more
// than Gemini needs. A large JPEG, PNG or WebP is redrawn at most 8 megapixels
// (4096 px on its long side, which keeps a long receipt legible) as a JPEG.
// A PDF, a HEIC photo the browser cannot draw, or an already small image is
// sent as it is.

export const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;
const MAX_EDGE = 4096;
const MAX_PIXELS = 8_000_000;
const KEEP_BELOW_BYTES = 2.5 * 1024 * 1024;
const REDRAWABLE = ['image/jpeg', 'image/png', 'image/webp'];

export const RECEIPT_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif,.pdf';

const toBlob = (canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> =>
    new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

export async function prepareReceiptFile(file: File): Promise<Blob> {
    if (!REDRAWABLE.includes(file.type) || typeof createImageBitmap !== 'function') return file;
    let bitmap: ImageBitmap | null = null;
    try {
        // Honour the photo's EXIF rotation, so the receipt is upright.
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const { width, height } = bitmap;
        const scale = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
        if (scale >= 1 && file.size <= KEEP_BELOW_BYTES) return file;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) return file;
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await toBlob(canvas, 0.88);
        return blob && blob.size < file.size ? blob : file;
    } catch {
        return file;
    } finally {
        bitmap?.close();
    }
}
