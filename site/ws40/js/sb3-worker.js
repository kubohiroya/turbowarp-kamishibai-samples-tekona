// 作品SB3を生成する Web Worker（sb3-adapter.js が1回の生成ごとに起動し、終われば・中止すれば terminate する）。
// 受け取る: {materials, request}（request に signal は含めない）
// 返す: {ok: true, bytes, summary, milliseconds} または {ok: false, error}（sb3-build.js の describeBuildError）
import {buildWs40Sb3, describeBuildError} from './sb3-build.js';

self.onmessage = async (event) => {
  const {materials, request} = event.data;
  const started = performance.now();
  try {
    // App の ./browser（同梱した公開版）と #61 の台本アダプター（公開時に束ねたもの）は、材料の一覧が示す場所から読む。
    const [app, story] = await Promise.all([import(materials.urls.app), import(materials.urls.storyAdapter)]);
    const result = await buildWs40Sb3({app, ws40StoryModules: story.ws40StoryModules, materials, request});
    // 中の ArrayBuffer をそのまま渡す（16MBを複製しない）。
    const bytes = result.bytes.byteOffset === 0 && result.bytes.byteLength === result.bytes.buffer.byteLength
      ? result.bytes : result.bytes.slice();
    self.postMessage({ok: true, bytes, summary: result.summary, milliseconds: performance.now() - started}, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ok: false, error: describeBuildError(error)});
  }
};
