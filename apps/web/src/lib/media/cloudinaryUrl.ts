/**
 * Builds a real Cloudinary poster-frame URL for a video's secure_url by inserting a
 * transformation segment after `/upload/` (seek to the first frame, deliver as jpg).
 * Replaces the old fake `?thumbnail` query string, which Cloudinary never interpreted.
 */
export function buildVideoPosterUrl(mediaUrl: string): string {
  return mediaUrl
    .replace("/upload/", "/upload/so_0,f_jpg,q_auto/")
    .replace(/\.\w+$/, ".jpg");
}
