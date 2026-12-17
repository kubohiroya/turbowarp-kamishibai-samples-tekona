import {stringify} from 'yaml';
import subtitles from './stories/tekona/subtitles.json' with {type: 'json'};

// Track strings cannot carry ruby runs. Keep the reading beside the base text.
function plainText(text) {
  if (typeof text === 'string') return text;
  return text.map(run => typeof run === 'string' ? run : run.ruby.base + '（' + run.ruby.reading + '）').join('');
}

// The playback schema requires literal line IDs. Expand the five bridge
// contributions, retaining each man's switch and the original display time.
function bridgeActions(loop) {
  const {condition, then} = loop.do[0].if;
  const template = then[0].narration;
  if (loop.as !== 'man' || loop.do.length !== 1 || then.length !== 1 ||
      condition.ref !== 'man.shown' || template.text.ref !== 'man.text' || template.seconds.ref !== 'man.seconds')
    throw new Error('Unexpected bridge narration loop');
  return loop.items.map(({shown, text, seconds}) => ({
    if: {condition: shown, then: [{narration: {...structuredClone(template), text, seconds}}]},
  }));
}

/** Localize the playback copy only. The block editor and submission template keep the original DSL. */
export function localizeTekona(story, switches) {
  const tracks = {ja: {lines: {}, labels: {}}, en: {lines: {}, labels: {}}};
  for (const [sceneId, scene] of Object.entries(story.scenes)) {
    if (switches[sceneId] && !story.constants[switches[sceneId]]) continue;
    const entries = Object.entries(subtitles[sceneId] ?? {});
    const pending = new Map(entries.map(([id, pair]) => [pair.ja, id]));
    if (pending.size !== entries.length) throw new Error('Ambiguous Japanese subtitle in ' + sceneId);

    function translate(actions) {
      return actions.flatMap(action => {
        const [command, args] = Object.entries(action)[0];
        if (command === 'forEach' && sceneId === 'tsugihashi' && args.as === 'man')
          return translate(bridgeActions(args));
        if (command === 'if' || command === 'invalidate' || command === 'forEach' || command === 'repeat') {
          for (const key of ['then', 'else', 'do']) if (args[key]) args[key] = translate(args[key]);
          return action;
        }
        const label = command.endsWith('.setText');
        if (!label && command !== 'narration' && !command.endsWith('.say') && !command.endsWith('.think'))
          return action;
        const {text, ...options} = args;
        const ja = plainText(text);
        const id = pending.get(ja);
        if (!id) throw new Error('Missing subtitle in ' + sceneId + ': ' + ja);
        pending.delete(ja);
        for (const [locale, track] of Object.entries(tracks)) {
          const subtitle = subtitles[sceneId][id][locale];
          if (!subtitle?.trim()) throw new Error('Empty ' + locale + ' subtitle: ' + sceneId + '.' + id);
          if (label) (track.labels[sceneId] ??= {})[id] = subtitle;
          else (track.lines[sceneId] ??= {})[id] = {subtitle, voiceAsset: null};
        }
        if (label) return {[command]: {labelId: id, ...options}};
        // Only say supports lineId. Narration and thoughts already have explicit
        // screen placement and visual styles, independent of the speech command.
        const say = command === 'narration' ? 'Narration.say' : command.replace(/\.think$/u, '.say');
        return {[say]: {lineId: id, ...options}};
      });
    }

    if (Array.isArray(scene)) story.scenes[sceneId] = translate(scene);
    else scene.actions = translate(scene.actions);
    if (pending.size) throw new Error('Unused subtitles in ' + sceneId + ': ' + [...pending.values()].join(', '));
  }
  story.localization = {default: 'ja', tracks: {ja: 'tracks/ja.k4.yml', en: 'tracks/en.k4.yml'}};
  return Object.fromEntries(Object.entries(tracks).map(([locale, {lines, labels}]) => [
    story.localization.tracks[locale],
    stringify({lines, ...(Object.keys(labels).length ? {labels} : {})}, {lineWidth: 0}),
  ]));
}
