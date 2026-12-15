import {createBuildHandler} from '@kubohiroya/turbowarp-kamishibai-ws/worker.js';
import {buildWs40Sb3, describeBuildError} from './sb3-build.js';

self.onmessage = createBuildHandler(async ({materials, request}) => {
  const [app, story] = await Promise.all([import(materials.urls.app), import(materials.urls.storyAdapter)]);
  return buildWs40Sb3({app, ws40StoryModules: story.ws40StoryModules, materials, request});
}, describeBuildError, self.postMessage.bind(self));
