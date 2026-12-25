// File storage on Cloudinary. Uploads are "authenticated" assets: they open only through a signed link that this
// server makes, and the link expires. The API secret stays on this machine; the browser never sees it.
import { v2 as cloudinary } from 'cloudinary';
import { getEnv as env } from './env.mjs';

const LINK_SECONDS = 300;

export function credentials(getEnv = env) {
  const m = /^cloudinary:\/\/([^:@/]+):([^@/]+)@([^/?#\s]+)/.exec(getEnv('CLOUDINARY_URL') || '');
  const c = m
    ? { api_key: m[1], api_secret: m[2], cloud_name: m[3] }
    : { api_key: getEnv('CLOUDINARY_API_KEY'), api_secret: getEnv('CLOUDINARY_API_SECRET'), cloud_name: getEnv('CLOUDINARY_CLOUD_NAME') };
  return c.api_key && c.api_secret && c.cloud_name && c.api_key !== 'API_KEY' ? c : null;
}

const safe = (name) => String(name).normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[_.]+/, '').slice(-80) || 'file';

/**
 * The one folder this app writes to. The Cloudinary account may be shared with other projects, so under a shared root
 * the app keeps to a sub-folder of its own. CLOUDINARY_FOLDER, if given, is used as it is.
 */
export function rootFolder(getEnv = env) {
  const clean = (path) => String(path || '').split('/').map((p) => p.replace(/[?&#\\%<>]/g, '_').trim()).filter((p) => p && p !== '.' && p !== '..');
  const own = clean(getEnv('CLOUDINARY_FOLDER'));
  if (own.length) return own.join('/');
  const shared = clean(getEnv('Cloudinary_Root') || getEnv('CLOUDINARY_ROOT'));
  return (shared.at(-1) === 'land-planner' ? shared : [...shared, 'land-planner']).join('/');
}

export function createFiles(getEnv = env, sdk = cloudinary) {
  const need = () => {
    const c = credentials(getEnv);
    if (!c) throw Object.assign(new Error('Cloudinary is not set up. Add CLOUDINARY_URL to the .env file.'), { status: 503 });
    return c;
  };
  const asset = { resource_type: 'raw', type: 'authenticated' };
  return {
    info() { const c = credentials(getEnv); return { configured: !!c, cloud: c?.cloud_name || null, folder: rootFolder(getEnv) }; },
    upload(buffer, { projectId, name }) {
      const folder = `${rootFolder(getEnv)}/${projectId}`;
      // accounts in "dynamic folder" mode place a file by asset_folder, older ones by the path in public_id: send both
      const options = { ...need(), ...asset, asset_folder: folder, public_id: `${folder}/${Date.now()}-${safe(name)}` };
      return new Promise((resolve, reject) => {
        sdk.uploader.upload_stream(options, (error, r) => (error
          ? reject(Object.assign(new Error('Cloudinary: ' + error.message), { status: 502 }))
          : resolve({ publicId: r.public_id, bytes: r.bytes }))).end(buffer);
      });
    },
    downloadUrl(publicId) {
      return sdk.utils.private_download_url(publicId, '', { ...need(), ...asset, attachment: true, expires_at: Math.floor(Date.now() / 1000) + LINK_SECONDS });
    },
    async remove(publicId) {
      const r = await sdk.uploader.destroy(publicId, { ...need(), ...asset, invalidate: true });
      if (r.result !== 'ok' && r.result !== 'not found') throw Object.assign(new Error('Cloudinary could not delete the file: ' + r.result), { status: 502 });
    },
  };
}
