// Circe Receipt Scanner: a receipt photo, made light enough to send quickly.
// Phone cameras take 12 to 50 megapixel photos of several megabytes; Gemini
// reads a receipt just as well at about 3000 px on its long side, which keeps
// a long receipt's small print legible. Photos are redrawn upright (EXIF
// rotation honoured) as a JPEG of at most ~1.5 MB. A PDF goes as it is, and so
// does a HEIC photo the browser cannot draw (Gemini reads HEIC itself).

/** The server takes up to 14 MB, which keeps Gemini's inline request under its 20 MB limit. */
export const MAX_UPLOAD_BYTES = 14 * 1024 * 1024;
const MAX_EDGE = 3072;
const MAX_PIXELS = 6_000_000;
const TARGET_BYTES = 1.5 * 1024 * 1024;
const QUALITIES = [0.85, 0.75, 0.65];

export const RECEIPT_FILE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif,.pdf';

export interface PreparedReceipt {
    blob: Blob;
    fileName: string;
    kind: 'image' | 'pdf';
    /** An object URL to show while Gemini reads (revoke it when done); null when it cannot be shown. */
    previewUrl: string | null;
    /** True when the photo was redrawn smaller. */
    resized: boolean;
}

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
const isHeic = (file: File) => /image\/hei[cf]/.test(file.type) || /\.hei[cf]$/i.test(file.name);
const SHOWABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const toBlob = (canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> =>
    new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

const asIs = (file: File, kind: 'image' | 'pdf'): PreparedReceipt => ({
    blob: file,
    fileName: file.name || (kind === 'pdf' ? 'receipt.pdf' : 'receipt'),
    kind,
    previewUrl: kind === 'image' && SHOWABLE.includes(file.type) ? URL.createObjectURL(file) : null,
    resized: false,
});

export async function prepareReceiptUpload(file: File): Promise<PreparedReceipt> {
    if (isPdf(file)) return asIs(file, 'pdf');
    if (typeof createImageBitmap !== 'function') return asIs(file, 'image');

    let bitmap: ImageBitmap | null = null;
    try {
        // Safari can draw a HEIC photo; Chrome cannot, and it is then sent as it is.
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
        return asIs(file, 'image');
    }
    try {
        const { width, height } = bitmap;
        const scale = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
        if (scale >= 1 && file.size <= TARGET_BYTES && !isHeic(file) && SHOWABLE.includes(file.type)) return asIs(file, 'image');

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) return asIs(file, 'image');
        // A transparent PNG would turn black as a JPEG: paper is white.
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

        let best: Blob | null = null;
        for (const quality of QUALITIES) {
            const blob = await toBlob(canvas, quality);
            if (blob && (!best || blob.size < best.size)) best = blob;
            if (blob && blob.size <= TARGET_BYTES) break;
        }
        if (!best || (best.size >= file.size && !isHeic(file))) return asIs(file, 'image');
        return { blob: best, fileName: 'receipt.jpg', kind: 'image', previewUrl: URL.createObjectURL(best), resized: true };
    } finally {
        bitmap.close();
    }
}
