export type Ws40Mode = 'appreciation' | 'full' | 'scene';

export interface Ws40Suitor {
  id: string;
  displayName: string;
  sprite: string;
  kimeCostume: string;
  kimeAsset: string;
  standAsset: string;
  rejectedAsset: string;
  sceneIds: string[];
  sourceImage: string;
  selectable: boolean;
  notes: string;
  model: string;
  sceneSwitch: string | null;
  poseSwitch: string | null;
  standImage: string;
  rejectedImage: string;
}

export interface Ws40SuitorsConfig {
  formatVersion: 1;
  kimeImage: {mediaType: 'image/png'; width: number; height: number; bitmapResolution: 1 | 2; file: string};
  fallback: {modelUrl: string | null; placeholderModelUrl: string; [key: string]: unknown};
  suitors: Ws40Suitor[];
  [key: string]: unknown;
}

export interface Ws40PoseSection {
  sceneId: string;
  actor: string;
  poses: string[];
  guard: {condition: unknown; then: unknown[]};
}

export const ws40Modes: readonly Ws40Mode[];
export const ws40StoryFiles: readonly string[];

export function ws40PoseSections(story: {scenes?: Record<string, unknown>}): Ws40PoseSection[];

export function checkWs40Suitors(
  config: Ws40SuitorsConfig,
  source: string | object,
  projectAssets: string | object,
): string[];

export function ws40StoryModules(
  source: string,
  config: Ws40SuitorsConfig,
  options?: {
    mode?: Ws40Mode;
    suitorId?: string;
    kimeFile?: string;
    rejectedFile?: string;
    participants?: ReadonlyArray<{suitorId: string; kimeFile: string; rejectedFile?: string; modelUrl?: string; modelFile?: string}>;
    modelUrl?: string;
    modelFile?: string;
    switches?: Readonly<Record<string, string>>;
    entryPath?: string;
  },
): {
  files: Record<string, string>;
  entryPath: string;
  summary: {
    mode: Ws40Mode;
    suitorId?: string;
    scenes: string[];
    recognised: string[];
    kimeReplaced: boolean;
    modelUrl?: string;
  };
};
