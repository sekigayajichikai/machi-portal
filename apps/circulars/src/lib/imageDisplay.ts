/**
 * 記事の1枚目の画像を「縦長表示」にするかの判断（2026-12-01）
 *
 * きっかけ: 12月号の「釜利谷駐在所４コマ漫画」。表示方法が既定の「切り取り」のままで、
 * 公開側では細い帯しか出ず、読めなかった。漫画を登録する人が毎回「縦長表示」を選ぶのを
 * 当てにせず、登録の時点で自動で選ぶ。
 *
 * 縦長表示にするのは、次のどちらかのとき:
 *   - 本文の無い「画像だけの記事」（画像が中身そのもの）
 *   - 画像が縦長（高さが幅の 1.3 倍以上。4コマ漫画・チラシ）
 */

/** 縦長とみなす比率（高さ ÷ 幅） */
export const TALL_RATIO = 1.3;

/** 本文が無い（画像だけの）記事か */
export const isImageOnly = (content: string | null | undefined): boolean => !(content || '').trim();

/** 画像の大きさを読む（読めなければ null）。File・Blob・URL のどれでも */
export async function imageSize(src: Blob | string): Promise<{ width: number; height: number } | null> {
  try {
    if (typeof src !== 'string') {
      const bmp = await createImageBitmap(src);
      const size = { width: bmp.width, height: bmp.height };
      bmp.close();
      return size;
    }
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = src;
    });
  } catch {
    return null;
  }
}

/** 1枚目の画像を縦長表示にすべきか */
export const shouldShowTall = (content: string | null | undefined, size: { width: number; height: number } | null): boolean =>
  isImageOnly(content) || (!!size && size.width > 0 && size.height / size.width >= TALL_RATIO);
