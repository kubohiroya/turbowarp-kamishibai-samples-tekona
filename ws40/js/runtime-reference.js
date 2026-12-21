import {strFromU8, strToU8, unzipSync, zipSync} from '../vendor/fflate/browser.js';

const id = 'kubohiroyakamishibai4';
async function reference(materials) {
  const {appVersion, playbackSha256: sha256} = await materials();
  if (!/^4\.0\.(0|[1-9]\d*)$/u.test(appVersion) || !/^[a-f0-9]{64}$/u.test(sha256))
    throw new Error('紙芝居の配布版を特定できません。');
  const url = `https://cdn.jsdelivr.net/npm/@kubohiroya/turbowarp-kamishibai-app@${appVersion}/dist/builder/generated/dsl4-playback-runtime-extension.js`;
  return {id, execution: 'unsandboxed', sha256, source: {type: 'remote-cacheable', url}};
}

async function verify(bytes, sha256) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== sha256)
    throw new Error('紙芝居の再生機能が固定した版と一致しません。');
}

export async function downloadProject(bytes, materials) {
  const spec = await reference(materials);
  const files = unzipSync(bytes);
  const project = JSON.parse(strFromU8(files['project.json']));
  const encoded = project.extensionURLs?.[id];
  if (!encoded?.startsWith('data:text/javascript;base64,') || project.turboWarpPlus || !project.extensions.includes(id))
    throw new Error('紙芝居の再生機能を確認できません。');
  await verify(Uint8Array.from(atob(encoded.split(',')[1]), c => c.charCodeAt(0)), spec.sha256);
  delete project.extensionURLs[id];
  project.turboWarpPlus = {schemaVersion: 1, extensions: [spec]};
  if (project.turboWarpPlusProject) project.turboWarpPlusProject.sb3Format = 'plus';
  files['project.json'] = strToU8(JSON.stringify(project));
  return zipSync(files, {level: 1});
}

// The workshop preview uses a bare VM. Resolve only the fixed runtime from verified local materials.
export async function previewProject(bytes, materials) {
  const files = unzipSync(bytes);
  const project = JSON.parse(strFromU8(files['project.json']));
  if (!project.turboWarpPlus) return bytes;
  const {sha256, source: {url}} = await reference(materials);
  const refs = project.turboWarpPlus.extensions;
  if (refs?.length !== 1 || refs[0].id !== id || refs[0].sha256 !== sha256 ||
      refs[0].source?.type !== 'remote-cacheable' || refs[0].source.url !== url || project.extensionURLs?.[id])
    throw new Error('この作品の再生機能は試演に対応していません。');
  const source = (await materials()).runtimeExtensionSource;
  const data = strToU8(source);
  await verify(data, sha256);
  delete project.turboWarpPlus;
  project.extensionURLs ??= {};
  project.extensionURLs[id] = url;
  files['project.json'] = strToU8(JSON.stringify(project));
  return zipSync(files, {level: 0});
}
