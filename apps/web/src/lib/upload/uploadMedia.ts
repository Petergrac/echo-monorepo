import api from "@/lib/api/axios";
import type { SignUploadRequest, SignUploadResponse, UploadKind } from "@echo/shared";

/** Asks the backend (via the cookie-authenticated BFF proxy) to sign a direct upload. */
async function signUpload(
  kind: UploadKind,
  file: File,
  signal?: AbortSignal,
): Promise<SignUploadResponse> {
  const body: SignUploadRequest = {
    kind,
    contentType: file.type,
    bytes: file.size,
  };
  const { data } = await api.post<SignUploadResponse>("uploads/sign", body, {
    signal,
  });
  return data;
}

/**
 * Uploads directly to Cloudinary's own origin using the signed payload — never through
 * the `api`/Next proxy, and no cookies are sent (the signature is the auth). Real
 * byte-level progress via XHR, so large files don't appear to hang.
 */
function uploadToCloudinary(
  file: File,
  signed: SignUploadResponse,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<{ publicId: string }> {
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", signed.apiKey);
  form.append("timestamp", String(signed.timestamp));
  form.append("signature", signed.signature);
  form.append("folder", signed.folder);
  form.append("public_id", signed.publicId);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", signed.uploadUrl);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const response = JSON.parse(xhr.responseText) as { public_id: string };
        resolve({ publicId: response.public_id });
      } else {
        reject(new Error(`Cloudinary upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Cloudinary upload network error"));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(form);
  });
}

export async function uploadMediaFile(
  kind: UploadKind,
  file: File,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<{ publicId: string }> {
  const signed = await signUpload(kind, file, signal);
  return uploadToCloudinary(file, signed, onProgress, signal);
}
